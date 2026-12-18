'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {openLedger}=require('../../bridge/reservations/ledger.cjs');
const {createRegistryAuthority}=require('../../bridge/gateway/registry-evidence.cjs');
const {createSyntheticAuthority}=require('./synthetic-authority.cjs');
const {createRegistry}=require('../../bridge/provider-registry.cjs');
const {normalize,descriptor}=require('../../bridge/gateway/python-result.cjs');
const tick=()=>new Promise(r=>setImmediate(r));
const tool=(name)=>({name,annotations:{readOnlyHint:true},
  inputSchema:{type:'object',title:name+'Arguments',properties:name==='add'?{
    a:{type:'integer',title:'A'},b:{type:'integer',title:'B'}}:{},
    ...(name==='add'?{required:['a','b']}: {})},
  outputSchema:{type:'object',properties:{result:{type:name==='add'?'integer':'string'}},required:['result']}});
const envelope=value=>({content:[{type:'text',text:String(value)}],structuredContent:{result:value},isError:false});
async function fixture(t,{real=false,fault='',timeoutMs=1000,behavior}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-gateway-'));
  const authority=real?createRegistryAuthority(Buffer.alloc(32,2)):createSyntheticAuthority(Buffer.alloc(32,2));
  let fail=fault, calls=[], session;
  const ledger=openLedger(dir,{key:Buffer.alloc(32,1),keyId:'test',verifyCompletion:authority.verify,
    authorizeOperator:(actor)=>actor==='operator',onBoundary:b=>{if(b===fail)throw Error('INJECTED');}});
  const openPythonSession=real?undefined:async()=>{
    let connected=true;
    session={tools:[tool('add'),tool('system_status')],connected:()=>connected,refreshTools:async()=>{},
      call(name,args){calls.push({name,args:structuredClone(args)});
        return behavior?behavior(name,args):Promise.resolve(envelope(name==='add'?args.a+args.b:'Online'));},
      close(){connected=false;}};
    return session;
  };
  const reg=createRegistry({file:path.join(dir,'providers.json'),
    python:real?process.env.STYX_PYTHON_EXAMPLE:process.execPath,openPythonSession,
    reservation:{ledger,authority,timeoutMs}});
  await reg.act('add',{id:'python-example',name:'Python',transport:'stdio',enabled:true,approvedTools:['add','system_status']});
  await reg.act('connect',{id:'python-example'});
  t.after(async()=>{await reg.close();ledger.close();authority.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  let count=0;
  function request(name='add',extra={}) {
    const n=++count;
    return {key:'key'+n,run:'run'+n,attempt:'attempt'+n,provider:'python-example',tool:name,
      ...reg.dispatchDescriptor('python-example',name),mode:real?'live':'synthetic',args:name==='add'?{a:19,b:23}:{},...extra};
  }
  return {dir,ledger,authority,reg,request,calls,get session(){return session;},setFault:b=>{fail=b;}};
}
test('authorized isolated Python MCP results and legacy response shapes',
  {skip:!process.env.STYX_PYTHON_EXAMPLE},async t=>{
  const f=await fixture(t,{real:true});
  const a=await f.reg.invokeReserved(f.request('system_status'));
  assert.equal(a.status,'success');assert.equal(a.value,'Online');
  const b=await f.reg.invokeReserved(f.request());
  assert.equal(b.status,'success');assert.equal(b.value,42);
  assert.equal(b.reservation.state,'confirmed_success');
  const legacy=await f.reg.act('invoke',{id:'python-example',name:'add',arguments:{a:19,b:23}});
  assert.deepEqual(legacy,{result:envelope(42)});
  const receipt=await f.reg.invokeWithReceipt({id:'python-example',name:'system_status',arguments:{}});
  assert.equal(receipt.ok,true);assert.equal(receipt.receipt.source,'registry');
  assert.equal(f.reg.history().length,4);
});
for(const fault of ['before_reservation_commit','before_intent_commit','after_reservation_commit','after_intent_commit']) {
  test(fault+' produces no transport submission',async t=>{
    const f=await fixture(t,{fault});const r=f.request();
    await assert.rejects(f.reg.invokeReserved(r));
    assert.equal(f.calls.length,0);
    if(f.ledger.recoveryStatus().required) {
      await assert.rejects(f.reg.invokeReserved(f.request('system_status')),/RECOVERY_REQUIRED/);
      f.ledger.recover('operator');
    }
    assert.equal(f.calls.length,0);
  });
}
test('revocation and connection changes serialize before handoff',async t=>{
  const f=await fixture(t), r=f.request();
  const revoke=f.reg.act('update',{id:'python-example',name:'Python',transport:'stdio',enabled:true,approvedTools:['system_status']});
  const invoke=f.reg.invokeReserved(r);
  await revoke;await assert.rejects(invoke,/INVOCATION_DENIED/);assert.equal(f.calls.length,0);
});
test('schema drift and stale connection generations deny dispatch',async t=>{
  const f=await fixture(t), r=f.request();
  f.session.tools[0].inputSchema.properties.a.type='string';
  await assert.rejects(f.reg.invokeReserved(r),/UNSUPPORTED_SCHEMA/);
  f.session.tools[0].inputSchema.properties.a.type='integer';
  await f.reg.act('disconnect',{id:'python-example'});
  await f.reg.act('connect',{id:'python-example'});
  await assert.rejects(f.reg.invokeReserved(r),/SCHEMA_OR_POLICY_DRIFT/);
  assert.equal(f.calls.length,0);
});
test('idempotent replay and legacy calls share unresolved capability fences',async t=>{
  let finish;const f=await fixture(t,{timeoutMs:15,behavior:()=>new Promise(r=>{finish=r;})});
  const r=f.request(), result=await f.reg.invokeReserved(r);
  assert.equal(result.status,'unresolved');
  assert.equal((await f.reg.invokeReserved(r)).status,'replay');
  await assert.rejects(f.reg.invokeReserved(f.request()),/SCOPE_CONFLICT/);
  await assert.rejects(f.reg.act('invoke',{id:'python-example',name:'add',arguments:{a:1,b:2}}),/SCOPE_CONFLICT/);
  assert.equal(f.calls.length,1);
  finish(envelope(42));await tick();await tick();
  assert.equal(f.ledger.get(r.key).state,'confirmed_success');
});
test('abandonment and late completion require explicit reconciliation',async t=>{
  let finish;const f=await fixture(t,{timeoutMs:15,behavior:()=>new Promise(r=>{finish=r;})});
  const r=f.request();await f.reg.invokeReserved(r);
  let state=f.ledger.get(r.key);state=f.ledger.abandon(r.key,state.revision,'operator');
  finish(envelope(42));await tick();await tick();
  state=f.ledger.get(r.key);assert.equal(state.state,'abandoned');assert.equal(state.fenced,true);
  await assert.rejects(f.reg.reconcileReserved(r.key,state.revision,'unknown'),/OPERATOR_DENIED/);
  state=await f.reg.reconcileReserved(r.key,state.revision,'operator');
  assert.equal(state.state,'reconciled');assert.equal(state.fenced,false);assert.equal(f.calls.length,1);
});
test('provider errors are confirmed while malformed responses remain fenced',async t=>{
  let reply={content:[{type:'text',text:'private error'}],isError:true};
  const f=await fixture(t,{behavior:()=>Promise.resolve(reply)});
  let r=f.request();let out=await f.reg.invokeReserved(r);
  assert.equal(out.status,'provider_error');assert.equal(f.ledger.get(r.key).state,'confirmed_error');
  reply={...envelope(42),content:[{type:'text',text:'43'}]};
  r=f.request();out=await f.reg.invokeReserved(r);
  assert.equal(out.status,'unresolved');assert.equal(f.ledger.get(r.key).fenced,true);
  const db=new DatabaseSync(path.join(f.dir,'ledger.sqlite'));
  try {const dump=JSON.stringify(db.prepare('SELECT * FROM audit').all())+
    JSON.stringify(db.prepare('SELECT * FROM reservations').all());
    assert.doesNotMatch(dump,/private error|"args"|\"a\":19/);
  } finally {db.close();}
});
test('abort after dispatch keeps fence and records late completion',async t=>{
  let finish;const f=await fixture(t,{behavior:()=>new Promise(r=>{finish=r;})});
  const r=f.request(), ctl=new AbortController(), pending=f.reg.invokeReserved(r,ctl.signal);
  await tick();ctl.abort();assert.equal((await pending).status,'unresolved');
  assert.equal(f.ledger.get(r.key).fenced,true);finish(envelope(42));await tick();await tick();
  assert.equal(f.ledger.get(r.key).state,'confirmed_success');
});
test('already cancelled and close racing handoff submit nothing',async t=>{
  const f=await fixture(t), r=f.request(), ctl=new AbortController();ctl.abort();
  await assert.rejects(f.reg.invokeReserved(r,ctl.signal),/CANCELLED_BEFORE_DISPATCH/);
  const closing=f.reg.close();
  await assert.rejects(f.reg.invokeReserved(r));await closing;assert.equal(f.calls.length,0);
});
test('database contention and recovery holds prevent submission',async t=>{
  const f=await fixture(t), db=new DatabaseSync(path.join(f.dir,'ledger.sqlite'));
  try {
    db.exec('BEGIN IMMEDIATE');await assert.rejects(f.reg.invokeReserved(f.request()),/busy|locked/i);
    db.exec('ROLLBACK');assert.equal(f.calls.length,0);
    db.exec('UPDATE meta SET recovery_hold=1');
    await assert.rejects(f.reg.invokeReserved(f.request()),/RECOVERY_HOLD/);assert.equal(f.calls.length,0);
  } finally {try{db.exec('ROLLBACK');}catch{}db.close();}
});
test('lost completion acknowledgment recovers without redispatch',async t=>{
  const f=await fixture(t,{fault:'after_completion_commit'}),r=f.request();
  assert.equal((await f.reg.invokeReserved(r)).status,'unresolved');
  assert.equal(f.ledger.recoveryStatus().required,true);assert.equal(f.calls.length,1);
  f.setFault('');assert.equal(f.ledger.recover('operator').outcome,'committed');
  assert.equal((await f.reg.invokeReserved(r)).status,'replay');assert.equal(f.calls.length,1);
});
test('ownership loss prevents submission',async t=>{
  const f=await fixture(t),r=f.request();f.ledger.close();
  await assert.rejects(f.reg.invokeReserved(r),/LEDGER_CLOSED/);assert.equal(f.calls.length,0);
});
test('remote providers and unapproved tools never execute',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.reg.act('invoke',{id:'desktop-commander',name:'add',arguments:{a:1,b:2}}));
  await assert.rejects(f.reg.act('invoke',{id:'python-example',name:'other',arguments:{}}));
  assert.equal(f.calls.length,0);
});
test('strict result and schema boundaries reject coercion and unsupported constraints',()=>{
  assert.throws(()=>normalize('add',{...envelope(42),structuredContent:{result:'42'}}));
  assert.throws(()=>normalize('add',{...envelope(42),content:[{type:'text',text:'43'}]}));
  assert.throws(()=>normalize('add',undefined));
  const t=tool('add');t.inputSchema.properties.a.minimum=0;assert.throws(()=>descriptor(t));
});

test('a valid but changed schema digest is rejected',async t=>{
  const f=await fixture(t),r=f.request();
  f.session.tools[0].inputSchema.title='ChangedArguments';
  await assert.rejects(f.reg.invokeReserved(r),/SCHEMA_OR_POLICY_DRIFT/);
  assert.equal(f.calls.length,0);
});
test('closure after handoff waits for the observer without a second submission',async t=>{
  let finish,started;const ready=new Promise(r=>{started=r;});
  const f=await fixture(t,{behavior:()=>new Promise(r=>{finish=r;started();})});
  const r=f.request(), invocation=f.reg.invokeReserved(r);
  await ready;const closing=f.reg.close();
  await tick();assert.equal(f.calls.length,1);
  finish(envelope(42));assert.equal((await invocation).status,'success');
  await closing;assert.equal(f.calls.length,1);
});
test('replay after registry reconnection returns metadata without another call',async t=>{
  const f=await fixture(t),r=f.request();
  assert.equal((await f.reg.invokeReserved(r)).status,'success');await f.reg.close();
  let calls=0;
  const next=createRegistry({file:path.join(f.dir,'providers.json'),python:process.execPath,
    openPythonSession:async()=>({tools:[tool('add'),tool('system_status')],connected:()=>true,refreshTools:async()=>{},
      call(){calls++;return Promise.resolve(envelope(42));},close(){}}),
    reservation:{ledger:f.ledger,authority:f.authority}});
  try {
    await next.act('connect',{id:'python-example'});
    const replay=await next.invokeReserved(r);
    assert.equal(replay.status,'replay');assert.equal(replay.reservation.state,'confirmed_success');
    assert.equal(calls,0);assert.equal(f.calls.length,1);
  } finally {await next.close();}
});
test('missing and failed journal receipts retain the fence',async t=>{
  const {createRestrictedGateway}=require('../../bridge/gateway/restricted.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-packets-'));
  const authority=createRegistryAuthority(Buffer.alloc(32,2));
  const ledger=openLedger(dir,{key:Buffer.alloc(32,1),keyId:'test',verifyCompletion:authority.verify});
  let count=0,packet;
  const gateway=createRestrictedGateway({ledger,authority,
    inspect:(_,name)=>({enabled:true,connected:true,approved:true,generation:'c1',policy:'p1',tool:tool(name)}),refresh:async()=>{},
    submit:()=>{count++;return Promise.resolve(packet);}});
  try {
    for (const [i,p] of [{result:envelope(42)},{journalFailure:true}].entries()) {
      packet=p;
      const name=i===0?'add':'system_status';
      const r={key:'key'+i,run:'run'+i,attempt:'attempt'+i,provider:'python-example',tool:name,
        schema:descriptor(tool(name)),policy:'p1',connection:'c1',mode:'live',args:i===0?{a:19,b:23}:{}};
      assert.equal((await gateway.execute(r)).status,'unresolved');
      assert.equal(ledger.get(r.key).fenced,true);
    }
    assert.equal(count,2);
  } finally {await gateway.drain();ledger.close();authority.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:10});}
});
test('registry authority rejects synthetic evidence and mismatched receipts',()=>{
  const a=createRegistryAuthority(Buffer.alloc(32,2));
  try {
    assert.equal(a.verify({kind:'synthetic_completion',proof:'0'.repeat(64)}),false);
    assert.throws(()=>a.issue({provider:'python-example',tool:'add'},{source:'synthetic'},'success'));
  } finally {a.close();}
});

test('revocation requested during schema refresh prevents handoff',async t=>{
  const f=await fixture(t),r=f.request();let resume,started;
  const ready=new Promise(resolve=>{started=resolve;});
  f.session.refreshTools=()=>{started();return new Promise(resolve=>{resume=resolve;});};
  const invoke=f.reg.invokeReserved(r);await ready;
  const revoke=f.reg.act('update',{id:'python-example',name:'Python',transport:'stdio',enabled:true,approvedTools:['system_status']});
  resume();await assert.rejects(invoke,/POLICY_CHANGE_PENDING/);await revoke;
  assert.equal(f.calls.length,0);assert.equal(f.ledger.get(r.key),undefined);
});
test('request mutation during refresh cannot change submitted arguments',async t=>{
  const f=await fixture(t),r=f.request();let resume,started;
  const ready=new Promise(resolve=>{started=resolve;});
  f.session.refreshTools=()=>{started();return new Promise(resolve=>{resume=resolve;});};
  const invoke=f.reg.invokeReserved(r);await ready;
  r.args.a=0;r.tool='system_status';r.attempt='changed';resume();
  assert.equal((await invoke).value,42);
  assert.deepEqual(f.calls[0],{name:'add',args:{a:19,b:23}});
  assert.equal(f.ledger.get(r.key).attempt,'attempt1');
});
test('workflow assertion failure preserves confirmed provider completion',async t=>{
  const {validateWorkflowResult}=require('../../bridge/gateway/restricted.cjs');
  const f=await fixture(t,{behavior:()=>Promise.resolve(envelope(43))}),r=f.request();
  const result=await f.reg.invokeReserved(r), checked=validateWorkflowResult(result,42);
  assert.equal(checked.status,'invalid_result');assert.equal(checked.providerStatus,'confirmed_success');
  assert.equal(f.ledger.get(r.key).state,'confirmed_success');
});

test('legacy receipt preserves failed journal outcome while fencing transport uncertainty',async t=>{
  const f=await fixture(t,{behavior:()=>Promise.reject(Error('private transport failure'))});
  const receipt=await f.reg.invokeWithReceipt({id:'python-example',name:'add',arguments:{a:1,b:2}});
  assert.equal(receipt.ok,false);assert.equal(receipt.receipt.outcome,'failed');
  assert.doesNotMatch(JSON.stringify(receipt),/private transport failure/);
  await assert.rejects(f.reg.act('invoke',{id:'python-example',name:'add',arguments:{a:1,b:2}}),/SCOPE_CONFLICT/);
  assert.equal(f.calls.length,1);
});
