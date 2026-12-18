'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {createRegistry}=require('../bridge/provider-registry.cjs');
const {createServer}=require('../bridge/server.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-reg-'));const file=path.join(dir,'providers.json');const registry=createRegistry({file});t.after(()=>{registry.close();fs.rmSync(dir,{recursive:true,force:true});});return {file,registry};}
const candidate={id:'example',name:'Example',transport:'http',endpoint:'https://example.org/mcp',enabled:false,approvedTools:[]};
test('provider CRUD, persistence, rejected duplicate and unsafe records',async t=>{
 const {file,registry:r}=fixture(t);
 assert.equal(r.list().length,2);
 await r.act('add',candidate);
 await assert.rejects(r.act('add',candidate),/Duplicate/);
 await assert.rejects(r.act('add',{...candidate,id:'bad',token:'secret'}),/Unsupported/);
 await assert.rejects(r.act('add',{...candidate,id:'bad',endpoint:'https://user:pass@example.org/mcp'}),/credentials/);
 await assert.rejects(r.act('add',{...candidate,id:'bad',endpoint:'https://example.org/mcp?token=secret'}),/credentials/);
 await assert.rejects(r.act('add',{...candidate,id:'bad',approvedTools:['anything']}),/approval/);
 await r.act('update',{...candidate,name:'Renamed',enabled:true});
 const reopened=createRegistry({file});t.after(()=>reopened.close());
 assert.equal(reopened.list().find(p=>p.id==='example').name,'Renamed');
 await assert.rejects(reopened.act('connect',{id:'example'}),/not implemented/);
 await reopened.act('remove',{id:'example'});
 assert.equal(createRegistry({file}).list().length,2);
});
test('registry connects to real subprocess and discovers schema; approval changes disconnect',async t=>{
 const {registry:r}=fixture(t);
 await r.act('connect',{id:'relay'});
 let p=r.list().find(x=>x.id==='relay');assert.equal(p.status,'Connected');assert.equal(p.discoveredTools.length,2);assert.ok(p.discoveredTools.every(t=>t.approved));
 await r.act('update',{id:'relay',name:'Relay',transport:'stdio',enabled:true,approvedTools:[]});
 assert.equal(r.list()[0].status,'Disconnected');
 await r.act('connect',{id:'relay'});
 p=r.list()[0];assert.equal(p.discoveredTools.length,2);assert.ok(p.discoveredTools.every(t=>!t.approved));
 await r.act('disconnect',{id:'relay'});assert.equal(r.list()[0].status,'Disconnected');
});
test('local provider API requires pairing and exact origin; no remote execution',async t=>{
 const {registry}=fixture(t);
 const {server,key}=createServer({}, {registry,site:'https://example.org'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const request=(method,headers={},body)=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port:server.address().port,path:'/styx/providers',method,headers:{Host:'127.0.0.1:8787',...headers}},res=>{let data='';res.on('data',x=>data+=x);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(data)}));});req.on('error',reject);req.end(body);});
 const auth={Authorization:'Bearer '+key};
 assert.equal((await request('GET')).status,401);
 assert.equal((await request('GET',{...auth,Origin:'https://example.org'})).status,403);
 assert.equal((await request('GET',auth)).body.providers.length,2);
 const body=JSON.stringify({action:'add',payload:candidate});
 assert.equal((await request('POST',{...auth,'Content-Type':'application/json'},body)).status,405);
 assert.equal((await request('POST',{...auth,Origin:'http://127.0.0.1:8787','Content-Type':'application/json'},body)).status,200);
 assert.equal((await request('GET',auth)).body.providers.length,3);
});

test('provider page is separate from simulation scripts and uses only local authenticated API',()=>{
 const root=path.join(__dirname,'../dist');
 const html=fs.readFileSync(path.join(root,'providers/index.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'providers/providers.js'),'utf8');
 const sources=fs.readFileSync(path.join(root,'sources.js'),'utf8');
 assert.match(html,/connect-src 'self'/);
 assert.match(js,/fetch\('\/styx\/providers'/);
 assert.equal((js.match(/\bfetch\(/g)||[]).length,1);
 assert.doesNotMatch(js,/localStorage|sessionStorage|innerHTML|eval\(/);
 assert.match(js,/location.origin!==\x27http:\/\/127\.0\.0\.1:8787\x27/);
 assert.match(sources,/!isolated && location.origin === reader/);
 assert.match(sources,/\.\/providers\/index\.html/);
});
