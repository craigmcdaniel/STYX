'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const demo=location.origin!=='http://127.0.0.1:8787'||new URLSearchParams(location.search).has('demo');
 const simulate=demo?createDemoRegistry():null;
 if(window!==window.top)document.querySelector('header').hidden=true;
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
  if(busy||(!demo&&location.origin!=='http://127.0.0.1:8787'))return;busy=true;
  try{
   let data; if(demo){try{data=simulate(action,payload);}finally{if(action==='invoke')renderHistory(simulate().history);}}else{
   const res=await fetch('/styx/providers',{method:action?'POST':'GET',headers:{Authorization:'Bearer '+key,...(action?{'Content-Type':'application/json'}:{})},...(action?{body:JSON.stringify({action,payload})}:{}),cache:'no-store'});
   if(res.status===401){lock();throw Error('Pair with the current reader key.');}
   data=await res.json();if(!res.ok)throw Error(data.error||'Request failed');
   }
   if(action==='invoke')return data.result;
   records=data.providers;
   if(Array.isArray(data.history))renderHistory(data.history);
   if(data.authorizationUrl){const u=new URL(data.authorizationUrl);if(u.origin==='https://mcp.desktopcommander.app')authorizationLink=u.href;}
   if(!records.some(p=>p.id==='desktop-commander'&&p.status==='Awaiting authorization'))authorizationLink='';
   render();renderCatalog();
   $('registry').hidden=false;$('catalog').hidden=false;$('lock').disabled=false;
   say(demo?'Simulation · '+records.length+' registered providers · Live connections unavailable here':data.authorizationUrl?'Authorization required. Follow the link below.':'Registry loaded. '+records.length+' registered providers.');return true;
  }catch(e){say(e.message);if(action==='invoke')throw e;return false;}finally{busy=false;}
 }
 function render(){
  const list=$('list');list.replaceChildren();
  if(authorizationLink){const a=el('a','Authorize Desktop Commander (opens new tab)');a.href=authorizationLink;a.target='_blank';a.rel='noopener noreferrer';list.append(a);}
  for(const p of records){
   const box=el('article','','provider');box.append(el('h3',p.name),el('p',p.transport+' · '+p.id+' · '+(p.enabled?'Enabled':'Disabled')),el('p',p.status,'state'));
   if(p.endpoint)box.append(el('p',p.endpoint));
   const actions=el('div','','row');
   actions.append(button('Connect',()=>api('connect',{id:p.id}),(!demo&&p.transport!=='stdio'&&!(p.id==='desktop-commander'&&p.endpoint==='https://mcp.desktopcommander.app/mcp'))||!p.enabled||p.status==='Connected'||p.status==='Awaiting authorization'),button('Disconnect',()=>api('disconnect',{id:p.id}),!['Connected','Awaiting authorization'].includes(p.status)),button('Edit',()=>edit(p)),button('Remove',()=>{if(confirm('Remove '+p.name+'?'))api('remove',{id:p.id});}));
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
 if(demo)api();else if(location.origin!=='http://127.0.0.1:8787'){$('pair').disabled=true;say('Provider management requires the local reader at 127.0.0.1:8787.');}
})();
