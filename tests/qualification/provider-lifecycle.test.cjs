'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {connectStdio}=require('../../bridge/styx-client.cjs');
const fixture=path.join(__dirname,'fixtures','mcp-server.cjs');
const open=mode=>connectStdio({command:process.execPath,args:[fixture,mode],approvedTools:['add'],timeout:1500});
test('fixture discovery, concurrent calls, reconnect and stale closed session',async t=>{
 const first=await open('normal');t.after(()=>first.close());
 assert.deepEqual(first.tools.map(x=>x.name),['add']);
 const results=await Promise.all([first.call('add',{a:19,b:23}),first.call('add',{a:2,b:3})]);
 assert.deepEqual(results.map(x=>x.structuredContent.result),[42,5]);
 first.close();assert.equal(first.connected(),false);
 await assert.rejects(first.call('add',{a:1,b:2}),/disconnected|closed/);
 const next=await open('normal');t.after(()=>next.close());
 assert.equal((await next.call('add',{a:1,b:2})).structuredContent.result,3);
});
test('duplicate discovery and unsupported schema fail closed',async()=>{
 await assert.rejects(open('duplicate'),/Invalid tool listing/);
 const s=await open('boolean');try{await assert.rejects(s.call('add',{a:true}),/Unsupported argument schema/);}finally{s.close();}
});
for(const mode of ['hang','disconnect','malformed','oversize']) {
 test('transport '+mode+' cannot produce a successful result',async()=>{
  const s=await open(mode);try{await assert.rejects(s.call('add',{a:1,b:2}));}finally{s.close();}
 });
}
test('tool-reported error remains distinguishable from success',async()=>{
 const s=await open('error');try{assert.equal((await s.call('add',{a:1,b:2})).isError,true);}finally{s.close();}
});
