'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {connect,connectStdio}=require('./styx-client.cjs');
const {createRemote,endpoint:remoteEndpoint}=require('./styx-http.cjs');
const {createJournal}=require('./execution-journal.cjs');
const {snapshotData}=require('./plain-data.cjs');
const liveRestrictedRegistries=new WeakMap();
const pythonTools=['add','system_status'];
const allowed=['relay_sources','relay_minute'];
const defaults=[
 {id:'relay',name:'Relay Reader',transport:'stdio',enabled:true,approvedTools:[...allowed]},
 {id:'desktop-commander',name:'Desktop Commander',transport:'http',endpoint:'',enabled:false,approvedTools:[]}
];
function validate(p){
 p=snapshotData(p);
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['id','name','transport','endpoint','enabled','approvedTools'].includes(k)))throw Error('Unsupported provider fields');
 if(typeof p.id!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>100||typeof p.enabled!=='boolean'||!Array.isArray(p.approvedTools))throw Error('Invalid provider');
 if(p.transport==='stdio'){
  if(!['relay','python-example'].includes(p.id)||p.endpoint!==undefined||p.approvedTools.some(t=>!(p.id==='relay'?allowed:pythonTools).includes(t)))throw Error('Only approved local launch profiles are supported');
 }else if(p.transport==='http'){
  if(['relay','python-example'].includes(p.id)||p.approvedTools.length||typeof p.endpoint!=='string'||p.endpoint.length>512)throw Error('Remote approval unavailable');
  if(p.endpoint){let u;try{u=new URL(p.endpoint)}catch{throw Error('Invalid HTTPS endpoint')};if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('Use an HTTPS endpoint without credentials, query or fragment');}
 }else throw Error('Unsupported transport');
 if(new Set(p.approvedTools).size!==p.approvedTools.length)throw Error('Duplicate tool approval');
 return {id:p.id,name:p.name.trim(),transport:p.transport,enabled:p.enabled,approvedTools:[...p.approvedTools],...(p.transport==='http'?{endpoint:p.endpoint}:{})};
}
function createRegistry({file,host='127.0.0.1',open=connect,python=process.env.STYX_PYTHON_EXAMPLE,remoteFactory=createRemote,openPythonSession=connectStdio,reservation}){
 async function openPython(p){
  if(!python||!path.isAbsolute(python))throw Error('Python example launch profile not configured');
  const env={};for(const k of ['SystemRoot','SYSTEMROOT','WINDIR','PATH','TEMP','TMP','HOME','USERPROFILE','LANG'])if(process.env[k])env[k]=process.env[k];
  return openPythonSession({command:python,args:[path.join(__dirname,'../examples/python_mcp.py')],env,approvedTools:[...p.approvedTools]});
 }
 const journal=createJournal();
 const sessions=new Map(),states=new Map(),pending=new Set(),generations=new WeakMap();
 let remote=null,records,closed=false,policyRevision='p-'+randomUUID();
 const generation=s=>{if(!generations.has(s))generations.set(s,'c-'+randomUUID());return generations.get(s);};
 function inspectDispatch(id,name) {
  if(closed)return null;
  const p=records.find(x=>x.id===id),s=sessions.get(id),t=s?.tools.find(x=>x.name===name);
  if(!p||!t||id!=='python-example'||p.transport!=='stdio'||!pythonTools.includes(name))return null;
  return {enabled:p.enabled,connected:!!s.connected(),approved:p.approvedTools.includes(name),
   generation:generation(s),policy:policyRevision,tool:t};
 }
 async function refreshDispatch(id,name) {
  const d=inspectDispatch(id,name),s=sessions.get(id);
  if(!d||!d.enabled||!d.connected||!d.approved||typeof s?.refreshTools!=='function')
   throw Error('INVOCATION_DENIED');
  await s.refreshTools();
 }
 function submitDispatch(r) {
  const p=find(r.provider),s=sessions.get(r.provider);
  if(closed||p.id!=='python-example'||p.transport!=='stdio'||!p.enabled||!s?.connected()||
    !p.approvedTools.includes(r.tool)||generation(s)!==r.connection||!pythonTools.includes(r.tool))
    throw Error('INVOCATION_DENIED');
  const finish=journal.begin(p.id,r.tool);
  let call;
  try { call=s.call(r.tool,r.args); }
  catch { try { return Promise.resolve({transportFailure:true,receipt:finish('allowed','failed')}); }
    catch { return Promise.resolve({journalFailure:true}); } }
  return Promise.resolve(call).then(result=>{
   try{return {result,receipt:finish('allowed',result?.isError?'tool-error':'success')};}
   catch{return {journalFailure:true};}
  },()=>{
   try{return {transportFailure:true,receipt:finish('allowed','failed')};}
   catch{return {journalFailure:true};}
  });
 }
 const gateway=reservation?require('./gateway/restricted.cjs').createRestrictedGateway({ledger:reservation.ledger,authority:reservation.authority,
   timeoutMs:reservation.timeoutMs,mode:openPythonSession===connectStdio?'live':'synthetic',inspect:inspectDispatch,refresh:refreshDispatch,submit:submitDispatch}):null;
 function parse(doc){if(doc?.version!==1||!Array.isArray(doc.providers)||doc.providers.length>50)throw Error('Invalid registry version or size');const list=doc.providers.map(validate);if(new Set(list.map(p=>p.id)).size!==list.length)throw Error('Duplicate provider ID');return list;}
 function save(next){const data={version:1,providers:next};const tmp=file+'.'+randomUUID()+'.tmp';fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});try{fs.writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}records=next;}
 if(fs.existsSync(file)){if(fs.statSync(file).size>65536)throw Error('Registry exceeds limit');records=parse(JSON.parse(fs.readFileSync(file,'utf8')));}else save(parse({version:1,providers:defaults}));
 function find(id){const p=records.find(x=>x.id===id);if(!p)throw Error('Unknown provider');return p;}
 function disconnect(id){if(pending.has(id))throw Error('Connection in progress');sessions.get(id)?.close();sessions.delete(id);if(id==='desktop-commander'&&remote){remote.close();remote=null;}states.delete(id);}
 function list(){return structuredClone(records.map(p=>{const s=sessions.get(p.id);if(s&&!s.connected()&&!gateway){sessions.delete(p.id);states.set(p.id,'Disconnected');}const candidate=sessions.get(p.id),live=candidate?.connected()?candidate:undefined;return {...p,status:live?'Connected':states.get(p.id)||(p.transport==='http'?(p.id==='desktop-commander'?'Unverified / authorization required':'Unverified / remote adapter pending'):p.enabled?'Disconnected':'Disabled'),discoveredTools:live?live.tools.map(t=>({name:t.name,description:t.description,inputSchema:t.inputSchema,approved:p.approvedTools.includes(t.name)})):[]};}));}
 // Internal only. Legacy act('invoke') retains its original response and errors.
 async function invoke(payload, withReceipt) {
  const known=records.find(p=>p.id===payload.id);
  const provider=known&&['relay','python-example','desktop-commander'].includes(known.id)?known.id:'other';
  const tool=pythonTools.includes(payload.name)&&provider==='python-example'?payload.name:'other';
  const finish=journal.begin(provider,tool);
  let decision='denied', dispatchMayHaveOccurred=false;
  let result;
  try {
   const p=find(payload.id),s=sessions.get(p.id);
   if(p.id!=='python-example'||!p.enabled||!s?.connected()||!p.approvedTools.includes(payload.name))throw Error('Invocation not approved or connected');
   decision='allowed';
   dispatchMayHaveOccurred=true;
   result=await s.call(payload.name,payload.arguments);
  } catch(error) {
   let receipt;
   try { receipt=finish(decision,decision==='denied'?'denied':'failed'); }
   catch {
    if(withReceipt)return {ok:false,journalFailure:{code:'JOURNAL_COMPLETION_FAILED',dispatchMayHaveOccurred}};
    throw error;
   }
   if(withReceipt)return {ok:false,receipt};
   throw error;
  }
  let receipt;
  try { receipt=finish(decision,result?.isError?'tool-error':'success'); }
  catch {
   // The provider call may already have caused effects. Do not turn a journal
   // problem into a retry-shaped invocation failure for the legacy caller.
   if(withReceipt)return {ok:false,journalFailure:{code:'JOURNAL_COMPLETION_FAILED',dispatchMayHaveOccurred:true}};
   return {result};
  }
  if(withReceipt)return {ok:receipt.outcome==='success',receipt};
  return {result};
 }
 async function invokeWithReceipt(payload) {
  if(closed)throw Error('Registry closed');
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid action payload');
  return invoke(payload,true);
 }
 async function actCore(action,payload){
  if(closed)throw Error('Registry closed');
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid action payload');
  if(action==='add'||action==='update'){
   const p=validate(payload);const exists=records.some(x=>x.id===p.id);if(exists!==(action==='update'))throw Error(exists?'Duplicate provider ID':'Unknown provider');if(pending.has(p.id))throw Error('Connection in progress');const next=exists?records.map(x=>x.id===p.id?p:x):[...records,p];if(next.length>50)throw Error('Provider limit reached');save(next);disconnect(p.id);
  }else if(action==='remove'){find(payload.id);if(pending.has(payload.id))throw Error('Connection in progress');save(records.filter(p=>p.id!==payload.id));disconnect(payload.id);
  }else if(action==='disconnect'){find(payload.id);disconnect(payload.id);
  }else if(action==='connect'){
   const p=find(payload.id);if(!p.enabled)throw Error('Enable provider first');if(p.transport==='http'&&(p.id!=='desktop-commander'||p.endpoint!==remoteEndpoint))throw Error('Remote transport not implemented for this endpoint');if(pending.has(p.id))throw Error('Connection in progress');disconnect(p.id);pending.add(p.id);states.set(p.id,'Connecting');
   try{if(p.transport==='http'){remote=remoteFactory();const result=await remote.begin();if(closed){await remote.close();throw Error('Registry closed');}if(result.authorizationUrl){states.set(p.id,'Awaiting authorization');return {providers:list(),authorizationUrl:result.authorizationUrl};}sessions.set(p.id,remote);states.delete(p.id);return list();}const session=await (p.id==='relay'?open({host}):openPython(p));if(closed){session.close();throw Error('Registry closed');}sessions.set(p.id,session);states.delete(p.id);}catch{states.set(p.id,'Connection failed');throw Error('MCP connection failed');}finally{pending.delete(p.id);}
  }else if(action==='invoke'){
   return invoke(payload, false);
  }else throw Error('Unknown registry action');
  return list();
 }
 async function finishOAuthCore(code,state){if(closed||!remote||states.get('desktop-commander')!=='Awaiting authorization'||pending.has('desktop-commander'))throw Error('No pending authorization');const r=remote;pending.add('desktop-commander');try{await r.finish(code,state);if(closed||remote!==r){await r.close();throw Error('Registry closed');}sessions.set('desktop-commander',r);states.delete('desktop-commander');}finally{pending.delete('desktop-commander');}}
 function closeCore(){closed=true;if(remote){remote.close();remote=null;}for(const s of sessions.values())s.close();sessions.clear();}
 async function gatedLegacy(payload,withReceipt) {
  const copy=snapshotData(payload);
  try{return await gateway.legacy(copy,withReceipt);}
  catch(e){
   if(e.message==='INVOCATION_DENIED'||e.message==='UNAPPROVED_TOOL'){
    if(withReceipt){const known=records.find(p=>p.id===copy.id);
     const provider=known&&['relay','python-example','desktop-commander'].includes(known.id)?known.id:'other';
     const tool=provider==='python-example'&&pythonTools.includes(copy.name)?copy.name:'other';
     return {ok:false,receipt:journal.begin(provider,tool)('denied','denied')};}
    throw Error('Invocation not approved or connected');
   }
   throw e;
  }
 }
 async function act(action,payload) {
  if(closed)throw Error('Registry closed');
  if(action==='invoke')return gateway?gatedLegacy(payload,false):actCore(action,payload);
  if(!['add','update','remove','connect','disconnect'].includes(action))throw Error('Unknown registry action');
  const copy=snapshotData(payload);
  let validated;
  if(action==='add'||action==='update') validated=validate(copy);
  else {
   if(!copy||typeof copy!=='object'||Array.isArray(copy)||Object.keys(copy).length!==1||
      typeof copy.id!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(copy.id))throw Error('Invalid action payload');
   validated={id:copy.id};
  }
  if(!gateway)return actCore(action,validated);
  gateway.invalidate();
  return gateway.exclusive(async()=>{policyRevision='p-'+randomUUID();return actCore(action,validated);});
 }
 async function gatedReceipt(payload) {
  if(!gateway)return invokeWithReceipt(payload);
  if(closed)throw Error('Registry closed');
  return gatedLegacy(payload,true);
 }
 async function finishOAuth(code,state) {
  if(typeof code!=='string'||typeof state!=='string'||code.length>4096||state.length>4096)throw Error('Invalid OAuth response');
  if(!gateway)return finishOAuthCore(code,state);
  gateway.invalidate();
  return gateway.exclusive(async()=>{policyRevision='p-'+randomUUID();return finishOAuthCore(code,state);});
 }
 function close(){
  if(!gateway)return closeCore();
  gateway.invalidate();
  return gateway.exclusive(()=>{gateway.stop();closeCore();}).then(()=>gateway.drain());
 }
 async function invokeReserved(request,signal){
  if(!gateway||closed)throw Error('RESTRICTED_GATEWAY_DISABLED');
  return gateway.execute(request,signal);
 }
 function dispatchDescriptor(id,name) {
  if(!gateway)throw Error('RESTRICTED_GATEWAY_DISABLED');
  const d=inspectDispatch(id,name);if(!d)throw Error('INVOCATION_DENIED');
  return require('./gateway/restricted.cjs').describe(d);
 }
 async function reconcileReserved(key,revision,actor) {
  if(!gateway)throw Error('RESTRICTED_GATEWAY_DISABLED');
  return gateway.reconcile(key,revision,actor);
 }
 const api=Object.freeze({list,act,close,finishOAuth,invokeWithReceipt:gatedReceipt,invokeReserved,reconcileReserved,dispatchDescriptor,history:journal.list});
 if(gateway && openPythonSession===connectStdio)liveRestrictedRegistries.set(api,reservation.ledger);
 return api;
}
module.exports={createRegistry,validate,isRestrictedLiveRegistry:(registry,ledger)=>liveRestrictedRegistries.has(registry)&&liveRestrictedRegistries.get(registry)===ledger};
