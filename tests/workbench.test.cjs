'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const read=f=>fs.readFileSync(f,'utf8');
const version=require('../package.json').version;
test('release metadata and complete navigation agree',()=>{
  const html=read('dist/index.html');
  for(const id of ['ops','monitorNav','explore','providersNav','sourcesNav','terminal','joblist','rows','lines'])
    assert.ok(html.includes('id="'+id+'"'),id);
  for(const f of ['dist/index.html','dist/console.js','dist/sources.js','dist/providers/index.html'])
    assert.ok(read(f).includes(version),f);
  assert.equal(require('../package-lock.json').packages[''].version,version);
});
test('generated simulation excludes live transport and includes the current fixture',()=>{
  const panel=read('dist/provider-panel.js');
  assert.match(panel,/Advanced &middot; Execution journal/);
  assert.ok(panel.includes(read('dist/providers/demo.js')));
  assert.doesNotMatch(panel,/fetch\s*\(|XMLHttpRequest|WebSocket|https?:\/\//);
  assert.match(read('dist/providers/providers.js'),/location.origin!==['"]http:\/\/127\.0\.0\.1:8787/);
});
test('discovery does not enable remote or Relay simulation execution',()=>{
  const context=vm.createContext({crypto:globalThis.crypto,performance});
  for(const name of ['controls','demo'])vm.runInContext(read('dist/providers/'+name+'.js'),context);
  const request=context.createDemoRegistry();
  for(const p of request().providers.filter(x=>x.id!=='python-example'))
    for(const tool of p.discoveredTools)
      assert.throws(()=>request('invoke',{id:p.id,name:tool.name,arguments:{}}),/disabled/);
  const payload={id:'python-example',name:'add',arguments:{a:19,b:23}};
  assert.equal(request('invoke',payload).result.structuredContent.result,42);
  request('disconnect',{id:payload.id});
  assert.throws(()=>request('invoke',payload),/disabled/);
  for(const entry of request().history)assert.ok(!('arguments' in entry || 'result' in entry));
});

test('isolated FastMCP status and sum yield separate metadata-only events',
  {skip:!process.env.STYX_PYTHON_EXAMPLE},async t=>{
  const path=require('node:path'),os=require('node:os');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-rc-'));
  const r=require('../bridge/provider-registry.cjs').createRegistry({file:path.join(dir,'registry.json')});
  t.after(()=>{r.close();fs.rmSync(dir,{recursive:true,force:true});});
  const id='python-example';
  assert.deepEqual(r.history(),[]);
  await r.act('add',{id,name:'Python Example',transport:'stdio',enabled:true,approvedTools:['add','system_status']});
  await r.act('connect',{id});
  for (const [name,args,value] of [['add',{a:19,b:23},'42'],['system_status',{},'Online']]){
    const {result}=await r.act('invoke',{id,name,arguments:args});
    assert.equal(String(result.structuredContent?.result??result.content[0].text),value);
  }
  const events=r.history();
  assert.equal(new Set(events.map(e=>e.id)).size,2);
  assert.deepEqual(events.map(e=>e.tool),['system_status','add']);
  for(const e of events){
    assert.deepEqual(Object.keys(e).sort(),['decision','durationMs','finishedAt','id','outcome','provider','startedAt','tool']);
    assert.ok(Date.parse(e.finishedAt)>=Date.parse(e.startedAt)&&e.durationMs>=0);
    assert.equal(e.outcome,'success');
  }
});
