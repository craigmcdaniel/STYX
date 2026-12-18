'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createRemote,endpoint}=require('../bridge/styx-http.cjs');
const {createRegistry}=require('../bridge/provider-registry.cjs');
test('remote callback rejects unsolicited state without network access',async()=>{
 const r=createRemote({fetcher:()=>{throw Error('Unexpected network request');}});
 await assert.rejects(r.finish('code','wrong'),/Invalid or expired/);
 await r.close();
});
test('registry remote discovery remains distinct from invocation',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-http-'));
 let connected=false,closed=false;
 const fake={tools:[{name:'example',description:'Example',inputSchema:{type:'object'}}],connected:()=>connected,begin:async()=>({authorizationUrl:'https://mcp.desktopcommander.app/authorize'}),finish:async(code,state)=>{assert.equal(state,'expected');connected=true;},close:async()=>{closed=true;connected=false;}};
 const r=createRegistry({file:path.join(dir,'providers.json'),remoteFactory:()=>fake});
 t.after(()=>{r.close();fs.rmSync(dir,{recursive:true,force:true});});
 await r.act('update',{id:'desktop-commander',name:'Desktop Commander',transport:'http',endpoint,enabled:true,approvedTools:[]});
 const start=await r.act('connect',{id:'desktop-commander'});
 assert.ok(start.authorizationUrl);assert.equal(start.providers[1].status,'Awaiting authorization');
 await r.finishOAuth('test','expected');
 assert.equal(r.list()[1].status,'Connected');assert.equal(r.list()[1].discoveredTools[0].approved,false);
 await assert.rejects(r.act('invoke',{id:'desktop-commander',name:'example',arguments:{}}),/not approved/);
 await r.act('disconnect',{id:'desktop-commander'});assert.equal(closed,true);
});
