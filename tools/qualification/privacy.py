#!/usr/bin/env python3
"""Scan source, archive and staged distribution content for private disclosures.

The scanner reports file names and finding classes only. It never prints matched values.
It is a screening guardrail, not a substitute for review. Minified third-party bundles
are excluded only from secret-pattern heuristics because compressed strings create
false positives. Other checks and third-party notices remain in scope.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import sys
import tarfile
import zipfile
import zlib
from pathlib import Path
from pypdf import PdfReader

TEXT_SUFFIXES = {
    ".cjs", ".css", ".html", ".js", ".json", ".md", ".mjs", ".py",
    ".sh", ".svg", ".toml", ".txt", ".xml", ".yaml", ".yml",
}
SKIP_PARTS = {".git", "node_modules", "release", "__pycache__", ".venv"}
PATTERNS = {
    "private_ipv4": re.compile(
        r"(?<![\d.])(?:10\.(?:\d{1,3}\.){2}\d{1,3}|"
        r"192\.168\.(?:\d{1,3}\.)\d{1,3}|"
        r"172\.(?:1[6-9]|2\d|3[01])\.(?:\d{1,3}\.)\d{1,3})(?![\d.])"
    ),
    "private_domain": re.compile(r"(?i)(?:\.home\.arpa|\.home\.local|\.tail[0-9a-z-]+\.ts\.net)"),
    "user_home_path": re.compile(
        "(?i)(?:" + r"[A-Z]:" + re.escape("\\") + r"Users" + re.escape("\\") + r"[^\\ ]+"
        + r"|(?:^|[ \t=])/" + "hom" + r"e/[^/ \t]+)"
    ),
    "private_repository": re.compile(r"(?i)github\.com/craigmcdaniel/relay(?:\.git)?"),
    "credential_material": re.compile(
        r"(?i)(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|"
        r"sk-[A-Za-z0-9_-]{24,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)"
    ),
    "credential_url": re.compile(r"(?i)https?://(?!(?:user:pass|username:password)@)[^/\s:@]+:[^/\s@]+@"),
}

def png_text(path: Path) -> str:
    raw = path.read_bytes()
    if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ""
    result = []
    offset = 8
    while offset + 12 <= len(raw):
        size = int.from_bytes(raw[offset:offset + 4], "big")
        kind = raw[offset + 4:offset + 8]
        data = raw[offset + 8:offset + 8 + size]
        if offset + size + 12 > len(raw):
            break
        if kind == b"tEXt" and b"\x00" in data:
            result.append(data.split(b"\x00", 1)[1].decode("latin-1", errors="replace"))
        elif kind == b"zTXt" and b"\x00" in data:
            _, rest = data.split(b"\x00", 1)
            if rest[:1] == b"\x00":
                try:
                    result.append(zlib.decompress(rest[1:]).decode("latin-1", errors="replace"))
                except zlib.error:
                    pass
        elif kind == b"iTXt" and b"\x00" in data:
            parts = data.split(b"\x00", 5)
            if len(parts) == 6:
                flag, payload = parts[1], parts[5]
                try:
                    if flag == b"\x01":
                        payload = zlib.decompress(payload)
                    result.append(payload.decode("utf-8", errors="replace"))
                except (zlib.error, UnicodeDecodeError):
                    pass
        offset += size + 12
        if kind == b"IEND":
            break
    return "\n".join(result)

def text_for(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".html" and path.name.startswith("STYX-Workbench-"):
        # The offline artifact embeds the same generated bundles scanned as source
        # assets. Check its document markup without reapplying token heuristics to
        # the bundled third-party engine, which is separately scanned with its
        # vendor-specific secret-pattern exclusion.
        content = path.read_text(encoding="utf-8")
        content = re.sub(r"(?is)(<script\b[^>]*>).*?(</script\s*>)", r"\1\2", content)
        return re.sub(r"(?is)(data:[^,;]+(?:;[^,]*)?;base64,)[A-Za-z0-9+/=_-]+", r"\1[embedded asset]", content)
    if suffix == ".pdf":
        reader = PdfReader(str(path))
        pages = "\n".join(page.extract_text() or "" for page in reader.pages)
        metadata = "\n".join(f"{key}: {value}" for key, value in (reader.metadata or {}).items())
        return pages + "\n" + metadata
    if suffix == ".png":
        return png_text(path)
    if suffix in {".docx", ".zip"}:
        pieces = []
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                if name.lower().endswith((".xml", ".rels", ".md", ".txt", ".json", ".html", ".js", ".css")):
                    try:
                        pieces.append(archive.read(name).decode("utf-8"))
                    except UnicodeDecodeError:
                        continue
        return "\n".join(pieces)
    if suffix in TEXT_SUFFIXES:
        try:
            return path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            return ""
    return ""

def files_under(root: Path) -> list[Path]:
    if root.is_file():
        return [root]
    return [
        path for path in root.rglob("*")
        if path.is_file() and not any(part in SKIP_PARTS for part in path.relative_to(root).parts)
    ]

def tar_text_items(data: bytes, prefix: str = "", depth: int = 0) -> list[tuple[str, str]]:
    if depth > 4:
        raise ValueError("Nested archive depth exceeds the scan limit")
    items = []
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:*") as archive:
        for member in archive.getmembers():
            if not member.isfile():
                continue
            name = f"{prefix}/{member.name}".strip("/")
            if member.size > 64 * 1024 * 1024:
                raise ValueError("Archive member exceeds the scan limit")
            handle = archive.extractfile(member)
            if handle is None:
                continue
            raw = handle.read()
            if name.lower().endswith(".tar"):
                items.extend(tar_text_items(raw, name, depth + 1))
                continue
            suffix = Path(name).suffix.lower()
            if suffix == ".pdf":
                reader = PdfReader(io.BytesIO(raw))
                content = "\n".join(page.extract_text() or "" for page in reader.pages)
                items.append((name, content))
            elif suffix in TEXT_SUFFIXES or name.lower().endswith((".xml", ".rels")):
                try:
                    items.append((name, raw.decode("utf-8")))
                except UnicodeDecodeError:
                    continue
    return items

def text_items(path: Path) -> list[tuple[str, str]]:
    if path.suffix.lower() == ".tar":
        return tar_text_items(path.read_bytes())
    if path.suffix.lower() not in {".docx", ".zip"}:
        return [("", text_for(path))]
    items = []
    with zipfile.ZipFile(path) as archive:
        for name in archive.namelist():
            suffix = Path(name).suffix.lower()
            if suffix == ".pdf":
                reader = PdfReader(io.BytesIO(archive.read(name)))
                items.append((name, "\n".join(page.extract_text() or "" for page in reader.pages)))
            elif suffix not in TEXT_SUFFIXES and not name.lower().endswith((".xml", ".rels")):
                continue
            else:
                try:
                    items.append((name, archive.read(name).decode("utf-8")))
                except UnicodeDecodeError:
                    continue
    return items

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path, nargs="?", default=Path(__file__).resolve().parents[2])
    args = parser.parse_args()
    root = args.path.resolve()
    candidates = files_under(root)
    findings: list[dict[str, str]] = []
    for path in candidates:
        try:
            items = text_items(path)
        except Exception as exc:
            print(json.dumps({"error": type(exc).__name__, "path": path.name}), file=sys.stderr)
            return 2
        base = str(path.relative_to(root)) if root.is_dir() else path.name
        for member, content in items:
            if not content:
                continue
            member_parts = member.replace("\\", "/").lower().split("/")
            for label, pattern in PATTERNS.items():
                if label in {"credential_material", "credential_url"} and (
                    "vendor" in path.parts or "vendor" in member_parts
                ):
                    continue
                if pattern.search(content):
                    findings.append({
                        "category": label,
                        "path": base + ("!/" + member if member else ""),
                    })
    result = {
        "files_scanned": len(candidates),
        "finding_count": len(findings),
        "findings": sorted(findings, key=lambda item: (item["path"], item["category"])),
        "scope": root.name,
    }
    print(json.dumps(result, indent=2))
    return 1 if findings else 0

if __name__ == "__main__":
    raise SystemExit(main())
