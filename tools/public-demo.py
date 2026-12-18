"""Stage only the public, synthetic-only UI. Never stage the private reader or kit."""
from pathlib import Path
import sys, re, json, shutil

root=Path(__file__).resolve().parent.parent
dist=root/'dist'
out=Path(sys.argv[1] if len(sys.argv)>1 else root/'release/public-demo').resolve()
if out.exists() and any(out.iterdir()):
    raise SystemExit('Use a fresh public staging directory')
out.mkdir(parents=True,exist_ok=True)
version=json.loads((root/'package.json').read_bytes())['version']
files=['index.html','mark.svg','relay.css','config.js','observations.js','snapshot.js','engine.js','uuid.js',
       'icons.js','database.js','groups.js','explorer.js','resources.js','provider-panel.js',
       'workflow-engine.js','workflows.js','console.js','windows.js','sources.js','monitor.js','providers/catalog.js','providers/controls.js',
       'vendor/engine.js','vendor/NOTICES.txt']
files += [p.relative_to(dist).as_posix() for p in sorted((dist/'fonts').iterdir()) if p.suffix in ('.ttf','.txt')]
for name in files:
    src=dist/name
    dst=out/name
    dst.parent.mkdir(parents=True,exist_ok=True)
    if name.startswith(('fonts/','vendor/')):
        shutil.copyfile(src,dst)
        continue
    text=src.read_text(encoding='utf8')
    if name=='index.html':
        text=text.replace('connect-src blob: http://127.0.0.1:8787;','connect-src blob:;')
        text=text.replace('id="providerDownload"','id="providerDownload" hidden disabled')
        text=text.replace('id="getReader"','id="getReader" hidden disabled')
        text=text.replace('id="openPair"','id="openPair" hidden disabled')
        text=text.replace('href="./providers/index.html"','href="#"')
        text=text.replace('Connect to DEMO-B','Synthetic-only demo')
        text=text.replace('Run the reader on DEMO-A with Node.js 22 or later. It reads Prometheus through a local connection and keeps your data in this tab.','Public demonstration: no live reader, credentials or infrastructure access.')
    if name=='sources.js':
        text=text.replace("const demoOnly = new URLSearchParams(location.search).has('demo');","const demoOnly = true;")
        text=text.replace("const reader = 'http://127.0.0.1:8787';","const reader = '';")
        text=text.replace("const allowed = !isolated && (location.origin === reader || location.protocol === 'https:');","const allowed = false;")
        text=text.replace('id="deploy" class="button"','id="deploy" class="button" hidden disabled')
        text=text.replace("    'node relay.cjs --host demo-b' + (location.protocol === 'https:' ? ' --site ' + location.origin : '');","    'Public simulation';")
        a=text.index("  $('deploy').onclick = () => {")
        b=text.index("  document.addEventListener('visibilitychange'",a)
        text=text[:a]+"  $('deploy').onclick = () => notify('The public demonstration has no deployment package.');\n"+text[b:]
        a=text.index('  async function get(')
        b=text.index("  $('pair').onclick",a)
        text=text[:a]+"  async function get(){throw Error('Public simulation has no reader.');}\n"+text[b:]
    if name=='console.js':
        text=text.replace("const local=location.hostname==='127.0.0.1'&&location.port==='8787'&&!Sources.isolated;","const local=false;")
        text=text.replace("Simulation · Live MCP requires the local reader","Public simulation · No live MCP connection")
    if name=='monitor.js':
        text=text.replace("if (new URLSearchParams(location.search).get('view') === 'providers')","if (!new URLSearchParams(location.search).has('view') || new URLSearchParams(location.search).get('view') === 'providers')")
    dst.write_bytes(text.encode())
assert "connect-src blob:;" in (out/'index.html').read_text(encoding='utf8')
assert 'const demoOnly = true;' in (out/'sources.js').read_text(encoding='utf8')
assert 'const allowed = false;' in (out/'sources.js').read_text(encoding='utf8')
assert not re.search(r'fetch\s*\(|XMLHttpRequest|WebSocket|https?://',(out/'provider-panel.js').read_text(encoding='utf8'))
assert not re.search(r'fetch\s*\(|XMLHttpRequest|WebSocket',(out/'sources.js').read_text(encoding='utf8'))
assert not list(out.rglob('*.zip'))
assert not (out/'providers/index.html').exists()
# The public tree must remain synthetic-only and free of private IPv4 ranges.
private_ipv4=re.compile(r'\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b')
for file in out.rglob('*'):
    if file.is_file() and 'vendor' not in file.parts and file.suffix in ('.js','.html','.css'):
        content=file.read_text(encoding='utf8')
        assert not private_ipv4.search(content), 'Private network address in public staging: '+file.name
        if 'vendor' not in file.parts:
            credential_pattern=re.compile(r'(?i)(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{24,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._~-]{24,}|https?://[^/\s:@]+:[^/\s@]+@)')
            assert not credential_pattern.search(content), 'Credential material in public staging: '+file.name
print('Public synthetic-only STYX',version,len(files),'files')
