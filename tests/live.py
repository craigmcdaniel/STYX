"""Operator pairs in Edge twice. This test never reads the key or browser traffic."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import json
from datetime import datetime
from uuid import UUID
def record(s):
 print(s,flush=True)
 with Path('release/live-check.txt').open('a') as f:f.write(s+'\n')
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='msedge',headless=False)
 p=b.new_page()
 p.set_default_timeout(8000)
 p.goto('http://127.0.0.1:8787/providers/index.html')
 L=p.locator
 def pair():
  record('Waiting for manual pairing')
  L('#registry').wait_for(timeout=900000)
  assert L('#session').is_visible() and not L('#historyList').is_visible()
  L('#history > summary').click()
  L('#historyList').wait_for()
 def events():
  return [json.loads(v) for v in L('#historyList pre').all_text_contents()]
 pair()
 assert events()==[] and 'No completed' in L('#historyList').inner_text()
 dc=L('article').filter(has_text='Desktop Commander')
 assert dc.get_by_role('button',name='Connect',exact=True).is_disabled()
 assert dc.locator('.toolControls button').count()==0
 record('Paired, empty journal, default remote profile disabled')
 L('#add').click()
 L('#pid').fill('python-example')
 L('#pname').fill('Python Example')
 L('#transport').select_option('stdio')
 for name in ['enabled','addTool','statusTool']:L('#'+name).check()
 L('#save').click()
 py=L('article').filter(has_text='Python Example')
 py.get_by_role('button',name='Connect',exact=True).click()
 py.get_by_text('Connected',exact=True).wait_for(timeout=30000)
 assert L('#catalogResults > details').count()==2
 for name,value in [('add','42'),('system_status','Online')]:
  L('#query').fill(name)
  assert L('#catalogResults > details').get_attribute('open') is not None
  assert not L('.schemaDetails pre').is_visible()
  if name=='add':
   L('.toolControls input').first.fill('19')
   L('.toolControls input').last.fill('23')
  else:assert L('.toolControls input').count()==0
  L('.toolControls button').click()
  result=L('.toolControls pre')
  result.filter(has_text=value).wait_for()
  assert 'Result' in result.inner_text()
  record(name+' returned '+value)
 L('#refreshHistory').click()
 L('#historyList pre').nth(1).wait_for(state='attached')
 entries=events()
 assert [x['tool'] for x in entries]==['system_status','add']
 assert len({UUID(x['id']) for x in entries})==2
 for x in entries:
  assert set(x)==set('id startedAt finishedAt provider tool decision outcome durationMs'.split())
  assert x['durationMs']>=0 and x['decision']=='allowed' and x['outcome']=='success'
  assert datetime.fromisoformat(x['finishedAt'])>=datetime.fromisoformat(x['startedAt'])
 record('Two unique successful events with times and durations, metadata only')
 p.reload()
 pair()
 assert events()==entries
 record('PASS same journal after reload and manual re-pair')
 b.close()
