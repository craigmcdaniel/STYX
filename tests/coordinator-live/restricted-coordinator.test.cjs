'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const {openLedger}=require('../../bridge/reservations/ledger.cjs');
const {createRegistryAuthority}=require('../../bridge/gateway/registry-evidence.cjs');
const {createRegistry}=require('../../bridge/provider-registry.cjs');
const {createRestrictedCoordinatorAdapter}=require('../../bridge/orchestration/restricted-adapter.cjs');
const {SequentialCoordinator}=require('../../bridge/orchestration/coordinator.cjs');
const {createPlan}=require('../../bridge/orchestration/planner.cjs');
const {canonicalJson,validateTrace}=require('../../bridge/orchestration/contracts.cjs');
const {workflow}=require('../fixtures/synthetic-orchestration.cjs');
const real={skip:!process.env.STYX_PYTHON_EXAMPLE};
const digest=x=>createHash('sha256').update(canonicalJson(x)).digest('hex');
const tick=()=>new Promise(r=>setImmediate(r));

async function fixture(t,options={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-coordinator-'));
  const authority=createRegistryAuthority(Buffer.alloc(32,2));
  let boundary=()=>{};
  const ledger=openLedger(dir,{key:Buffer.alloc(32,1),keyId:'test',
    verifyCompletion:authority.verify,authorizeOperator:a=>a==='operator',onBoundary:b=>boundary(b)});
  const registry=createRegistry({file:path.join(dir,'providers.json'),python:process.env.STYX_PYTHON_EXAMPLE,
    reservation:{ledger,authority,timeoutMs:options.timeoutMs||5000}});
  await registry.act('add',{id:'python-example',name:'Python',transport:'stdio',enabled:true,approvedTools:['system_status','add']});
  await registry.act('connect',{id:'python-example'});
  const adapter=createRestrictedCoordinatorAdapter({registry,ledger});
  const engine=new SequentialCoordinator({gateway:adapter,timeoutMs:5000});
  function plan(def=workflow()) {
    const catalog=adapter.catalog();
    for(const step of def.steps) {
      const cap=catalog.find(c=>c.toolName===step.capability.toolName);
      assert.ok(cap);
      step.capability.schemaDigest=digest(cap.inputSchema);
    }
    return createPlan(def,{capabilities:catalog,mode:'live'}).plan;
  }
  function rows() {
    const db=new DatabaseSync(path.join(dir,'ledger.sqlite'));
    try{return db.prepare('SELECT * FROM reservations ORDER BY rowid').all();}
    finally{db.close();}
  }
  t.after(async()=>{await registry.close();ledger.close();authority.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  return {dir,authority,ledger,registry,adapter,engine,plan,rows,setBoundary:fn=>{boundary=fn;}};
}
function start(f,p,key='workflow-1'){return f.engine.start(p,{idempotencyKey:key}).run.runId;}
function assertComplete(f,p,s) {
  assert.equal(s.run.status,'succeeded',JSON.stringify(s.fault||s.results));
  assert.deepEqual(s.results.map(x=>x.code),['ok','ok']);
  assert.equal(s.receipts.length,2);
  assert.equal(s.invocations.length,2);
  assert.equal(s.events.filter(e=>e.type==='run_finished').length,1);
  assert.deepEqual(s.events.map(e=>e.sequence),s.events.map((_,i)=>i+1));
  assert.deepEqual(s.receipts.map(r=>r.source),['registry','registry']);
  assert.notEqual(s.receipts[0].journalId,s.receipts[1].journalId);
  assert.deepEqual(s.invocations.map(i=>i.state),['confirmed_success','confirmed_success']);
  const rows=f.rows();
  assert.equal(rows.length,2);
  for(let i=0;i<rows.length;i++) {
    assert.equal(rows[i].run_id,s.run.runId);
    assert.equal(rows[i].attempt_id,s.attempts[i].attemptId);
    assert.equal(rows[i].id,s.invocations[i].reservationId);
    assert.equal(rows[i].request_id,s.invocations[i].requestId);
    assert.equal(rows[i].mode,'live');
    assert.equal(rows[i].fenced,0);
    assert.equal(f.registry.history().some(h=>h.id===s.receipts[i].journalId),true);
  }
  assert.doesNotMatch(JSON.stringify(s),/structuredContent|"arguments"|"value"/);
  assert.doesNotMatch(JSON.stringify(rows),/"args"|private/);
  // Validation uses projected values internally; the retained snapshot intentionally omits them.
}
test('actual Python status and add correlate registry journal and durable reservations',real,async t=>{
  const f=await fixture(t),p=f.plan(),id=start(f,p);
  const s=await f.engine.wait(id);
  assertComplete(f,p,s);
  assert.deepEqual(s.authorizations.map(a=>a.decision),['allowed','allowed']);
  assert.deepEqual(f.rows().map(r=>r.tool),['system_status','add']);
  assert.equal(start(f,p),id);assert.equal(f.registry.history().length,2);
  assert.deepEqual(f.engine.get(id),s);
});
test('actual restricted tools support deterministic result-to-input mapping',real,async t=>{
  const f=await fixture(t);
  for(const [a,expected] of [[19,42],[20,43]]) {
    const w=workflow();
    w.revision=a;w.steps[1].bindings[0].value=a;w.steps[1].assertEquals=expected;
    w.steps.push({...structuredClone(w.steps[1]),id:'mapped',
      bindings:[{kind:'binding',schemaVersion:1,target:'a',source:'stepResult',stepId:'sum',pointer:''},
        {kind:'binding',schemaVersion:1,target:'b',source:'literal',value:1}],
      assertEquals:expected+1});
    const p=f.plan(w),id=start(f,p,'mapping-'+a),s=await f.engine.wait(id);
    assert.equal(s.run.status,'succeeded',JSON.stringify(s.fault||s.results));
    assert.equal(s.receipts.length,3);assert.equal(s.invocations.length,3);
  }
  assert.deepEqual(f.rows().map(r=>r.tool),['system_status','add','add','system_status','add','add']);
});
test('assertion failure preserves confirmed provider receipt and stops progression',real,async t=>{
  const f=await fixture(t),w=workflow();w.steps[0].assertEquals='Offline';
  const s=await f.engine.wait(start(f,f.plan(w)));
  assert.equal(s.run.status,'failed');assert.deepEqual(s.results.map(r=>r.code),['invalid_result','upstream_failed']);
  assert.equal(s.receipts[0].outcome,'success');assert.equal(s.invocations[0].state,'confirmed_success');
  assert.equal(f.rows().length,1);
});
test('revoked approval denies without dispatch',real,async t=>{
  const f=await fixture(t),p=f.plan();
  await f.registry.act('update',{id:'python-example',name:'Python',transport:'stdio',enabled:true,approvedTools:['add']});
  const s=await f.engine.wait(start(f,p));
  assert.equal(s.run.status,'denied');assert.equal(s.receipts.length,0);assert.equal(f.rows().length,0);
});
test('schema mismatch and invalid mapped arguments do not dispatch',real,async t=>{
  const f=await fixture(t),w=workflow();
  w.steps[1].bindings[0]={kind:'binding',schemaVersion:1,target:'a',source:'stepResult',stepId:'status',pointer:'/missing'};
  const s=await f.engine.wait(start(f,f.plan(w)));
  assert.equal(s.run.status,'failed');assert.deepEqual(s.results.map(r=>r.code),['ok','invalid_input']);
  assert.deepEqual(f.rows().map(r=>r.tool),['system_status']);
  const bad=workflow(),p=structuredClone(f.plan(bad));
  // Plan identity cannot be changed to bypass schema validation.
  p.steps[0].capability.schemaDigest='0'.repeat(64);
  assert.throws(()=>start(f,p,'tampered'));
});
test('cancellation before dispatch and at durable intent never invokes a later step',real,async t=>{
  const f=await fixture(t),p=f.plan();
  let id=start(f,p,'queued');f.engine.cancel(id);
  let s=await f.engine.wait(id);
  assert.equal(s.run.status,'cancelled');assert.equal(f.rows().length,0);
  id=start(f,p,'intent');
  f.setBoundary(b=>{if(b==='after_intent_commit')f.engine.cancel(id);});
  s=await f.engine.wait(id);
  assert.equal(s.run.status,'cancelled');assert.equal(s.receipts.length,0);
  assert.equal(f.registry.history().length,0);
  assert.equal(f.rows().length,1);assert.equal(f.rows()[0].fenced,1);
});
for(const boundary of ['before_reservation_commit','after_reservation_commit','before_intent_commit','after_intent_commit']) {
  test('storage fault at '+boundary+' prevents further workflow dispatch',real,async t=>{
    const f=await fixture(t);f.setBoundary(b=>{if(b===boundary)throw Error('INJECTED');});
    const s=await f.engine.wait(start(f,f.plan()));
    assert.equal(s.run.status,'failed');assert.equal(s.receipts.length,0);
    assert.equal(f.registry.history().length,0);
    assert.ok(f.rows().length<=1);
    assert.equal(s.results.at(-1).code,'upstream_failed');
    if(boundary.startsWith('after_'))assert.equal(f.ledger.recoveryStatus().required,true);
  });
}
test('legacy calls share the durable fence and replay cannot recover transient values',real,async t=>{
  const f=await fixture(t);
  f.setBoundary(b=>{if(b==='after_intent_commit')throw Error('INJECTED');});
  const p=f.plan(),s=await f.engine.wait(start(f,p));
  assert.equal(s.run.status,'failed');assert.equal(s.receipts.length,0);
  f.setBoundary(()=>{});
  assert.equal(f.ledger.recoveryStatus().required,true);
  f.ledger.recover('operator');
  // Recovering the transaction does not clear the unresolved capability fence.
  await assert.rejects(f.registry.act('invoke',{id:'python-example',name:'system_status',arguments:{}}),/SCOPE_CONFLICT/);
  assert.equal(f.registry.history().length,0);
});
test('workflow replay returns retained metadata without a new invocation',real,async t=>{
  const f=await fixture(t),p=f.plan(),id=start(f,p),s=await f.engine.wait(id);
  const row=f.rows()[0];
  const request={key:row.idem_key,run:row.run_id,attempt:row.attempt_id,provider:row.provider,
    tool:row.tool,schema:row.schema_digest,policy:row.policy_revision,connection:row.connection_id,
    mode:'live',args:{}};
  const replay=await f.registry.invokeReserved(request);
  assert.equal(replay.status,'replay');assert.equal(Object.hasOwn(replay,'value'),false);
  assert.equal(f.registry.history().length,2);assert.deepEqual(f.engine.get(id),s);
});
test('registry adapter rejects unconfigured or simulated registries',()=>{
  assert.throws(()=>createRestrictedCoordinatorAdapter({registry:{},ledger:{get(){}}}),/RESTRICTED_LIVE_REGISTRY_REQUIRED/);
});

test('current schema is checked independently of a valid plan identity',real,async t=>{
  const f=await fixture(t),w=workflow(),catalog=f.adapter.catalog();
  const altered=structuredClone(catalog);
  altered.find(c=>c.toolName==='system_status').inputSchema.title='Changed schema';
  for(const step of w.steps)step.capability.schemaDigest=digest(altered.find(c=>c.toolName===step.capability.toolName).inputSchema);
  const p=createPlan(w,{capabilities:altered,mode:'live'}).plan;
  const s=await f.engine.wait(start(f,p));
  assert.equal(s.run.status,'denied');assert.equal(s.authorizations[0].reason,'schema_changed');
  assert.equal(f.rows().length,0);assert.equal(f.registry.history().length,0);
});
test('lost completion acknowledgment leaves workflow uncertain without inventing a receipt',real,async t=>{
  const f=await fixture(t);
  f.setBoundary(b=>{if(b==='after_completion_commit')throw Error('INJECTED');});
  const s=await f.engine.wait(start(f,f.plan()));
  assert.equal(s.run.status,'failed');
  assert.deepEqual(s.results.map(r=>r.code),['indeterminate','upstream_failed']);
  assert.equal(s.receipts.length,0);assert.equal(f.registry.history().length,1);
  assert.equal(f.ledger.recoveryStatus().required,true);
  assert.equal(f.rows()[0].state,'confirmed_success');
  f.setBoundary(()=>{});f.ledger.recover('operator');
  assert.equal(f.rows().length,1);
});
for(const stop of ['timeout','cancel']) {
  test(stop+' after handoff never resumes the workflow on late completion',real,async t=>{
    const f=await fixture(t,{timeoutMs:1000}),p=f.plan();
    t.mock.timers.enable({apis:['setTimeout']});
    let id, scheduled=false;
    f.setBoundary(b=>{
      if(b!=='after_intent_commit'||scheduled)return;
      scheduled=true;
      // Run after synchronous handoff and promise setup, before the Python
      // subprocess response can be delivered by the event loop.
      let turns=60;
      function advance(){
        if(turns-->0){queueMicrotask(advance);return;}
        if(stop==='timeout')t.mock.timers.tick(1000);
        else f.engine.cancel(id);
      }
      queueMicrotask(advance);
    });
    id=start(f,p);
    const s=await f.engine.wait(id);
    assert.equal(s.run.status,stop==='timeout'?'failed':'cancelled',JSON.stringify(s.fault||s.results));
    assert.equal(s.results[0].code,'indeterminate');
    assert.equal(s.receipts.length,0);
    assert.equal(f.rows().length,1);
    const key=f.rows()[0].idem_key;
    let r=f.ledger.get(key);assert.equal(r.fenced,true);
    if(stop==='timeout')r=f.ledger.abandon(key,r.revision,'operator');
    const until=performance.now()+5000;
    while(!f.registry.history().length && performance.now()<until)await tick();
    // Journal completion and durable observation run in separate microtasks.
    while(['intent','unresolved'].includes(f.ledger.get(key).state)&&performance.now()<until)await tick();
    r=f.ledger.get(key);
    assert.equal(r.state,stop==='timeout'?'abandoned':'confirmed_success');
    if(stop==='timeout'){
      assert.equal(r.fenced,true);
      await assert.rejects(f.registry.act('invoke',{id:'python-example',name:'system_status',arguments:{}}),/SCOPE_CONFLICT/);
      const other=await f.engine.wait(start(f,p,'another-key'));
      assert.equal(other.run.status,'failed');assert.equal(other.receipts.length,0);
      assert.equal(f.rows().length,1);
      const reconciled=await f.registry.reconcileReserved(key,r.revision,'operator');
      assert.equal(reconciled.state,'reconciled');
    }
    assert.deepEqual(f.engine.get(id),s);
    assert.equal(f.rows().length,1);assert.equal(f.registry.history().length,1);
  });
}
test('restart cannot reconstruct a transient result or dispatch a replay',real,async t=>{
  const f=await fixture(t),p=f.plan(),id=start(f,p),s=await f.engine.wait(id);
  const row=f.rows()[0],request={key:row.idem_key,run:row.run_id,attempt:row.attempt_id,
    provider:row.provider,tool:row.tool,schema:row.schema_digest,policy:row.policy_revision,
    connection:row.connection_id,mode:'live',args:{}};
  await f.registry.close();f.ledger.close();
  const a=createRegistryAuthority(Buffer.alloc(32,2));
  const ledger=openLedger(f.dir,{key:Buffer.alloc(32,1),keyId:'test',verifyCompletion:a.verify});
  const registry=createRegistry({file:path.join(f.dir,'providers.json'),python:process.env.STYX_PYTHON_EXAMPLE,
    reservation:{ledger,authority:a}});
  try {
    await registry.act('connect',{id:'python-example'});
    const replay=await registry.invokeReserved(request);
    assert.equal(replay.status,'replay');assert.equal(Object.hasOwn(replay,'value'),false);
    assert.equal(registry.history().length,0);assert.equal(ledger.get(request.key).state,'confirmed_success');
    const adapter=createRestrictedCoordinatorAdapter({registry,ledger});
    const restarted=new SequentialCoordinator({gateway:adapter});
    assert.throws(()=>restarted.start(p,{idempotencyKey:'workflow-1'}),e=>e.code==='DURABLE_RUN_REPLAY');
    const changed=workflow();changed.revision=2;
    for(const step of changed.steps)step.capability.schemaDigest=digest(adapter.catalog().find(c=>c.toolName===step.capability.toolName).inputSchema);
    const changedPlan=createPlan(changed,{capabilities:adapter.catalog(),mode:'live'}).plan;
    assert.throws(()=>restarted.start(changedPlan,{idempotencyKey:'workflow-1'}),e=>e.code==='DURABLE_RUN_REPLAY');
    assert.equal(registry.history().length,0);
    assert.deepEqual(f.engine.get(id),s);
  } finally {await registry.close();ledger.close();a.close();}
});

test('concurrent coordinators sharing a key cannot dispatch the same step twice',real,async t=>{
  const f=await fixture(t),p=f.plan();
  const other=new SequentialCoordinator({gateway:f.adapter});
  const a=start(f,p,'shared'),b=other.start(p,{idempotencyKey:'shared'}).run.runId;
  assert.equal(a,b);
  const [x,y]=await Promise.all([f.engine.wait(a),other.wait(b)]);
  assert.deepEqual([x.run.status,y.run.status].sort(),['failed','succeeded']);
  assert.equal(f.rows().length,2);assert.equal(f.registry.history().length,2);
  assert.deepEqual(f.rows().map(r=>r.tool),['system_status','add']);
});
