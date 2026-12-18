"""Isolated Playwright qualification. No live reader or external network is used."""
import argparse, json, tempfile, time, traceback, zipfile
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

SIZES=[(1920,1080),(1366,768),(1280,800),(800,1280),(390,844)]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def serve(folder):
    s=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(folder)))
    Thread(target=s.serve_forever,daemon=True).start()
    return s,'http://127.0.0.1:%d/'%s.server_port

def exercise(page,mode,width,root,out):
    L=page.locator
    click=lambda id:(L('#'+id).tap() if width<=1280 else L('#'+id).click())
    page.set_default_timeout(15000)
    click('ops')
    L('#command').fill('jobs');L('#command').press('Enter')
    assert 'jobs' in L('#termout').inner_text()
    page.keyboard.press('Escape')
    click('monitorNav')
    if L('#tryDemo').is_visible(): click('tryDemo')
    assert L('#monitorCards').is_visible()
    click('explore')
    L('#file').set_input_files(str(root/'samples/full.json'))
    page.get_by_text('Imported synthetic snapshot',exact=True).wait_for()
    assert L('#chartstack').is_visible()
    if width==1920:
        click('querydb')
        L('#resultdb').wait_for(timeout=125000)
        with page.expect_download() as d: click('resultdb')
        assert d.value.path().read_bytes()[8:12]==b'DUCK'
        click('close')
    click('providersNav')
    H=L('#providerHost').locator
    H('#add').click();H('#pid').fill('qualification-sample');H('#pname').fill('Qualification sample')
    H('#enabled').check();H('#save').click()
    item=H('article').filter(has_text='Qualification sample')
    for action in ['Connect','Disconnect']:
        item.get_by_role('button',name=action,exact=True).click()
    H('#filterProvider').select_option('desktop-commander')
    assert H('#catalogResults button:disabled').count()==3
    H('#filterProvider').select_option('python-example')
    H('#filterApproval').select_option('approved');H('#query').fill('add')
    inputs=H('#catalogResults input');assert inputs.count()==2
    H('#catalogResults button').click()
    assert 'Required' in H('.toolControls pre').inner_text()
    inputs.first.fill('19');inputs.last.fill('23');H('#catalogResults button').click()
    assert '42' in H('.toolControls pre').inner_text()
    H('#history > summary').click();H('#historyList summary').first.click()
    assert H('#historyList pre').first.is_visible()
    click('workflowsNav')
    V=L('#workflowView')
    V.get_by_role('button',name='Validate and plan').click()
    V.get_by_text('Plan validated for simulation.').wait_for()
    V.get_by_role('button',name='Run simulation').click()
    field=V.get_by_label('Workflow name',exact=True);field.focus()
    page.wait_for_timeout(130)
    assert field.evaluate('(e)=>document.activeElement===e')
    V.get_by_role('button',name='Cancel run').click()
    V.get_by_text('Simulation cancelled.').wait_for()
    V.get_by_role('button',name='Validate and plan').click()
    bad=V.get_by_label('Expected scalar (JSON)')
    bad.fill('invalid-json')
    assert bad.get_attribute('aria-invalid')=='true'
    assert V.get_by_role('button',name='Run simulation').is_disabled()
    if width==1920:page.screenshot(path=str(out/f'{mode}-invalid-draft.png'),full_page=True)
    V.locator('select').first.select_option('1');V.locator('select').first.select_option('0')
    assert V.get_by_label('Expected scalar (JSON)').input_value()=='invalid-json'
    V.get_by_label('Expected scalar (JSON)').fill('"Online"')
    V.get_by_role('button',name='Validate and plan').click()
    V.get_by_role('button',name='Run simulation').click()
    V.get_by_text('Simulation succeeded.').wait_for()
    timeline=V.get_by_text('Event timeline')
    timeline.click()
    assert 'run_finished' in V.inner_text()
    attempt=V.locator('#historyInspection details.wfStep').first
    attempt.locator('summary').click()
    V.get_by_role('button',name='Run simulation').click()
    field=V.get_by_label('Workflow name',exact=True);field.focus()
    field.evaluate("(e)=>{e.value='Uncommitted draft';e.dispatchEvent(new Event('input',{bubbles:true}))}")
    page.wait_for_timeout(130)
    assert field.evaluate('(e)=>document.activeElement===e && e.value==="Uncommitted draft"')
    assert attempt.evaluate('(e)=>e.isConnected && e.open')
    assert timeline.evaluate('(e)=>e.isConnected && e.parentElement.open')
    V.get_by_role('button',name='Cancel run').click()
    V.get_by_text('Simulation cancelled.').wait_for()
    assert attempt.evaluate('(e)=>e.isConnected && e.open')
    click('sourcesNav')
    assert L('#sourcesNav').get_attribute('aria-pressed')=='true'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'page horizontal overflow'
    for button in page.locator('header nav button').all():
        box=button.bounding_box()
        assert box and box['height']>=24, 'navigation touch target below 24px'
    if mode in ('static','public'):
        page.goto(page.url.split('?')[0]+'?view=providers')
        assert L('#providerView').is_visible()
        if mode=='public':assert not L('#providerDownload').is_visible()
        page.reload()
        assert L('#providerView').is_visible()

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--release',required=True,type=Path);ap.add_argument('--out',required=True,type=Path)
    a=ap.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    root=Path.cwd();version=json.loads((root/'package.json').read_text())['version']
    results=[];servers=[];static_server=None
    with tempfile.TemporaryDirectory(prefix='styx browser ') as tmp:
        with zipfile.ZipFile(a.release/f'STYX-Workbench-{version}.zip') as z:z.extractall(tmp)
        for mode,folder in [('static',Path(tmp)/'dist'),('public',a.release/'public-demo')]:
            s,url=serve(folder);servers.append(s)
            if mode=='static':static=url;static_server=s
            else:public=url
        offline=(a.release/f'STYX-Workbench-{version}.html').resolve().as_uri()
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(channel='msedge')
                for mode,url in [('offline',offline),('static',static),('public',public)]:
                    for width,height in SIZES:
                        started=time.perf_counter();errors=[];external=[]
                        context=browser.new_context(viewport={'width':width,'height':height},has_touch=width<=1280,accept_downloads=True)
                        context.add_init_script("if(globalThis.crypto&&typeof crypto.randomUUID==='function'){Object.defineProperty(Crypto.prototype,'randomUUID',{configurable:true,value:undefined});}")
                        if mode=='offline':context.set_offline(True)
                        trace=width in (1920,390)
                        if trace:context.tracing.start(screenshots=True,snapshots=True,sources=False)
                        page=context.new_page()
                        page.on('pageerror',lambda e:errors.append(str(e)))
                        page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
                        def route(r):
                            u=urlparse(r.request.url)
                            if u.scheme in ('http','https') and u.hostname!='127.0.0.1':
                                external.append(u.hostname);r.abort()
                            else:r.continue_()
                        context.route('**/*',route)
                        status='pass';detail=''
                        try:
                            nav_start=time.perf_counter()
                            page.goto(url,wait_until='load')
                            assert page.evaluate("typeof crypto.randomUUID==='undefined'")
                            navigation_ms=round((time.perf_counter()-nav_start)*1000,2)
                            exercise(page,mode,width,root,a.out)
                            assert not errors, 'browser console or page error'
                            assert not external, 'external request'
                            if trace:page.screenshot(path=str(a.out/f'{mode}-{width}.png'),full_page=True)
                        except Exception as e:
                            status='fail';detail=type(e).__name__+': '+str(e)[:400]
                            page.screenshot(path=str(a.out/f'{mode}-{width}-failure.png'),full_page=True)
                        finally:
                            if trace:context.tracing.stop(path=str(a.out/f'{mode}-{width}.zip'))
                            context.close()
                        results.append({'mode':mode,'viewport':[width,height],'status':status,'seconds':round(time.perf_counter()-started,3),'detail':detail,'navigation_ms':locals().get('navigation_ms')})
                        print(mode,width,status,flush=True)
                # Route a reserved non-localhost HTTP origin to the isolated static
                # server. The browser keeps the insecure origin while the harness
                # forwards requests only to its own loopback fixture.
                started=time.perf_counter();errors=[];external=[];detail=''
                context=browser.new_context(viewport={'width':1366,'height':768},accept_downloads=True)
                context.add_init_script("if(globalThis.crypto&&typeof crypto.randomUUID==='function'){Object.defineProperty(Crypto.prototype,'randomUUID',{configurable:true,value:undefined});}")
                context.tracing.start(screenshots=True,snapshots=True,sources=False)
                page=context.new_page()
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
                port=static_server.server_port
                origin=f'http://preview.invalid:{port}/'
                def forward(route):
                    u=urlparse(route.request.url)
                    if u.scheme!='http' or u.hostname!='preview.invalid' or u.port!=port:
                        external.append(u.hostname or 'unknown');route.abort();return
                    target=f'http://127.0.0.1:{port}{u.path or "/"}'
                    if u.query:target+='?'+u.query
                    route.fulfill(response=route.fetch(url=target))
                context.route('**/*',forward)
                status='pass';secure=False;uuid_ok=False
                try:
                    page.goto(origin,wait_until='load')
                    secure=page.evaluate('window.isSecureContext')
                    assert secure is False,'reserved HTTP origin unexpectedly secure'
                    assert page.evaluate("typeof crypto.getRandomValues==='function' && typeof crypto.randomUUID==='undefined'")
                    uuid_ok=page.evaluate("(()=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(globalThis.styxRandomUUID()))()")
                    assert uuid_ok,'cryptographic UUID fallback failed'
                    page.locator('#workflowsNav').click()
                    v=page.locator('#workflowView')
                    v.get_by_role('button',name='Validate and plan').click()
                    v.get_by_text('Plan validated for simulation.').wait_for()
                    v.get_by_role('button',name='Run simulation').click()
                    v.get_by_text('Simulation succeeded.').wait_for()
                    assert not errors,'browser console or page error'
                    assert not external,'request escaped isolated HTTP fixture'
                    page.screenshot(path=str(a.out/'insecure-http-uuid.png'),full_page=True)
                except Exception as e:
                    status='fail';detail=type(e).__name__+': '+str(e)[:400]
                    page.screenshot(path=str(a.out/'insecure-http-uuid-failure.png'),full_page=True)
                finally:
                    context.tracing.stop(path=str(a.out/'insecure-http-uuid.zip'))
                    context.close()
                results.append({'mode':'non-localhost-http','viewport':[1366,768],'status':status,
                    'seconds':round(time.perf_counter()-started,3),'detail':detail,
                    'secure_context':secure,'uuid_fallback':uuid_ok})
                print('non-localhost-http',status,flush=True)
                browser.close()
        finally:
            for s in servers:s.shutdown();s.server_close()
    (a.out/'browser.json').write_text(json.dumps(results,indent=2),encoding='utf8')
    return int(any(x['status']!='pass' for x in results))
if __name__=='__main__':raise SystemExit(main())
