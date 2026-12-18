"""Run from the project root with Playwright and Edge. Only synthetic inputs."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import sys,json
root=Path('release')
version=json.loads(Path('package.json').read_text(encoding='utf8'))['version']
kit=root/f'STYX-Workbench-{version}.zip'
url=sys.argv[1] if len(sys.argv)>1 else kit.with_suffix('.html').resolve().as_uri()
public=url=='public'
if url in ('static','public'):
 from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
 from functools import partial
 from threading import Thread
 server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/('public-demo' if public else 'site')))
 Thread(target=server.serve_forever,daemon=True).start()
 url='http://127.0.0.1:%d/'%server.server_port
else:assert url.startswith('file:')
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='msedge')
 p=b.new_page(viewport={'width':1500,'height':980})
 p.set_default_timeout(4500)
 errors=[]
 p.on('pageerror',lambda e:errors.append(type(e).__name__))
 requests=[]
 p.on('request',lambda r:requests.append(r.resource_type) if r.url.startswith(('http:','https:')) and r.resource_type in ['xhr','fetch'] else None)
 p.goto(url+'?view=workspace' if public else url)
 L=p.locator
 click=lambda x:L('#'+x).click()
 L('#command').fill('jobs')
 L('#command').press('Enter')
 assert 'jobs' in L('#termout').inner_text()
 p.keyboard.press('Escape')
 click('settings')
 L('#sched').set_checked(True)
 click('apply')
 if L('#stop').is_enabled():click('stop')
 click('start')
 click('stop')
 L('#rows button').first.click()
 L('#dock.expanded #lines').wait_for()
 p.keyboard.press('Escape')
 print('terminal schedules jobs logs',flush=True)
 click('monitorNav')
 if L('#tryDemo').is_visible():click('tryDemo')
 assert '%' in L('#monitorCards').inner_text()
 click('explore')
 L('#file').set_input_files('samples/full.json')
 p.get_by_text('Imported synthetic snapshot',exact=True).wait_for()
 with p.expect_download() as dl:click('csv')
 assert dl.value.path().stat().st_size>0
 print('monitor explorer import CSV',flush=True)
 click('querydb')
 try:
  L('#resultdb, #dialogbody:has-text("DuckDB unavailable")').first.wait_for(timeout=125000)
  assert L('#resultdb').is_visible()
 except Exception:
  print(L('#dialogbody').inner_text()[:180]);raise
 with p.expect_download() as db:L('#resultdb').click()
 database=db.value.path().read_bytes()
 assert database[8:12]==b'DUCK'
 db.value.save_as(root/('offline.duckdb' if url.startswith('file:') else 'static.duckdb'))
 click('close')
 print('DuckDB query',flush=True)
 click('sourcesNav')
 click('providersNav')
 H=L('#providerHost').locator
 assert not L('#localRegistry').is_visible()
 H('#add').click()
 H('#pid').fill('sample-qa')
 H('#pname').fill('Sample QA')
 H('#enabled').check()
 H('#save').click()
 item=H('article').filter(has_text='Sample QA')
 for name in ['Connect','Disconnect']:
  item.get_by_role('button',name=name,exact=True).click()
  assert item.locator('.state').inner_text()==name+'ed'
 H('#filterProvider').select_option('desktop-commander')
 assert H('#catalogResults button:disabled').count()==3
 H('#filterProvider').select_option('python-example')
 H('#filterApproval').select_option('approved')
 H('#query').fill('add')
 assert H('#catalogResults > details').count()==1
 inputs=H('#catalogResults input')
 assert inputs.count()==2
 assert inputs.first.is_visible()
 assert not H('.schemaDetails pre').is_visible()
 assert not H('#historyList').is_visible()
 run=H('#catalogResults button')
 output=H('.toolControls pre')
 run.click()
 assert 'Required' in output.inner_text()
 inputs.first.fill('1.5')
 inputs.last.fill('23')
 run.click()
 assert 'integer' in output.inner_text()
 assert not H('#historyList details').count()
 inputs.first.fill('19')
 run.click()
 assert json.loads(output.inner_text().split('\n',1)[1])=={'simulation':True,'result':42}
 H('#query').fill('system_status')
 run.click()
 assert 'Online' in output.inner_text()
 assert H('#historyList details').count()==2
 assert not H('#historyList').is_visible()
 H('#history > summary').click()
 H('#historyList summary').first.click()
 event=json.loads(H('#historyList pre').first.inner_text())
 assert event['outcome']=='success' and 'arguments' not in event and 'result' not in event
 H('#history').screenshot(path=str(root/('offline.png' if url.startswith('file:') else 'static.png')))
 print('registration lifecycle filters disabled remote validation 42 Online journal',flush=True)
 if public:
  assert p.evaluate('Sources.demoOnly && !Sources.allowed')
  assert not L('#providerDownload').is_visible()
  assert not L('#localRegistry').is_visible()
  click('sourcesNav')
  assert not L('#deploy').is_visible()
  assert not L('#keyRow').is_visible()
  p.goto(url)
  assert L('#providerView').is_visible()
  assert H('#catalogResults .toolControls button').first.is_visible()
 elif url.startswith('file:'):
  click('providerDownload')
  with p.expect_download() as dl:click('saveKit')
  assert dl.value.path().read_bytes()==kit.read_bytes()
 else:
  click('providerDownload')
  with p.expect_download() as dl:L('.releaseLink').click()
  assert dl.value.path().read_bytes()==kit.read_bytes()
 assert not errors and not requests,(errors,requests)
 print('package and transport checks passed')
 b.close()
