'use strict';
// In-memory fixture transport. No I/O and no provider sessions.
function createDemoRegistry(){
 const scalar=type=>({type}), int=scalar('integer'), str=scalar('string');
 const tool=(name,description,properties={},required=Object.keys(properties))=>({name,description,inputSchema:{type:'object',properties,required}});
 const samples=new Map([
  ['python-example',[tool('add','Add two integers. Try 19 and 23.',{a:int,b:int}),tool('system_status','Show the example process status.')]],
  ['relay',[tool('relay_sources','Read configured source health.'),tool('relay_minute','Inspect a completed minute.',{group:{type:'string',enum:['all','metrics','events','quiet']},end:int},[])]],
  ['desktop-commander',[tool('list_directory','Preview a directory listing.',{path:str}),tool('get_file_info','Preview file metadata.',{path:str}),tool('list_processes','Inspect the process list schema.')]]
 ]);
 let providers=[['python-example','Python Example','stdio',['add','system_status']],['relay','Relay Reader','stdio',[]],['desktop-commander','Desktop Commander','http',[]]].map(([id,name,transport,approvedTools])=>({id,name,transport,approvedTools,enabled:true,status:'Connected'}));
 const history=[];
 function view(){
  return {providers:providers.map(p=>({...p,discoveredTools:p.status==='Connected'?(samples.get(p.id)||[tool('example_info','Synthetic registration example. Inspection only.')]).map(t=>({...t,approved:p.approvedTools.includes(t.name)})):[]})),history:history.slice()};
 }
 return function request(action,payload={}){
  const p=providers.find(x=>x.id===payload.id);
  if(!action)return view();
  if(action==='add'||action==='update'){
   if((action==='add')===!!p)throw Error(p?'Provider already registered':'Unknown provider');
   const {id,name,transport,enabled,approvedTools}=payload;
   if(!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)||!name.trim())throw Error('Enter a lowercase ID and a display name.');
   if((transport==='stdio')!==['relay','python-example'].includes(id))throw Error('Use stdio only for relay or python-example.');
   const item={id,name,transport,enabled,approvedTools:transport==='stdio'?approvedTools:[],status:enabled?'Disconnected':'Disabled'};
   if(p)Object.assign(p,item);else providers.push(item);
  }else if(action==='invoke'){
   const t=view().providers.find(x=>x.id===payload.id)?.discoveredTools.find(x=>x.name===payload.name);
   const start=performance.now(), event={id:crypto.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const n=crypto.getRandomValues(new Uint8Array(1))[0]&15;return (c==='x'?n:(n&3)|8).toString(16)}),provider:p?.id||'other',tool:t?.name||'other',startedAt:new Date().toISOString(),decision:'denied',outcome:'denied'};
   try{
    if(!t||!p.enabled||!StyxControls.executable({...t,providerId:p.id,transport:p.transport}))throw Error('Execution disabled');
    event.decision='allowed';event.outcome='failed';
    const fields=StyxControls.fields(t.inputSchema);
    const args=StyxControls.argumentsFrom(fields,Object.fromEntries(Object.entries(payload.arguments).map(([k,v])=>[k,String(v)])));
    const value=t.name==='add'?args.a+args.b:'Online';
    if(typeof value==='number'&&!Number.isSafeInteger(value))throw Error('Result outside safe integer range');
    event.outcome='success';return {result:{structuredContent:{simulation:true,result:value}}};
   }finally{event.finishedAt=new Date().toISOString();event.durationMs=Math.round(performance.now()-start);history.unshift(event);if(history.length>200)history.pop()}
  }else if(!p)throw Error('Unknown provider');
  else if(action==='remove')providers=providers.filter(x=>x!==p);
  else if(action==='disconnect')p.status='Disconnected';
  else if(action==='connect'&&p.enabled)p.status='Connected';
  else throw Error('Action unavailable');
  return view();
 };
}
if(typeof module==='object')module.exports=createDemoRegistry;
