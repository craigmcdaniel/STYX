function mountProviderDemo(host){
 if(host.shadowRoot)return;
 const shadow=host.attachShadow({mode:'open'});
 shadow.innerHTML="<style>\ufeff:host{color-scheme:dark;font-family:system-ui,sans-serif;background:#0b0d11;color:#e8edf4}*{box-sizing:border-box}:host{margin:0}header,main{max-width:1050px;margin:auto;padding:20px}header{border-bottom:1px solid #303844}h1,h2,h3{margin:0 0 10px}small{font-size:.45em;color:#97a8b9}p{color:#aebccb;line-height:1.5}a{color:#7dd3cf}button,input,select{font:inherit;border:1px solid #465261;border-radius:6px;padding:9px;background:#141a23;color:#e8edf4}button{cursor:pointer}button:disabled{opacity:.45;cursor:default}button:hover:not(:disabled){border-color:#5eead4}input:not([type=checkbox]),select{min-width:0;width:100%}.row{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.row input{flex:1;min-width:160px}.panel{padding:18px;border:1px solid #303844;border-radius:10px;margin-bottom:16px;background:#10151c}.provider{padding:16px 0;border-top:1px solid #303844}.state{font-size:.8rem;color:#7dd3cf}.fields{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0}label{display:block;color:#aebccb}label input,label select{margin-top:5px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#090c10;padding:10px;font-size:12px}code{overflow-wrap:anywhere}[hidden]{display:none!important}@media(max-width:600px){.fields{grid-template-columns:1fr}header,main{padding:12px}}\n\n.catalogItem{padding:12px;border-top:1px solid #303844;overflow-wrap:anywhere}.catalogItem summary,.provider summary{cursor:pointer;padding:4px 0}.catalogItem[open]{background:#141a23}.catalogItem p{margin:6px 0}\n\n.toolControls{border-top:1px solid #303844;margin-top:12px;padding:12px 0}.toolControls label{margin:8px 0}.toolControls small{display:block;color:#aebccb;font-size:12px}.toolControls input,.toolControls select{max-width:420px}.toolControls button{margin-top:8px}\n:host{background:#090f10;--accent:#52e396;font-family:Inter,system-ui,sans-serif}\n:host{margin:auto;max-width:1900px}header,main{max-width:none}\nheader{padding:18px}header a{float:right;color:var(--accent)}\nmain{padding:0 4px 18px 0;display:grid;grid-template-columns:minmax(310px,32fr) minmax(380px,45fr) minmax(270px,30fr);align-items:start;gap:16px}\n#session,#status,#editor{grid-column:1/-1}\n#status{margin:0;font-size:.875rem;color:#8edebb}\n#registry{grid-column:1}#catalog{grid-column:2}#history{grid-column:3}\n.panel{background:#121a1c;min-width:0;border:1px solid #283637;border-radius:14px;margin:0;padding:18px;overflow-wrap:anywhere}\nh2{font-size:1.1rem;margin:0}h3{font-size:1rem}\np,label,button,.state{font-size:.9rem}p{margin:9px 0 13px}\nbutton,input,select{padding:8px 11px;border-radius:8px;background:#0b1214;border-color:#374748;max-width:100%}\nbutton:not(:disabled):hover,button:focus-visible,input:focus,select:focus{border-color:var(--accent);outline:1px solid var(--accent)}\n#add,#save,#pair,.toolControls button:not(:disabled){background:var(--accent);color:#062012;border-color:transparent;font-weight:650}\n.provider{padding:16px 0}.provider h3{margin:0}.provider p{margin:5px 0}.provider .row{margin:12px 0;gap:6px}\n.provider button{padding:6px 9px}.provider summary,.catalogItem summary{font:14px/1.5 monospace}\n#catalog .fields label:first-child{grid-column:1/-1}\n#catalogCount,.state,.catalogItem[open]>summary,#history summary{color:var(--accent)}\n.catalogItem[open]{background:#10241e;border-radius:8px}pre{font-size:13px;max-height:240px;overflow:auto}\n#historyList{max-height:64vh;overflow:auto}#historyList .catalogItem{padding-inline:0}\n@media(max-width:1120px){main{grid-template-columns:minmax(280px,2fr) minmax(330px,3fr)}#history{grid-column:1/-1}}\n@media(max-width:710px){main{display:flex;flex-direction:column;align-items:stretch}.panel{padding:14px}#catalog{order:1}#history{order:2}#registry{order:3}#editor{order:0}#session{order:-1}}\n\n#history>summary{cursor:pointer;font-weight:600;padding:6px 0;color:inherit}#history[open]>summary{margin-bottom:12px}\n\n/* MCP interaction is primary; diagnostics do not reserve a workspace column. */\nmain{grid-template-columns:minmax(280px,32fr) minmax(0,68fr)}#history{grid-column:1/-1}.schemaDetails{margin-top:12px;border-top:1px solid #283637;padding-top:8px}.schemaDetails>summary{color:#aebccb}.toolControls label{max-width:520px}.toolControls label input,.toolControls label select{display:block;width:100%}.toolControls h3{color:var(--accent)}\n@media(max-width:710px){#registry{order:0}#catalog{order:1}#history{order:2}#editor{order:0}}\n</style><main>\n<section class=\"panel\" id=\"session\"><h2>Local session</h2><p>Pair with the running reader. The key is held in memory only.</p><div class=\"row\"><input id=\"key\" type=\"password\" autocomplete=\"off\" aria-label=\"Reader pairing key\" placeholder=\"Reader pairing key\"><button id=\"pair\">Open registry</button><button id=\"lock\" disabled>Lock</button></div></section><p id=\"status\" role=\"status\">Not paired.</p>\n<section class=\"panel\" id=\"registry\" hidden><div class=\"row\"><h2>Registered providers</h2><button id=\"refresh\">Refresh</button><button id=\"add\">Register provider</button></div><p>Registration does not grant execution permission. Remote discovery is experimental; remote invocation is disabled.</p><div id=\"list\"></div></section>\n<section class=\"panel\" id=\"catalog\" hidden><h2>Capability catalog</h2><p>Search the latest discovered tools across connected providers. Approval labels are configuration metadata, not a grant of execution access. Refresh to update the connection snapshot.</p><div class=\"fields\"><label>Search capabilities<input type=\"search\" id=\"query\" maxlength=\"256\" placeholder=\"e.g. list devices, telemetry, integer\"></label><label>Provider<select id=\"filterProvider\"><option value=\"all\">All connected providers</option></select></label><label>Approval<select id=\"filterApproval\"><option value=\"all\">All capabilities</option><option value=\"approved\">Configured approval</option><option value=\"unapproved\">Not approved</option></select></label></div><p id=\"catalogCount\" role=\"status\"></p><div id=\"catalogResults\"></div></section>\n<section class=\"panel\" id=\"editor\" hidden><h2 id=\"editTitle\">Register provider</h2><div class=\"fields\"><label>Stable ID<input id=\"pid\" maxlength=\"64\"></label><label>Display name<input id=\"pname\" maxlength=\"100\"></label><label>Transport<select id=\"transport\"><option value=\"http\">Remote HTTP (Desktop Commander discovery)</option><option value=\"stdio\">Approved local stdio profile</option></select></label><label>HTTPS endpoint (optional for candidates)<input id=\"endpoint\" maxlength=\"512\" placeholder=\"Sample profile\"></label><label><input id=\"enabled\" type=\"checkbox\"> Enabled</label></div><fieldset id=\"approvals\" hidden><legend>Explicit local tool approval</legend><label><input type=\"checkbox\" id=\"sources\"> relay_sources</label><label><input type=\"checkbox\" id=\"minute\"> relay_minute</label><label><input type=\"checkbox\" id=\"addTool\"> add</label><label><input type=\"checkbox\" id=\"statusTool\"> system_status</label></fieldset><p>Local profiles: relay or python-example. Python requires the operator-configured STYX_PYTHON_EXAMPLE executable.</p><p>Do not paste credentials, tokens or secret-bearing URLs.</p><button id=\"save\">Save provider</button> <button id=\"cancel\">Cancel</button></section>\n<details class=\"panel\" id=\"history\" hidden><summary>Advanced &middot; Execution journal</summary><div class=\"row\"><button id=\"refreshHistory\">Refresh history</button></div><p>Reader-session journal: latest 200 completed invocation attempts. Arguments and results are not retained. Browser validation failures are not sent to the reader. Restart clears this journal.</p><div id=\"historyList\"></div></details></main>";
 const document={getElementById:id=>shadow.getElementById(id),createElement:tag=>host.ownerDocument.createElement(tag)};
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

'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const demo=true;
 const simulate=demo?createDemoRegistry():null;

 if(demo){
  $('session').hidden=true;
  $('endpoint').parentElement.hidden=true;
  $('transport').options[0].textContent='Remote HTTP sample';
  $('history').querySelector('p').textContent='Latest 200 simulated attempts in this tab. Reload resets all sample state.';
  $('registry').querySelector('p').textContent='Sample providers only. Registration and connection changes stay in this tab. Remote execution is disabled.';
  $('editor').querySelector('p').textContent='Register a sample HTTP provider by ID and name. The two stdio profiles are relay and python-example.';
  $('editor').querySelectorAll('p')[1].textContent='Use fictional provider names only.';
  $('registry').before($('editor'));
 }
 let key='', records=[], editing=null, busy=false, authorizationLink='';
 const say=text=>{$('status').textContent=text;};
 const el=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
 function button(text,fn,disabled=false){const b=el('button',text);b.disabled=disabled;b.onclick=fn;return b;}
 function lock(){$('history').open=false;$('history').hidden=true;$('historyList').replaceChildren();key='';records=[];authorizationLink='';$('catalog').hidden=true;$('catalogResults').replaceChildren();$('query').value='';$('filterApproval').value='all';$('key').value='';$('registry').hidden=true;$('editor').hidden=true;$('lock').disabled=true;$('list').replaceChildren();say('Locked. Existing connections remain until disconnected or reader shutdown.');}
 async function api(action,payload){
  if(busy)return;busy=true;
  try{
   let data;try{data=simulate(action,payload);}finally{if(action==='invoke')renderHistory(simulate().history);}
   if(action==='invoke')return data.result;
   records=data.providers;
   if(Array.isArray(data.history))renderHistory(data.history);
   render();renderCatalog();
   $('registry').hidden=false;$('catalog').hidden=false;$('lock').disabled=false;
   say(demo?'Simulation · '+records.length+' registered providers · Live connections unavailable here':data.authorizationUrl?'Authorization required. Follow the link below.':'Registry loaded. '+records.length+' registered providers.');return true;
  }catch(e){say(e.message);if(action==='invoke')throw e;return false;}finally{busy=false;}
 }
 function render(){
  const list=$('list');list.replaceChildren();
  for(const p of records){
   const box=el('article','','provider');box.append(el('h3',p.name),el('p',p.transport+' · '+p.id+' · '+(p.enabled?'Enabled':'Disabled')),el('p',p.status,'state'));
   if(p.endpoint)box.append(el('p',p.endpoint));
   const actions=el('div','','row');
   actions.append(button('Connect',()=>api('connect',{id:p.id}),!p.enabled||p.status==='Connected'||p.status==='Awaiting authorization'),button('Disconnect',()=>api('disconnect',{id:p.id}),!['Connected','Awaiting authorization'].includes(p.status)),button('Edit',()=>edit(p)),button('Remove',()=>{if(confirm('Remove '+p.name+'?'))api('remove',{id:p.id});}));
   box.append(actions);
   const inventory=el('details','');inventory.append(el('summary',p.discoveredTools.length+' discovered capabilities'));
   for(const t of p.discoveredTools){
    const d=el('details','');d.append(el('summary',t.name+' — '+(t.approved?'Approved':'Not approved')),el('p',t.description),el('pre',JSON.stringify(t.inputSchema,null,2)));inventory.append(d);
   }
   if(p.discoveredTools.length)box.append(inventory);
   list.append(box);
  }
 }
 function renderCatalog(){
  const select=$('filterProvider'),previous=select.value;
  select.replaceChildren(new Option('All connected providers','all'));
  for(const p of records.filter(p=>p.status==='Connected'))select.add(new Option(p.name,p.id));
  if([...select.options].some(o=>o.value===previous))select.value=previous;
  const all=StyxCatalog.catalog(records), rows=StyxCatalog.catalog(records,{query:$('query').value,provider:select.value,approval:$('filterApproval').value});
  $('catalogCount').textContent=rows.length+' of '+all.length+' discovered capabilities in latest snapshot';
  const results=$('catalogResults');results.replaceChildren();
  for(const t of rows){
   const box=el('details','','catalogItem');
   box.append(el('summary',t.name),el('p',t.providerName+' / '+t.transport+' / '+(t.approved?'Configured approval':'Not approved'),'state'),el('p',t.description));
   box.append(toolControls(t));
   const schema=el('details','','schemaDetails');schema.append(el('summary','Input schema'),el('pre',JSON.stringify(t.inputSchema,null,2)));box.append(schema);
   box.open=StyxControls.executable(t)||rows[0]===t;
   results.append(box);
  }
  if(!rows.length)results.append(el('p','No matching capabilities. Connect providers or change filters.'));
 }
 function renderHistory(entries){
  const list=$('historyList');list.replaceChildren();
  if(!entries.length)list.append(el('p','No completed invocation attempts in this reader session.'));
  for(const e of entries){
   const item=el('details','','catalogItem');
   item.append(el('summary',e.provider+' / '+e.tool+' / '+e.outcome+' / '+e.durationMs+' ms'),el('pre',JSON.stringify(e,null,2)));
   list.append(item);
  }
  $('history').hidden=false;
 }
 $('refreshHistory').onclick=()=>demo?renderHistory(simulate().history):api();
 function toolControls(t){
  const section=el('div','','toolControls'), fields=StyxControls.fields(t.inputSchema), allowed=StyxControls.executable(t);
  if(!fields){section.append(el('p','Schema preview only: interactive controls do not support this schema.'));return section;}
  section.append(el('h3',allowed?'Example invocation':'Parameter preview · Execution disabled'));
  const controls=new Map();
  for(const f of fields){
   const label=el('label',f.name+(f.required?' (required)':' (optional)'));
   let input;
   if(f.choices){
    input=document.createElement('select');input.add(new Option('Select a value',''));
    for(const choice of f.choices)input.add(new Option(String(choice),String(choice)));
   }else{
    input=document.createElement('input');input.type=f.type==='integer'?'number':'text';
    if(f.type==='integer')input.step='1';
   }
   input.required=f.required;input.disabled=!allowed;input.autocomplete='off';label.append(input);
   if(f.description)label.append(el('small',f.description));
   section.append(label);controls.set(f.name,input);
  }
  if(!fields.length)section.append(el('p','No parameters required.'));
  const output=el('pre','');output.hidden=true;output.setAttribute('role','status');
  const run=button(allowed?(demo?'Run simulation':'Run approved example'):'Execution disabled',async()=>{
   if(busy||!allowed)return;
   try{
    const values=Object.fromEntries([...controls].map(([k,v])=>[k,v.value]));
    const args=StyxControls.argumentsFrom(fields,values);
    run.disabled=true;output.hidden=false;output.textContent='Running...';
    const result=await api('invoke',{id:t.providerId,name:t.name,arguments:args});
    if(!result)throw Error('No result returned');
    output.textContent=(result.isError?'Tool reported an error\n':'Result\n')+JSON.stringify(result.structuredContent??result.content??result,null,2);
   }catch(e){output.hidden=false;output.textContent=e.message;}finally{run.disabled=!allowed;}
  },!allowed);
  section.append(run,output);return section;
 }
 $('query').oninput=renderCatalog;$('filterProvider').onchange=renderCatalog;$('filterApproval').onchange=renderCatalog;
 function mode(){const local=$('transport').value==='stdio';$('endpoint').disabled=local;$('approvals').hidden=!local;const py=$('pid').value.trim()==='python-example';for(const id of ['sources','minute'])$(id).parentElement.hidden=py;for(const id of ['addTool','statusTool'])$(id).parentElement.hidden=!py;}
 function edit(p=null){editing=p?.id||null;$('editor').hidden=false;$('editor').scrollIntoView({block:'nearest'});$('editTitle').textContent=p?'Edit provider':'Register provider';$('pid').value=p?.id||'';$('pid').disabled=!!p;$('pname').value=p?.name||'';$('transport').value=p?.transport||'http';$('transport').disabled=!!p;$('endpoint').value=p?.endpoint||'';$('enabled').checked=p?.enabled||false;$('sources').checked=p?.approvedTools?.includes('relay_sources')||false;$('minute').checked=p?.approvedTools?.includes('relay_minute')||false;$('addTool').checked=p?.approvedTools?.includes('add')||false;$('statusTool').checked=p?.approvedTools?.includes('system_status')||false;mode();}
 $('transport').onchange=mode;$('pid').oninput=mode;
 $('pair').onclick=async()=>{if(busy)return;key=$('key').value.trim();$('key').value='';await api();};
 $('lock').onclick=()=>{if(!busy)lock();};$('refresh').onclick=()=>api();$('add').onclick=()=>edit();$('cancel').onclick=()=>{$('editor').hidden=true;};
 $('save').onclick=async()=>{const transport=$('transport').value;const p={id:$('pid').value.trim(),name:$('pname').value.trim(),transport,enabled:$('enabled').checked,approvedTools:transport==='stdio'?($('pid').value.trim()==='python-example'?[...($('addTool').checked?['add']:[]),...($('statusTool').checked?['system_status']:[])]:[...($('sources').checked?['relay_sources']:[]),...($('minute').checked?['relay_minute']:[])]):[],...(transport==='http'?{endpoint:$('endpoint').value.trim()}: {})};if(await api(editing?'update':'add',p))$('editor').hidden=true;};
 window.addEventListener('pagehide',()=>{key='';$('key').value='';});
 api();
})();
}
