"""Isolated Edge acceptance. Pass the directory produced by tools/package.py."""
import sys, json, zipfile, tempfile
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright

release=Path(sys.argv[1]).resolve()
version=json.loads(Path('package.json').read_text())['version']
archive=release/f'STYX-Workbench-{version}.zip'
with tempfile.TemporaryDirectory(prefix='styx155-accept-') as tmp:
    with zipfile.ZipFile(archive) as z:
        names=set(z.namelist())
        for name in ['bridge/orchestration/coordinator.cjs','bridge/orchestration/bindings.cjs',
                     'bridge/orchestration/planner.cjs','research/styx-1.5/workflow.schema.json',
                     'dist/workflow-engine.js','dist/workflows.js']:
            assert name in names,name
        z.extractall(tmp)
    modes=[('offline',(release/f'STYX-Workbench-{version}.html').as_uri(),False)]
    servers=[]
    for name,folder in [('static',Path(tmp)/'dist'),('public',release/'public-demo')]:
        server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(folder)))
        Thread(target=server.serve_forever,daemon=True).start()
        servers.append(server)
        modes.append((name,f'http://127.0.0.1:{server.server_port}/',name=='public'))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        for name,url,public in modes:
            for width,height in [(1500,980),(390,844)]:
                page=browser.new_page(viewport={'width':width,'height':height})
                errors=[];requests=[]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.on('request',lambda r:requests.append(r.url) if r.resource_type in ['fetch','xhr'] else None)
                page.goto(url)
                page.locator('#workflowsNav').click()
                view=page.locator('#workflowView')
                view.get_by_text('Workflow workspace').wait_for()
                view.get_by_role('button',name='Validate and plan').click()
                view.get_by_text('Plan validated for simulation.').wait_for()
                view.get_by_role('button',name='Run simulation').click()
                view.get_by_text('Simulation succeeded.').wait_for()
                view.get_by_text('Run succeeded',exact=True).wait_for()
                timeline=view.get_by_text('Event timeline')
                timeline.click()
                assert 'run_finished' in view.inner_text()

                # A new run must not rebuild the editor or inspected history during execution.
                attempt=view.locator('#historyInspection details.wfStep').first
                attempt.locator('summary').click()
                assert attempt.evaluate('(e)=>e.open')
                view.get_by_role('button',name='Run simulation').click()
                nameField=view.get_by_label('Workflow name',exact=True)
                nameField.focus()
                nameField.evaluate("(e)=>{e.value='Uncommitted during run';e.dispatchEvent(new Event('input',{bubbles:true}))}")
                page.wait_for_timeout(180)
                assert nameField.evaluate('(e)=>document.activeElement===e && e.value===\"Uncommitted during run\"')
                assert attempt.evaluate('(e)=>e.isConnected && e.open')
                assert timeline.evaluate('(e)=>e.isConnected && e.parentElement.open')
                view.get_by_role('button',name='Cancel run').click()
                view.get_by_text('Simulation cancelled.').wait_for()
                assert attempt.evaluate('(e)=>e.isConnected && e.open')
                nameField.fill('Status and sum')
                view.get_by_role('button',name='Validate and plan').click()
                view.get_by_text('Plan validated for simulation.').wait_for()

                # Invalid JSON stays visible and blocks both planning and dispatch.
                expected=view.get_by_label('Expected output (JSON)').first
                expected.fill('not-json')
                expected.press('Tab')
                assert expected.get_attribute('aria-invalid')=='true',(expected.input_value(),view.locator('#wfMessage').inner_text(),view.inner_text())
                assert view.get_by_role('button',name='Run simulation').is_disabled()
                view.get_by_role('button',name='Validate and plan').click()
                assert expected.input_value()=='not-json'
                assert view.get_by_role('button',name='Run simulation').is_disabled()
                expected.fill('"Online"')
                expected.press('Tab')
                assert expected.get_attribute('aria-invalid') is None
                condition=view.get_by_label('Expected scalar (JSON)')
                condition.fill('not-json')
                condition.press('Tab')
                assert condition.get_attribute('aria-invalid')=='true'
                view.get_by_role('button',name='Validate and plan').click()
                assert condition.input_value()=='not-json'
                assert view.get_by_role('button',name='Run simulation').is_disabled()
                condition.fill('"Online"')
                condition.press('Tab')
                view.get_by_role('button',name='Validate and plan').click()
                view.get_by_text('Plan validated for simulation.').wait_for()

                # Switching workflows preserves each edited draft and revision state.
                revisionText=view.locator('.wfPanel h3').first.inner_text()
                revision=int(revisionText.rsplit('revision ',1)[1])
                nameField=view.get_by_label('Workflow name',exact=True)
                nameField.fill('Status and sum edited draft')
                view.locator('select').first.select_option('1')
                view.locator('select').first.select_option('0')
                nameField=view.get_by_label('Workflow name',exact=True)
                assert nameField.input_value()=='Status and sum edited draft'
                view.get_by_role('button',name='Validate and plan').click()
                newRevision=int(view.locator('.wfPanel h3').first.inner_text().rsplit('revision ',1)[1])
                assert newRevision==revision+1,(revision,newRevision)

                value=view.get_by_label('a value',exact=True)
                value.fill('20')
                value.press('Tab')
                view.get_by_role('button',name='Validate and plan').click()
                view.get_by_role('button',name='Run simulation').click()
                view.get_by_text('Simulation failed.').wait_for()
                view.locator('#runList button').filter(has_text='failed /').first.click()
                view.get_by_text('Run failed',exact=True).wait_for()
                view.get_by_label('Workflow catalog').select_option('1')
                view.get_by_role('button',name='Validate and plan').click()
                view.get_by_role('button',name='Run simulation').click()
                view.get_by_text('Simulation succeeded.').wait_for()
                view.get_by_role('button',name='Run simulation').click()
                view.get_by_role('button',name='Cancel run').click()
                view.get_by_text('Simulation cancelled.').wait_for()
                assert not errors,(name,width,errors)
                assert not requests,(name,width,requests)
                if not page.evaluate('document.documentElement.scrollWidth <= innerWidth'):
                    print(page.evaluate("Array.from(document.querySelectorAll('*')).filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,15).map(e=>[e.tagName,e.id,e.className,e.getBoundingClientRect().right])"),flush=True)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(name,width,'horizontal overflow')
                page.close()
                print(name,width,'PASS',flush=True)
        browser.close()
    for server in servers: server.shutdown()
print('Portable extraction and browser acceptance passed')