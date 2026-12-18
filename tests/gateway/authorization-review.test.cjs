'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {openLedger}=require('../../bridge/reservations/ledger.cjs');
const {createRegistry}=require('../../bridge/provider-registry.cjs');
const {createSyntheticAuthority}=require('./synthetic-authority.cjs');
const profile=approvedTools=>({id:'python-example',name:'Python',transport:'stdio',enabled:true,approvedTools});
function tool(name) {
  return {name,annotations:{readOnlyHint:true},inputSchema:{type:'object',
    properties:name==='add'?{a:{type:'integer'},b:{type:'integer'}}:{},
    ...(name==='add'?{required:['a','b']}:{})},
    outputSchema:{type:'object',properties:{result:{type:name==='add'?'integer':'string'}},required:['result']}};
}
async function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-auth-review-'));
  const authority=createSyntheticAuthority(Buffer.alloc(32,2)),calls=[];
  let hook=()=>{};
  const ledger=openLedger(dir,{key:Buffer.alloc(32,1),keyId:'test',verifyCompletion:authority.verify,
    authorizeOperator:a=>a==='operator',onBoundary:b=>hook(b)});
  const session={tools:[tool('add'),tool('system_status')],connected:()=>true,refreshTools:async()=>{},
    call(name,args){calls.push({name,args:structuredClone(args)});
      const v=name==='add'?args.a+args.b:'Online';
      return Promise.resolve({content:[{type:'text',text:String(v)}],structuredContent:{result:v},isError:false});},
    close(){}};
  const registry=createRegistry({file:path.join(dir,'providers.json'),python:process.execPath,
    openPythonSession:async()=>session,reservation:{ledger,authority}});
  await registry.act('add',profile(['add']));
  await registry.act('connect',{id:'python-example'});
  t.after(async()=>{await registry.close();ledger.close();authority.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  function request() {
    return {key:'key1',run:'run1',attempt:'attempt1',provider:'python-example',tool:'add',
      ...registry.dispatchDescriptor('python-example','add'),mode:'synthetic',args:{a:19,b:23}};
  }
  return {dir,registry,ledger,session,calls,request,setHook:fn=>{hook=fn;}};
}
test('inspection cannot change approved tools or nested schemas',async t=>{
  const f=await setup(t);
  const listed=f.registry.list().find(p=>p.id==='python-example');
  listed.approvedTools.push('system_status');
  listed.discoveredTools.find(x=>x.name==='add').inputSchema.properties.a.type='string';
  const again=f.registry.list().find(p=>p.id==='python-example');
  assert.deepEqual(again.approvedTools,['add']);
  assert.equal(again.discoveredTools.find(x=>x.name==='add').inputSchema.properties.a.type,'integer');
});
test('revocation requested after intent commit prevents handoff',async t=>{
  const f=await setup(t),r=f.request();let mutation;
  f.setHook(boundary=>{
    if(boundary==='after_intent_commit') mutation=f.registry.act('update',profile([]));
  });
  const invocation=f.registry.invokeReserved(r);
  let outcome,error;try{outcome=await invocation;}catch(e){error=e;}
  await mutation;
  assert.equal(f.calls.length,0,JSON.stringify({status:outcome?.status,error:error?.message}));
  assert.equal(f.ledger.get(r.key).fenced,true);
  assert.deepEqual(f.registry.list().find(p=>p.id==='python-example').approvedTools,[]);
});

test('queued policy input is validated and detached before execution',async t=>{
  const f=await setup(t);
  const p=profile(['system_status']);
  const update=f.registry.act('update',p);
  p.approvedTools.push('add');p.name='Changed';p.enabled=false;
  const result=await update;
  const listed=result.find(x=>x.id==='python-example');
  assert.deepEqual(listed.approvedTools,['system_status']);
  assert.equal(listed.name,'Python');assert.equal(listed.enabled,true);
  listed.approvedTools.push('add');
  await assert.rejects(f.registry.act('invoke',{id:'python-example',name:'add',arguments:{a:1,b:2}}));
  assert.equal(f.calls.length,0);
});
test('policy accessors and proxies are rejected without evaluation',async t=>{
  const f=await setup(t);let reads=0;
  const p=profile(['add']);Object.defineProperty(p,'enabled',{enumerable:true,get(){reads++;return true;}});
  await assert.rejects(f.registry.act('update',p),/INVALID_DATA/);
  await assert.rejects(f.registry.act('update',new Proxy(profile(['add']),{get(){reads++;}})),/INVALID_DATA/);
  assert.equal(reads,0);
  assert.deepEqual(f.registry.list().find(x=>x.id==='python-example').approvedTools,['add']);
});
for(const boundary of ['after_reservation_commit','after_intent_commit'])
  for(const change of ['revoke','close'])
    for(const route of ['reserved','legacy','receipt']) {
      test(route+' '+change+' at '+boundary+' prevents submission',async t=>{
        const {DatabaseSync}=require('node:sqlite');
        const f=await setup(t),r=f.request();let mutation;
        f.setHook(b=>{
          if(b===boundary) mutation=change==='close'?f.registry.close():f.registry.act('update',profile([]));
        });
        const invoke=route==='reserved'?f.registry.invokeReserved(r):
          route==='legacy'?f.registry.act('invoke',{id:'python-example',name:'add',arguments:{a:19,b:23}}):
          f.registry.invokeWithReceipt({id:'python-example',name:'add',arguments:{a:19,b:23}});
        await assert.rejects(invoke,/POLICY_CHANGE_PENDING|HANDOFF_REJECTED/);
        assert.ok(mutation);await mutation;assert.equal(f.calls.length,0);
        const db=new DatabaseSync(path.join(f.dir,'ledger.sqlite'));
        try {
          const rows=db.prepare('SELECT state,fenced,intent_committed FROM reservations').all();
          assert.equal(rows.length,1);
          assert.equal(rows[0].state,boundary==='after_reservation_commit'?'rejected':'unresolved');
          assert.equal(rows[0].fenced,boundary==='after_reservation_commit'?0:1);
          assert.equal(rows[0].intent_committed,boundary==='after_reservation_commit'?0:1);
          assert.equal(db.prepare('SELECT count(*) n FROM evidence').get().n,0);
        } finally {db.close();}
      });
    }
