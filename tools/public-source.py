#!/usr/bin/env python3
"""Build a deterministic source archive without Git history or local build state."""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED_PARTS = {
    ".git", "node_modules", "release", "__pycache__", ".venv", ".pytest_cache",
    ".openai",
}
EXCLUDED_NAMES = {".env", ".env.local", "id_rsa", "id_ed25519"}

def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def tracked_and_new_files() -> list[str]:
    raw = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=ROOT, check=True, capture_output=True,
    ).stdout
    result = []
    for item in raw.decode("utf-8").split("\0"):
        if not item:
            continue
        path = Path(item)
        if any(part in EXCLUDED_PARTS for part in path.parts):
            continue
        if path.name in EXCLUDED_NAMES or path.suffix == ".pyc":
            continue
        full = ROOT / path
        if full.is_file() and not full.is_symlink():
            result.append(path.as_posix())
    return sorted(set(result))

def main() -> int:
    output_dir = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "release").resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    commit = subprocess.run(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, check=True,
        capture_output=True, text=True, encoding="utf-8",
    ).stdout.strip()
    names = tracked_and_new_files()
    entries = {}
    for name in names:
        entries[name] = sha256((ROOT / name).read_bytes())
    manifest = {
        "format": "styx-public-source-manifest-v1",
        "version": version,
        "source_checkpoint": commit,
        "git_history_included": False,
        "file_count": len(names),
        "files": entries,
    }
    archive_path = output_dir / f"STYX-Source-{version}.zip"
    with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in names:
            info = zipfile.ZipInfo(name, date_time=(2026, 12, 18, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, (ROOT / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        info = zipfile.ZipInfo("SOURCE-MANIFEST.json", date_time=(2026, 12, 18, 0, 0, 0))
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    digest = sha256(archive_path.read_bytes())
    (output_dir / (archive_path.name + ".sha256")).write_text(
        f"{digest}  {archive_path.name}\n", encoding="ascii"
    )
    with zipfile.ZipFile(archive_path) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("Source ZIP integrity check failed")
        if any(name == ".git" or name.startswith(".git/") for name in archive.namelist()):
            raise RuntimeError("Private Git metadata entered the source archive")
        if "SOURCE-MANIFEST.json" not in archive.namelist():
            raise RuntimeError("Source manifest missing")
        loaded = json.loads(archive.read("SOURCE-MANIFEST.json"))
        if loaded["file_count"] != len(names) or loaded["source_checkpoint"] != commit:
            raise RuntimeError("Source manifest does not match the archive inputs")
    print(json.dumps({
        "archive": archive_path.name,
        "sha256": digest,
        "files": len(names),
        "source_checkpoint": commit,
        "git_history_included": False,
    }, sort_keys=True))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
