"""Disposable portable and Docker checks. Never targets an existing reader/container."""
import argparse, hashlib, http.client, json, os, queue, re, shutil, subprocess, sys, tempfile, threading, time, urllib.request, uuid, zipfile
from pathlib import Path

def command(args,cwd=None,timeout=300):
    p=subprocess.run(args,cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=timeout,text=True,encoding='utf8',errors='replace')
    if p.returncode:raise RuntimeError('command failed ('+str(p.returncode)+'): '+str(args[0]))
    return p.stdout

def portable(release,out):
    version=json.loads(Path('package.json').read_text())['version']
    archive=release/f'STYX-Workbench-{version}.zip'
    digest=hashlib.sha256(archive.read_bytes()).hexdigest()
    assert (release/(archive.name+'.sha256')).read_text().split()[0]==digest
    with tempfile.TemporaryDirectory(prefix='styx qualification spaces ') as tmp:
        root=Path(tmp)/'portable kit';root.mkdir()
        with zipfile.ZipFile(archive) as z:
            assert z.testzip() is None
            z.extractall(root)
        for p in ['tests/fixtures/synthetic-orchestration.cjs','tests/qualification/provider-lifecycle.test.cjs',
                  'research/styx-1.5/structured-mapping-example.json','bridge/orchestration/coordinator.cjs']:
            assert (root/p).is_file(),p
        npm=shutil.which('npm.cmd' if os.name=='nt' else 'npm');assert npm, 'npm is required for extracted-package regression checks'
        command([npm,'ci','--prefer-offline'],root)
        regression=command([npm,'run','test:all'],root,timeout=600)
        (out/'portable-regression.log').write_text(regression,encoding='utf8')
        clean=re.sub(r'\x1b\[[0-9;]*m','',regression)
        counts={key:sum(map(int,re.findall(r'\u2139 '+key+r' (\d+)',clean)))
                for key in ['tests','pass','fail','skipped','cancelled']}
        if counts['tests']<345 or counts['fail'] or counts['skipped'] or counts['cancelled']:
            raise RuntimeError('Extracted regression suite did not meet the complete no-skip baseline')
        env=os.environ.copy();env['STYX_REGISTRY_FILE']=str(Path(tmp)/'state'/'providers.json')
        env['STYX_QUAL_ISOLATED']='1'
        def start():
            proc=subprocess.Popen(['node','--require',str(Path.cwd()/'tools/qualification/isolate.cjs'),'relay.cjs'],cwd=root,env=env,
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf8')
            q=queue.Queue()
            def pump():
                for line in proc.stdout:q.put(line.strip())
                q.put(None)
            threading.Thread(target=pump,daemon=True).start()
            port=key=None;deadline=time.monotonic()+20
            while time.monotonic()<deadline and not(port and key):
                line=q.get(timeout=max(.1,deadline-time.monotonic()))
                if line is None:raise RuntimeError('reader exited before startup')
                if line.startswith('STYX_QUAL_PORT='):port=int(line.split('=')[1])
                if 'Pairing key for this process' in line:key=line.rsplit(' ',1)[-1]
            if not(port and key):proc.kill();raise RuntimeError('startup timeout')
            return proc,port,key
        def request(port,key,method,path,body=None):
            c=http.client.HTTPConnection('127.0.0.1',port,timeout=5)
            headers={'Host':'127.0.0.1:8787','Authorization':'Bearer '+key}
            if body is not None:headers.update({'Origin':'http://127.0.0.1:8787','Content-Type':'application/json'})
            try:
                c.request(method,path,json.dumps(body) if body is not None else None,headers)
                r=c.getresponse();data=r.read();assert r.status==200,r.status
                return json.loads(data) if path.startswith('/styx/') else data
            finally:c.close()
        def stop(proc):
            try:
                proc.stdin.write('QUAL_SHUTDOWN\n');proc.stdin.flush();proc.wait(timeout=10)
                assert proc.returncode==0
            finally:
                if proc.poll() is None:proc.kill();proc.wait()
        started=time.perf_counter();proc,port,key=start();startup_ms=round((time.perf_counter()-started)*1000,2)
        try:
            assert b'STYX' in request(port,key,'GET','/')
            request(port,key,'POST','/styx/providers',{'action':'add','payload':{
                'id':'qual-sample','name':'Qualification sample','transport':'http','endpoint':'','enabled':False,'approvedTools':[]}})
        finally:stop(proc)
        proc,port,key=start()
        try:assert any(p['id']=='qual-sample' for p in request(port,key,'GET','/styx/providers')['providers'])
        finally:stop(proc)
    return {'sha256':digest,'path_with_spaces':True,'extracted_test_all':True,'extracted_tests':counts,'graceful_restart_persistence':True,'startup_ms':startup_ms}

def docker(out):
    project='styx-qual-'+uuid.uuid4().hex[:12]
    image=project+':preview'
    version=json.loads(Path('package.json').read_text())['version']
    archive=out/'artifacts'/f'STYX-Workbench-{version}-docker.tar'
    if archive.exists():raise RuntimeError('Refusing to overwrite a prior Docker artifact')
    def exists(args):
        return subprocess.run(args,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
    if exists(['docker','image','inspect',image]):
        raise RuntimeError('Unique qualification image name already exists')
    source=Path('compose.yaml').read_text(encoding='utf8')
    required='    build: .\n    ports:\n      - "127.0.0.1:8080:80"'
    replacement=f'    image: {image}\n    build:\n      context: "{Path.cwd().resolve().as_posix()}"\n    labels:\n      styx.qualification: "true"\n    ports:\n      - "127.0.0.1::80"'
    if source.count(required)!=1:
        raise RuntimeError('Compose source changed from the reviewed static-service contract')
    isolated=source.replace(required,replacement,1)
    started=False
    with tempfile.TemporaryDirectory(prefix='styx compose qualification ') as temporary:
        compose_file=Path(temporary)/'compose.yaml'
        compose_file.write_text(isolated,encoding='utf8')
        def compose(args,timeout=300):
            return command(['docker','compose','--project-name',project,'--file',str(compose_file),*args],timeout=timeout)
        try:
            command(['docker','compose','-f','compose.yaml','config','--quiet'])
            compose(['config','--quiet'])
            started=True
            compose(['up','--build','--detach'],timeout=600)
            def check():
                mapping=compose(['port','relay','80']).strip()
                match=__import__('re').fullmatch(r'127\.0\.0\.1:(\d+)',mapping)
                if not match:raise RuntimeError('Unexpected loopback port mapping')
                port=int(match.group(1));deadline=time.monotonic()+25;last='no response'
                while time.monotonic()<deadline:
                    conn=http.client.HTTPConnection('127.0.0.1',port,timeout=2)
                    try:
                        conn.request('GET','/');res=conn.getresponse();body=res.read()
                        if res.status==200 and b'STYX' in body:return
                        last='HTTP '+str(res.status)
                    except OSError as e:last=type(e).__name__
                    finally:conn.close()
                    time.sleep(.2)
                raise RuntimeError('Compose loopback health timeout: '+last)
            check()
            container=compose(['ps','-q','relay']).strip()
            if not container:raise RuntimeError('Compose did not retain a container identity')
            if command(['docker','inspect','--format','{{.State.Status}}',container]).strip()!='running':
                raise RuntimeError('Compose service did not reach running state')
            compose(['restart','relay'])
            check()
            image_id=command(['docker','image','inspect','--format','{{.Id}}',image]).strip()
            command(['docker','save','--output',str(archive),image],timeout=600)
            digest=hashlib.sha256(archive.read_bytes()).hexdigest()
            archive_scan=json.loads(command([sys.executable,'tools/qualification/privacy.py',str(archive)],timeout=120))
            if archive_scan['finding_count']:raise RuntimeError('Docker image privacy scan found a disclosure')
            manifest_path=out/'artifacts'/'artifact-manifest.json'
            manifest=json.loads(manifest_path.read_text(encoding='utf8'))
            manifest['files'][archive.name]=digest
            manifest['docker_image']={'image_id':image_id,'archive':archive.name}
            manifest_path.write_text(json.dumps(manifest,indent=2,sort_keys=True),encoding='utf8')
            return {'compose_valid':True,'startup_restart_shutdown':True,'archive':archive.name,
                    'sha256':digest,'image_id':image_id,'cleanup_verified':True,
                    'archive_privacy_scan':archive_scan,
                    'storage':'Static image content persists; Compose declares no database or volume.'}
        finally:
            cleanup_errors=[]
            if started:
                p=subprocess.run(['docker','compose','--project-name',project,'--file',str(compose_file),
                                  'down','--volumes','--remove-orphans','--rmi','local'],
                                 stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                if p.returncode:cleanup_errors.append('compose project')
            filters=[('container',['docker','ps','-aq','--filter','label=com.docker.compose.project='+project]),
                     ('network',['docker','network','ls','-q','--filter','label=com.docker.compose.project='+project]),
                     ('volume',['docker','volume','ls','-q','--filter','label=com.docker.compose.project='+project])]
            for label,args in filters:
                if subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True).stdout.strip():
                    cleanup_errors.append(label)
            if exists(['docker','image','inspect',image]):
                p=subprocess.run(['docker','image','rm',image],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                if p.returncode or exists(['docker','image','inspect',image]):cleanup_errors.append('image')
            if cleanup_errors:raise RuntimeError('Failed to clean qualification '+', '.join(cleanup_errors))
