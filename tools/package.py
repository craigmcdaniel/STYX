"""Rebuild the portable kit and a standalone offline copy using Python 3.9+."""
from pathlib import Path
from base64 import b64encode
from zipfile import ZipFile, ZIP_DEFLATED
from hashlib import sha256
import re, json, sys, subprocess, zipfile

root=Path(__file__).resolve().parent.parent
dist=root/'dist'
subprocess.run([sys.executable,str(root/'tools/provider-panel.py')],check=True)
subprocess.run(['node',str(root/'tools/bundle.cjs')],cwd=root,check=True)
subprocess.run(['node',str(root/'tools/build-workflows.cjs')],cwd=root,check=True)
out=Path(sys.argv[1] if len(sys.argv)>1 else root/'release').resolve()
out.mkdir(parents=True,exist_ok=True)
version=json.loads((root/'package.json').read_bytes())['version']
filename=f'STYX-Workbench-{version}.zip'
manifest=json.loads((root/'samples/verified.json').read_bytes())
fixtures=['samples/verified.json']
for name in ('full','partial'):
    source=root/f'samples/{name}.json'
    if json.loads(source.read_bytes())['synthetic'] is not True:
        raise ValueError('Non-synthetic sample')
    for ext in ('json','duckdb'):
        path=f'samples/{name}.{ext}'
        if sha256((root/path).read_bytes()).hexdigest()!=manifest[path]:
            raise ValueError(f'Fixture mismatch: {path}')
        fixtures.append(path)
project=['RC.md','COMPARISON.md','docs/STYX-Getting-Started.md','docs/STYX-Workflows.md','docs/STYX-1.5.5-A-acceptance.md',*fixtures,'PARITY.md','ARCHITECTURE.md','README.md','VALIDATION.md','STYX.md','Dockerfile','.dockerignore','compose.yaml','package.json','package-lock.json','.gitignore','relay.cjs','Start-Relay.cmd']
for pattern in ('dist/*.js','dist/*.css','dist/*.svg','dist/index.html','dist/providers/*.html','dist/providers/*.css','dist/providers/*.js','dist/fonts/*.ttf','dist/fonts/*.txt','dist/vendor/engine.js','dist/vendor/NOTICES.txt','tools/*.cjs','tools/*.mjs','tools/workflow-style.css','tools/package.py','tools/provider-panel.py','tools/public-demo.py','tests/*.test.cjs','tests/browser.py','tests/workflows-browser.py','tests/live.py','bridge/*.cjs','bridge/orchestration/*.cjs','research/styx-1.5/workflow.schema.json','bridge/reservations/*.cjs','bridge/gateway/*.cjs','examples/*.py','examples/*.txt','bridge/sources.json','samples/full.json','samples/partial.json'):
    project.extend(p.relative_to(root).as_posix() for p in sorted(root.glob(pattern)))
# The portable engineering distribution includes the full supported test trees,
# including nested fixtures and process workers imported by the suites.
for folder in ('tests','research/styx-1.5','tools/qualification'):
    project.extend(p.relative_to(root).as_posix() for p in sorted((root/folder).rglob('*')) if p.is_file() and '__pycache__' not in p.parts and p.suffix != '.pyc')
with ZipFile(out/filename,'w',ZIP_DEFLATED,compresslevel=6) as z:
    for path in sorted(set(project)):
        item=zipfile.ZipInfo(path,(2026,12,17,0,0,0))
        item.create_system=3
        item.external_attr=0o100644 << 16
        z.writestr(item,(root/path).read_bytes(),compress_type=ZIP_DEFLATED,compresslevel=6)

with ZipFile(out/filename) as z:
    assert z.testzip() is None
    for required in ['dist/index.html','dist/uuid.js','dist/provider-panel.js','dist/providers/demo.js',
                     'tools/provider-panel.py','tools/package.py','samples/full.duckdb','samples/partial.duckdb']:
        assert z.getinfo(required).file_size > 0
    assert z.read('dist/provider-panel.js')==(dist/'provider-panel.js').read_bytes()
    item=z.getinfo('dist/vendor/engine.js')
    start=item.header_offset+30+len(item.filename)+len(item.extra)
    stop=start+item.compress_size
    import zlib
    raw=(out/filename).read_bytes()
    assert zlib.decompress(raw[start:stop],-15)==z.read(item)
def encoded(data):
    return b64encode(data).decode('ascii')
def uri(name,mime):
    return 'data:'+mime+';base64,'+encoded((dist/name).read_bytes())
html=(dist/'index.html').read_text(encoding='utf8').replace("font-src 'self' file:","font-src data:")
css=(dist/'relay.css').read_text(encoding='utf8')
css=re.sub(r'url\(\./(fonts/[^)]+)\)',lambda m:'url('+uri(m[1],'font/ttf')+')',css)
html=html.replace('<link rel="stylesheet" href="./relay.css">','<style>'+css+'</style>').replace('./mark.svg',uri('mark.svg','image/svg+xml'))
scripts=re.findall(r'<script defer src="\./([^"]+)"></script>',html)
html=re.sub(r'<script defer src="\./[^"]+"></script>','',html)
head="""
window.packageBytes=()=>Uint8Array.from(atob(document.getElementById('portableZIP').textContent),c=>c.charCodeAt(0));
window.unpackDuck=async()=>{
 const zip=window.packageBytes();
 const stream=new Blob([zip.subarray(START,STOP)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
 const script=document.createElement('script');
 const url=URL.createObjectURL(new Blob([await new Response(stream).arrayBuffer()],{type:'text/javascript'}));
 try{await new Promise((ok,no)=>{script.onload=ok;script.onerror=()=>no(Error('Offline engine unavailable'));script.src=url;document.head.append(script)})}
 finally{URL.revokeObjectURL(url)}
};
""".replace("START",str(start)).replace("STOP",str(stop))
body=head+'\n'+'\n'.join((dist/f).read_text(encoding='utf8') for f in scripts)
body+="""

"""
assert '</script' not in body.lower()
digest=encoded(sha256(body.encode()).digest())
html=html.replace("connect-src blob: http://127.0.0.1:8787;","connect-src blob:;").replace("script-src 'self' file:","script-src 'sha256-"+digest+"' blob:")
html=html.replace('</body>','<script type="application/octet-stream" id="portableZIP">'+encoded(raw)+'</script>\n<script>'+body+'</script></body>')
(out/f'STYX-Workbench-{version}.html').write_bytes(html.encode())
print('Verified portable bundle',len(raw),sha256(raw).hexdigest())

# Stage an owner-only static deployment separately from the unpacked kit.
# Never include local reader state, node_modules or the original Git checkout.
import shutil
site=out/'site'
with ZipFile(out/filename) as z:
    for name in z.namelist():
        if not name.startswith('dist/'):
            continue
        target=site/name[5:]
        target.parent.mkdir(parents=True,exist_ok=True)
        data=z.read(name)
        if name=='dist/index.html':
            data=data.replace(b'<head>',f'<head>\n  <meta name="release" content="{version}">'.encode(),1)
        target.write_bytes(data)
    shutil.copyfile(out/filename,site/filename)
(out/(filename+'.sha256')).write_text(sha256(raw).hexdigest()+'  '+filename+'\n',encoding='ascii')
