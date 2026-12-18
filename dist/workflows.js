'use strict';
(()=>{
 const root=document.getElementById('workflowView'), W=StyxWorkflow;
 const examples=W.examples(), drafts=structuredClone(examples);
 const engine=new W.SequentialCoordinator({gateway:{...W.createSimulation(),
   invoke:async r=>{await new Promise(ok=>setTimeout(ok,300));return W.createSimulation().invoke(r);}}});
 let selected=0,plan=null,runId=null,history=[],message='',inspected=null;
 const edited=new Set(), invalidDrafts=new Map();
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(label,fn,disabled=false)=>{const b=el('button',label,'button');b.disabled=disabled;b.onclick=fn;return b;};
 const field=(parent,label,node)=>{const l=el('label',label,'wfField');l.append(node);parent.append(l);return node;};
 const invalidFor=(id)=>{let m=invalidDrafts.get(id);if(!m){m=new Map();invalidDrafts.set(id,m);}return m;};
 const rawValue=(key,value)=>invalidFor(drafts[selected].id).has(key)?invalidFor(drafts[selected].id).get(key):value;
 const anyInvalid=()=>invalidFor(draft().id).size>0;
 const setMessage=(text)=>{message=text;const n=root.querySelector('#wfMessage');if(n)n.textContent=text;};
 const updateRunButton=()=>{const b=root.querySelector('#runSimulation');if(b)b.disabled=!plan||!!runId||anyInvalid();};
 const input=(value,fn,type='text',invalidKey=null)=>{const n=el('input');n.type=type;n.value=invalidKey?rawValue(invalidKey,value):value;
  if(invalidKey&&invalidFor(draft().id).has(invalidKey)){n.setAttribute('aria-invalid','true');n.title='Invalid JSON scalar. Correct this value before validating.';}
  n.oninput=()=>fn(n.value,n);return n;};
 const select=(values,value,fn)=>{const n=el('select');for(const [v,label] of values)n.add(new Option(label,v));n.value=value;n.onchange=()=>fn(n.value);return n;};
 const draft=()=>drafts[selected];
 function updateDraftMessage(){
  if(anyInvalid())setMessage('Correct invalid JSON fields before validating or running.');
  else if(!plan)setMessage('Changes require validation.');
  updateRunButton();
 }
 function changed(structural=false){
  edited.add(draft().id);plan=null;
  const old=root.querySelector('#validatedPlan');if(old)old.remove();
  updateDraftMessage();
  if(structural)render();
 }
 function rejectJson(key,node){
  invalidFor(draft().id).set(key,node.value);node.setAttribute('aria-invalid','true');
  node.title='Invalid JSON scalar. Correct this value before validating.';
  plan=null;edited.add(draft().id);
  const old=root.querySelector('#validatedPlan');if(old)old.remove();
  updateDraftMessage();
 }
 function acceptJson(key,node){
  invalidFor(draft().id).delete(key);node.removeAttribute('aria-invalid');node.removeAttribute('title');
 }
 function validate(){
  if(anyInvalid()){plan=null;setMessage('Correct invalid JSON fields before validating.');updateRunButton();return;}
  try{
   if(edited.has(draft().id)){draft().revision++;edited.delete(draft().id);}
   plan=W.createPlan(draft(),{capabilities:W.catalog,mode:'simulation'}).plan;
   message='Plan validated for simulation.';
  }catch(e){plan=null;message='Validation failed: '+(e.code||e.message);}
  render();
 }
 function begin(){
  if(!plan||runId||anyInvalid())return;
  try{
   const r=engine.start(plan,{idempotencyKey:'ui-'+W.randomUUID()});
   runId=r.run.runId;if(!inspected)inspected=runId;setMessage('Simulation running.');
   const run=root.querySelector('#runSimulation'),cancel=root.querySelector('#cancelSimulation');
   if(run)run.disabled=true;if(cancel)cancel.disabled=false;
   const activeRunId=runId;
   engine.wait(activeRunId).then(snapshot=>{
    message='Simulation '+snapshot.run.status+'.';runId=null;setMessage(message);
    updateRunButton();const cancelButton=root.querySelector('#cancelSimulation');if(cancelButton)cancelButton.disabled=true;
    history.unshift(activeRunId);appendHistoryButton(activeRunId);
    if(inspected===activeRunId)showInspection(activeRunId);
   }).catch(e=>{message='Simulation recovery error: '+(e.code||e.message);runId=null;setMessage(message);updateRunButton();});
  }catch(e){setMessage(e.code||e.message);}
 }
 function markInvalidOnRender(node,key){
  if(invalidFor(draft().id).has(key)){node.setAttribute('aria-invalid','true');node.title='Invalid JSON scalar. Correct this value before validating.';}
 }
 function editStep(box,step,i){
  const cap=step.capability.toolName;
  const choose=select(W.catalog.map(c=>[c.toolName,c.toolName]),cap,v=>{
   const example=W.examples()[0].steps[v==='add'?1:0];
   const next=structuredClone(example);next.id=step.id;delete next.condition;
   draft().steps[i]=next;changed(true);
  });
  field(box,'Capability',choose);
  const schema=W.catalog.find(c=>c.toolName===cap).inputSchema;
  for(const target of Object.keys(schema.properties)){
   let binding=step.bindings.find(b=>b.target===target);
   if(!binding){binding={kind:'binding',schemaVersion:1,target,source:'literal',value:0};step.bindings.push(binding);}
   field(box,target+' source',select([['literal','Literal'],['stepResult','Previous result']],binding.source,v=>{
    if(v==='stepResult'&&!i){setMessage('A previous step is required.');return;}
    delete binding.value;delete binding.stepId;delete binding.pointer;binding.source=v;
    if(v==='literal')binding.value=0;else{binding.stepId=draft().steps[i-1].id;binding.pointer='';}
    changed(true);
   }));
   if(binding.source==='literal')field(box,target+' value',input(binding.value,v=>{binding.value=v===''?null:Number(v);changed();},'number'));
   else{
    field(box,target+' previous step',select(draft().steps.slice(0,i).map(s=>[s.id,s.id]),binding.stepId,v=>{binding.stepId=v;changed(true);}));
    field(box,target+' JSON Pointer',input(binding.pointer,v=>{binding.pointer=v;changed();}));
   }
  }
  const conditions=[['','Always'],...draft().steps.slice(0,i).map(s=>[s.id,'When '+s.id+' equals'])];
  field(box,'Condition',select(conditions,step.condition?.stepId||'',v=>{
   if(!v)delete step.condition;
   else{const source=draft().steps.find(s=>s.id===v);step.condition={kind:'condition',schemaVersion:1,stepId:v,pointer:'',equals:source.outputType==='integer'?42:'Online'};}
   changed(true);
  }));
  if(step.condition){
   field(box,'Condition pointer',input(step.condition.pointer,v=>{step.condition.pointer=v;changed();}));
   const key='condition:'+step.id, n=input(JSON.stringify(step.condition.equals),(v,node)=>{
    try{const value=JSON.parse(v);acceptJson(key,node);step.condition.equals=value;changed();}
    catch{rejectJson(key,node);}
   },'text',key);
   markInvalidOnRender(n,key);field(box,'Expected scalar (JSON)',n);
  }
  const key='assert:'+step.id, n=input(JSON.stringify(step.assertEquals??null),(v,node)=>{
   try{const x=JSON.parse(v);acceptJson(key,node);if(x===null)delete step.assertEquals;else step.assertEquals=x;changed();}
   catch{rejectJson(key,node);}
  },'text',key);
  markInvalidOnRender(n,key);field(box,'Expected output (JSON)',n);
  if(draft().steps.length>1)box.append(button('Remove step',()=>{draft().steps.splice(i,1);changed(true);}));
 }
 function showInspection(id){
  const panel=root.querySelector('#historyInspection');if(!panel)return;
  panel.replaceChildren();
  const s=engine.get(id);if(!s)return;
  panel.append(el('h4','Run '+s.run.status));
  if(s.fault||s.eventWindow?.gap)panel.append(el('p','Incomplete history or retention gap. '+JSON.stringify(s.fault||s.eventWindow.gap),'wfMessage'));
  for(const a of s.attempts){
   const d=el('details',undefined,'wfStep');d.append(el('summary',a.stepId+' / '+a.status));
   const auth=s.authorizations.find(x=>x.attemptId===a.attemptId),r=s.results.find(x=>x.attemptId===a.attemptId),receipt=s.receipts.find(x=>x.attemptId===a.attemptId);
   d.append(el('pre',JSON.stringify({authorization:auth,result:r,receipt},null,2)));panel.append(d);
  }
  const events=el('details');events.append(el('summary','Event timeline'),el('pre',JSON.stringify(s.events,null,2)));panel.append(events);
 }
 function appendHistoryButton(id){
  const list=root.querySelector('#runList');if(!list)return;
  const empty=list.querySelector('p');if(empty)empty.remove();
  const s=engine.get(id);if(!s)return;
  list.prepend(button(s.run.status+' / '+id,()=>{inspected=id;showInspection(id);}));
 }
 function render(){
  if(root.hidden)return;
  root.replaceChildren();
  const head=el('section',undefined,'card wfPanel');
  head.append(el('div','STYX / WORKFLOWS','overline'),el('h2','Workflow workspace'),
   el('p','Simulation only. Live orchestration is disabled. Changes and history stay in this tab.'));
  field(head,'Workflow catalog',select(drafts.map((d,i)=>[String(i),d.name]),String(selected),v=>{
   if(runId)return;selected=Number(v);plan=null;message='';render();
  }));
  head.append(button('Duplicate workflow',()=>{
   if(runId)return;
   const d=structuredClone(draft());d.id='workflow-'+W.randomUUID().slice(0,8);d.name+=' copy';d.revision=1;
   drafts.push(d);selected=drafts.length-1;plan=null;message='';render();
  },!!runId),button('Delete workflow',()=>{
   if(runId||drafts.length<2||!confirm('Delete this session workflow?'))return;
   drafts.splice(selected,1);selected=0;plan=null;message='';render();
  },!!runId||drafts.length<2));
  field(head,'Workflow name',input(draft().name,v=>{draft().name=v;changed();}));
  root.append(head);
  const edit=el('section',undefined,'card wfPanel');edit.append(el('h3','Definition · revision '+draft().revision));
  for(const [i,step] of draft().steps.entries()){
   const box=el('details',undefined,'wfStep');box.open=true;box.append(el('summary',(i+1)+'. '+step.id+' / '+step.capability.toolName));
   editStep(box,step,i);edit.append(box);
  }
  edit.append(button('Add step',()=>{
   if(draft().steps.length>=16)return;
   const s=structuredClone(W.examples()[0].steps[1]);s.id='step-'+(draft().steps.length+1);delete s.condition;
   while(draft().steps.some(x=>x.id===s.id))s.id+='x';
   draft().steps.push(s);changed(true);
  }),button('Validate and plan',validate),button('Run simulation',begin,!plan||!!runId||anyInvalid()),
   button('Cancel run',()=>{
    if(!runId)return;engine.cancel(runId);setMessage('Cancellation requested.');
    const cancel=root.querySelector('#cancelSimulation');if(cancel)cancel.disabled=true;
   },!runId));
  const runButton=edit.querySelectorAll('button')[edit.querySelectorAll('button').length-2];runButton.id='runSimulation';
  const cancelButton=edit.querySelectorAll('button')[edit.querySelectorAll('button').length-1];cancelButton.id='cancelSimulation';
  const msg=el('p',message,'wfMessage');msg.id='wfMessage';edit.append(msg);
  if(plan){const d=el('details');d.id='validatedPlan';d.append(el('summary','Validated plan '+plan.planId),el('pre',JSON.stringify(plan,null,2)));edit.append(d);}
  root.append(edit);
  const hist=el('section',undefined,'card wfPanel');hist.id='executionHistory';hist.append(el('h3','Execution history'));
  const list=el('div');list.id='runList';
  if(!history.length)list.append(el('p','No simulation runs yet.'));
  for(const id of history.slice(0,50)){
   const s=engine.get(id);if(!s)continue;
   list.append(button(s.run.status+' / '+id,()=>{inspected=id;showInspection(id);}));
  }
  hist.append(list);const inspection=el('div');inspection.id='historyInspection';hist.append(inspection);
  root.append(hist);if(inspected)showInspection(inspected);
 }
 document.getElementById('workflowsNav').onclick=()=>{navigate('workflowsNav');render();};
})();