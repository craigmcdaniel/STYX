"""STYX 1.5.5 qualification runner. All mutable resources are disposable."""
import argparse, datetime, hashlib, json, os, re, shutil, subprocess, sys, time, traceback
from pathlib import Path
import deployment

ROOT=Path(__file__).resolve().parents[2]
CATEGORIES=['baseline','security','privacy','portable','docker','browser','performance','integration']
NPM=shutil.which('npm.cmd' if os.name=='nt' else 'npm') or 'npm'
PY=sys.executable

def run_cmd(args,timeout=300,env=None):
    start=time.perf_counter()
    p=subprocess.run(args,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
        timeout=timeout,env=env,text=True,encoding='utf8',errors='replace')
    return p.returncode,p.stdout,round(time.perf_counter()-start,3)

def counts(text):
    clean=re.sub(r'\x1b\[[0-9;]*m','',text)
    result={}
    for key in ['tests','pass','fail','skipped','cancelled']:
        result[key]=sum(map(int,re.findall(r'ℹ '+key+r' (\d+)',clean)))
    result['suite_durations_ms']=[float(x) for x in re.findall(r'ℹ duration_ms ([\d.]+)',clean)]
    return result

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--category',choices=['all']+CATEGORIES,default='all')
    ap.add_argument('--out',type=Path)
    ap.add_argument('--infrastructure',action='store_true',help='Read-only probe of the explicitly designated test target')
    a=ap.parse_args();os.chdir(ROOT)
    out=(a.out or ROOT/'release'/'qualification'/'styx-1.5.5'/datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')).resolve()
    out.mkdir(parents=True,exist_ok=False)
    results=[]
    def log(name,body):
        (out/(name+'.log')).write_text(body,encoding='utf8')
    def task(name,fn):
        start=time.perf_counter()
        try:
            data=fn() or {};status='blocked' if data.get('status')=='not_executed' else 'pass';error=data.get('reason','') if status=='blocked' else ''
        except Exception as e:
            (out/(name+'.traceback.log')).write_text(traceback.format_exc(),encoding='utf8')
            data={};status='fail';error=type(e).__name__+': '+str(e)[:250]
        results.append({'category':name,'status':status,'seconds':round(time.perf_counter()-start,3),'data':data,'error':error})
        print(name,status,flush=True)
    def preflight():
        code,ver,_=run_cmd(['node','--version'],20)
        major,minor=map(int,re.match(r'v(\d+)\.(\d+)',ver.strip()).groups())
        if code or (major,minor)<(22,13):raise RuntimeError('Node 22.13+ required')
        if not os.environ.get('RELAY_TEST_DB'):raise RuntimeError('RELAY_TEST_DB must be enabled')
        if not Path(os.environ.get('STYX_PYTHON_EXAMPLE','')).is_file():raise RuntimeError('STYX_PYTHON_EXAMPLE must point to the approved Python executable')
        code,_,_=run_cmd(['node','-e',"require('node:sqlite');require('@duckdb/node-api')"],30)
        if code:raise RuntimeError('Native SQLite or DuckDB unavailable')
        code,_,_=run_cmd([PY,'-c','import pypdf; from playwright.sync_api import sync_playwright'],20)
        if code:raise RuntimeError('pypdf is required for release-document privacy scanning')
        return {'node':ver.strip(),'python_mcp':True,'native_duckdb':True,'pdf_scanner':'pypdf'}
    task('preflight',preflight)
    if results[-1]['status']!='pass':
        (out/'results.json').write_text(json.dumps({'version':json.loads((ROOT/'package.json').read_text())['version'],'results':results,'qualified':False},indent=2))
        return 1
    def baseline():
        code,output,seconds=run_cmd([NPM,'run','test:all'],timeout=600);log('baseline',output)
        c=counts(output)
        if code or c['fail'] or c['skipped'] or c['tests']<345:raise RuntimeError('Regression failure or incomplete count; inspect baseline.log')
        return {'exit':code,'elapsed_seconds':seconds,**c}
    def privacy():
        code,output,_=run_cmd([PY,'tools/qualification/privacy.py',str(ROOT)],60);log('privacy',output)
        if code:raise RuntimeError('Privacy scan failed; inspect privacy.log')
        return json.loads(output)
    def security():
        code,output,_=run_cmd([NPM,'audit','--json'],timeout=120)
        log('audit',output)
        try: audit=json.JSONDecoder().raw_decode(output[output.index('{'):])[0]
        except Exception:raise RuntimeError('npm audit unavailable; inspect audit.log')
        if 'error' in audit:raise RuntimeError('npm audit unavailable; inspect audit.log')
        v=audit.get('metadata',{}).get('vulnerabilities',{})
        if v.get('critical',0) or v.get('high',0):raise RuntimeError('High or critical advisory; inspect audit.log')
        c,o,_=run_cmd(['node','--test','tests/qualification/provider-lifecycle.test.cjs'],60);log('provider',o)
        if c:raise RuntimeError('Provider boundary tests failed')
        return {'audit_counts':v,'provider_tests':counts(o),'ajv':'8.20.0; targeted fix for GHSA-2g4f-4pwh-qvx6; $data remains disabled'}
    def build():
        artifacts=out/'artifacts'
        c,o,_=run_cmd([PY,'tools/package.py',str(artifacts)],600);log('build',o)
        if c:raise RuntimeError('Package build failed')
        c,o,_=run_cmd([PY,'tools/public-demo.py',str(artifacts/'public-demo')],60);log('public-build',o)
        if c:raise RuntimeError('Public staging failed')
        c,o,_=run_cmd([PY,'tools/qualification/privacy.py',str(artifacts/'public-demo')],60);log('public-privacy',o)
        if c:raise RuntimeError('Public simulation privacy scan failed')
        c,o,_=run_cmd([PY,'tools/public-source.py',str(artifacts)],600);log('source-build',o)
        if c:raise RuntimeError('Public source archive build failed')
        version=json.loads((ROOT/'package.json').read_text())['version']
        artifact_scans={}
        for artifact_name in [f'STYX-Workbench-{version}.zip',f'STYX-Workbench-{version}.html',f'STYX-Source-{version}.zip']:
            c,o,_=run_cmd([PY,'tools/qualification/privacy.py',str(artifacts/artifact_name)],120)
            log('privacy-'+artifact_name.replace('.','-'),o)
            if c:raise RuntimeError('Release artifact privacy scan failed: '+artifact_name)
            artifact_scans[artifact_name]=json.loads(o)
        names=[f'STYX-Workbench-{version}.zip',f'STYX-Workbench-{version}.html',f'STYX-Source-{version}.zip']
        manifest={'version':version,'source':subprocess.run(['git','rev-parse','HEAD'],cwd=ROOT,capture_output=True,text=True).stdout.strip(),'files':{}}
        for name in names:
            path=artifacts/name
            if not path.is_file():raise RuntimeError('Required release artifact missing: '+name)
            manifest['files'][name]=hashlib.sha256(path.read_bytes()).hexdigest()
        static={}
        for path in sorted((artifacts/'public-demo').rglob('*')):
            if path.is_file():static[path.relative_to(artifacts/'public-demo').as_posix()]=hashlib.sha256(path.read_bytes()).hexdigest()
        manifest['static_simulation']=static
        (artifacts/'artifact-manifest.json').write_text(json.dumps(manifest,indent=2,sort_keys=True),encoding='utf8')
        return {'artifact_count':len(names)+len(static),'sha256':manifest['files'],'artifact_privacy_scans':artifact_scans}
    def ensure_build():
        if not (out/'artifacts'/'artifact-manifest.json').is_file():build()
    def portable():
        ensure_build()
        return deployment.portable(out/'artifacts',out)
    def browser():
        ensure_build()
        c,o,_=run_cmd([PY,'tools/qualification/browser.py','--release',str(out/'artifacts'),'--out',str(out/'browser')],1800)
        log('browser',o)
        if c:raise RuntimeError('Browser checks failed; inspect browser/browser.json and traces')
        rows=json.loads((out/'browser/browser.json').read_text())
        return {'cases':len(rows),'passed':sum(x['status']=='pass' for x in rows)}
    def performance():
        c,o,_=run_cmd(['node','tools/qualification/performance.cjs'],120);log('performance',o)
        if c:raise RuntimeError('Performance probe failed')
        return json.loads(o.strip().splitlines()[-1])
    def integration():
        if not a.infrastructure:return {'status':'not_executed','reason':'Read-only infrastructure probe requires --infrastructure'}
        target=os.environ.get('STYX_QUAL_SSH_TARGET','')
        container=os.environ.get('STYX_QUAL_CONTAINER','')
        if not all(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,63}',v) for v in [target,container]):
            raise RuntimeError('Explicit safe SSH target and container names required')
        c,o,_=run_cmd(['ssh','-o','BatchMode=yes','-o','ConnectTimeout=8',target,
            "docker inspect --format '{{.State.Status}} {{.State.Health.Status}} {{.State.StartedAt}}' "+container],30)
        if c or not o.strip().startswith('running healthy '):raise RuntimeError('Dedicated target unavailable or unhealthy')
        version,_,_=run_cmd(['dagu','version'],20)
        if version:raise RuntimeError('Dagu version unavailable')
        return {'target_healthy':True,'read_only':True,'dagu_available':True,
            'styx_execution':'unsupported: registry permits only python-example add/system_status; no Dagu route or approval; no restart submitted'}
    selected=CATEGORIES if a.category=='all' else [a.category]
    def docker():
        ensure_build()
        return deployment.docker(out)
    functions={'baseline':baseline,'security':security,'privacy':privacy,'portable':portable,'docker':docker,
               'browser':browser,'performance':performance,'integration':integration}
    for category in selected:task(category,functions[category])
    version=json.loads((ROOT/'package.json').read_text())['version']
    report={'version':version,'scope':'simulation-preview','source':subprocess.run(['git','rev-parse','HEAD'],cwd=ROOT,capture_output=True,text=True).stdout.strip(),
            'results':results,'qualified':all(r['status']=='pass' or (r['category']=='integration' and r['status']=='blocked') for r in results)}
    (out/'results.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    (out/'summary.md').write_text('# STYX 1.5.5 qualification\n\n'+'\n'.join(
        f"- {r['category']}: {r['status']} ({r['seconds']} s) {r['error']}" for r in results)+'\n',encoding='utf8')
    print('Evidence:',out,flush=True)
    return 0 if report['qualified'] else 1
if __name__=='__main__':raise SystemExit(main())
