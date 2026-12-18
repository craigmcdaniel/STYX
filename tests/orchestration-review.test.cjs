'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const c = require('../bridge/orchestration/contracts.cjs');
const p = require('../bridge/orchestration/planner.cjs');
const { createCoherentTrace } = require('./fixtures/orchestration-traces.cjs');
const digest = x => createHash('sha256').update(c.canonicalJson(x)).digest('hex');
const schemas = {
  system_status: {type:'object',properties:{},required:[],additionalProperties:false},
  add: {type:'object',properties:{a:{type:'integer'},b:{type:'integer'}},required:['a','b'],additionalProperties:false}
};
const caps = Object.entries(schemas).map(([toolName,inputSchema]) => ({
  providerId:'python-example',toolName,inputSchema,enabled:true,connected:true,approved:true,readOnlyHint:true
}));
function workflow() {
  const cap = name => ({kind:'capability',schemaVersion:1,providerId:'python-example',toolName:name,schemaDigest:digest(schemas[name])});
  return {kind:'workflow',schemaVersion:1,id:'review-check',revision:1,name:'Review check',steps:[
    {kind:'step',schemaVersion:1,id:'status',capability:cap('system_status'),bindings:[],outputType:'string',assertEquals:'Online'},
    {kind:'step',schemaVersion:1,id:'sum',capability:cap('add'),bindings:[
      {kind:'binding',schemaVersion:1,target:'a',source:'literal',value:19},
      {kind:'binding',schemaVersion:1,target:'b',source:'literal',value:23}
    ],condition:{kind:'condition',schemaVersion:1,stepId:'status',pointer:'',equals:'Online'},outputType:'integer',assertEquals:42}
  ]};
}
const plan = () => p.createPlan(workflow(),{capabilities:caps}).plan;
const trace = () => createCoherentTrace(plan(),'succeeded',['succeeded','succeeded']);
test('01 arbitrary Python tool cannot be executable', () => {
  const w=workflow(); w.steps[0].capability.toolName='arbitrary';
  const catalog=caps.map(x=>x.toolName==='system_status'?{...x,toolName:'arbitrary'}:x);
  assert.equal(p.assessExecutability(w,{capabilities:catalog}).executable,false);
});
test('02 integer conditions are accepted', () => {
  const w=workflow(); w.steps[0].outputType='integer'; w.steps[0].assertEquals=42;
  w.steps[1].condition.equals=42;
  assert.equal(c.validateDefinition(w),w);
});
test('03 plan step edits invalidate the plan', () => {
  const x=structuredClone(plan()); x.steps[1].bindings[0].value=20;
  assert.throws(()=>c.validateRecord(x));
});
test('04 empty plans are rejected', () => {
  const x=structuredClone(plan()); x.steps=[];
  assert.throws(()=>c.validateRecord(x));
});
test('05 standalone steps reject nested unsafe pointers', () => {
  const x=workflow().steps[1]; x.bindings[0]={kind:'binding',schemaVersion:1,target:'a',source:'stepResult',stepId:'status',pointer:'/constructor/prototype'};
  assert.throws(()=>c.validateRecord(x));
});
test('06 authorization helper rejects invalid decisions and malformed records', () => {
  const x={kind:'authorization',schemaVersion:1,attemptId:'00000000-0000-5000-8000-000000000001',decision:'unknown',reason:'unapproved',policyVersion:'v1'};
  assert.throws(()=>c.validateAuthorization(x));
  assert.throws(()=>c.validateAuthorization({...x,decision:'denied',schemaVersion:2}));
});
test('07 boolean schemas can be planned but are not live compatible', () => {
  const w=workflow(); const catalog=structuredClone(caps);
  catalog[1].inputSchema.properties.flag={type:'boolean'}; catalog[1].inputSchema.required.push('flag');
  w.steps[1].capability.schemaDigest=digest(catalog[1].inputSchema);
  w.steps[1].bindings.push({kind:'binding',schemaVersion:1,target:'flag',source:'literal',value:true});
  assert.ok(p.createPlan(w,{capabilities:catalog}).plan);
  assert.equal(p.assessExecutability(w,{capabilities:catalog}).executable,false);
});
test('08 canonical arrays reject getters without evaluating them', () => {
  let reads=0; const x=[]; Object.defineProperty(x,0,{enumerable:true,configurable:true,get(){reads++;return 7;}});
  assert.throws(()=>c.canonicalJson(x)); assert.equal(reads,0);
});
test('09 plan revision edits invalidate the plan', () => {
  const x=structuredClone(plan()); x.revision++;
  assert.throws(()=>c.validateRecord(x));
});
test('trace requires terminal event and per-invocation authorization', () => {
  const a=trace().filter(x=>!(x.kind==='event'&&x.type==='run_finished'));
  assert.throws(()=>c.validateTrace(a));
  const b=trace().filter(x=>!(x.kind==='authorization'&&x.attemptId.endsWith('000000000011')));
  assert.throws(()=>c.validateTrace(b));
});
test('trace rejects out-of-order step completion', () => {
  const x=trace(); const e=x.filter(r=>r.kind==='event'&&r.type==='step_finished');
  [e[0].stepId,e[1].stepId]=[e[1].stepId,e[0].stepId];
  [e[0].attemptId,e[1].attemptId]=[e[1].attemptId,e[0].attemptId];
  [e[0].journalId,e[1].journalId]=[e[1].journalId,e[0].journalId];
  assert.throws(()=>c.validateTrace(x));
});
test('trace requires cancellation request for a cancelled run', () => {
  const x=createCoherentTrace(plan(),'cancelled',['cancelled','skipped'],{skippedCode:'cancel_requested'});
  x.find(r=>r.kind==='run').cancelRequested=false;
  assert.throws(()=>c.validateTrace(x));
});

test('plan snapshot verifies every immutable workflow field', () => {
  for (const mutate of [
    x=>x.workflowId='other', x=>x.workflowName='Other', x=>x.revision++,
    x=>x.steps.reverse(), x=>x.definitionDigest='f'.repeat(64), x=>x.mode='live'
  ]) {
    const x=structuredClone(plan()); mutate(x);
    assert.throws(()=>c.validateRecord(x));
  }
  const x=structuredClone(plan()); x.steps[1].id=x.steps[0].id;
  const definition={kind:'workflow',schemaVersion:1,id:x.workflowId,name:x.workflowName,revision:x.revision,steps:x.steps};
  x.definitionDigest=digest(definition); x.planId=c.expectedPlanId(x.definitionDigest,x.mode);
  assert.throws(()=>c.validateRecord(x),e=>e.code==='DUPLICATE_STEP_ID');
});
test('authorization helper enforces the entire versioned contract', () => {
  const good={kind:'authorization',schemaVersion:1,attemptId:'00000000-0000-5000-8000-000000000001',decision:'denied',reason:'unapproved',policyVersion:'v1'};
  for (const bad of [{...good,decision:'unknown'},{...good,schemaVersion:2},{...good,extra:true},{...good,attemptId:'bad'},{...good,decision:'allowed'},{...good,reason:'approved'}]) {
    assert.throws(()=>c.validateAuthorization(bad)); assert.throws(()=>c.validateRecord(bad));
  }
  assert.equal(c.validateAuthorization(good),good);
});
test('array descriptors and proxies are rejected without invoking getters', () => {
  let reads=0;
  const nested=[{}]; Object.defineProperty(nested,0,{enumerable:true,get(){reads++;return 'changed';}});
  assert.throws(()=>c.canonicalJson({nested})); assert.equal(reads,0);
  const hidden=[1]; Object.defineProperty(hidden,'0',{enumerable:false,value:1});
  const extra=[1]; extra[Symbol('extra')]=2;
  assert.throws(()=>c.canonicalJson(hidden)); assert.throws(()=>c.canonicalJson(extra));
  let traps=0; const proxy=new Proxy([1],{get(){traps++;return 2;},ownKeys(){traps++;return [];}});
  assert.throws(()=>c.canonicalJson(proxy)); assert.equal(traps,0);
});
test('live compatibility rejects number and boolean schemas while retaining planning support', () => {
  for (const [type,value] of [['number',1],['boolean',true]]) {
    const w=workflow(), catalog=structuredClone(caps);
    catalog[1].inputSchema.properties.extra={type}; catalog[1].inputSchema.required.push('extra');
    w.steps[1].capability.schemaDigest=digest(catalog[1].inputSchema);
    w.steps[1].bindings.push({kind:'binding',schemaVersion:1,target:'extra',source:'literal',value});
    assert.ok(p.createPlan(w,{capabilities:catalog}).plan);
    const assessment=p.assessExecutability(w,{capabilities:catalog});
    assert.equal(assessment.executable,false);
    assert.ok(assessment.issues.some(i=>i.code==='LIVE_SCHEMA_UNSUPPORTED'));
  }
});
test('trace validates condition outcomes, authorization events and cancellation ordering', () => {
  const skipped=createCoherentTrace(plan(),'succeeded',['succeeded','skipped']);
  assert.throws(()=>c.validateTrace(skipped));
  const noAuth=trace().filter(x=>!(x.kind==='event'&&x.type==='authorization'));
  noAuth.filter(x=>x.kind==='event').forEach((e,i)=>e.sequence=i+1);
  assert.throws(()=>c.validateTrace(noAuth));
  const late= createCoherentTrace(plan(),'cancelled',['cancelled','skipped'],{skippedCode:'cancel_requested'});
  const events=late.filter(x=>x.kind==='event'); const cancel=events.find(x=>x.type==='cancel_requested');
  const finish=events.find(x=>x.type==='step_finished'); [cancel.sequence,finish.sequence]=[finish.sequence,cancel.sequence];
  assert.throws(()=>c.validateTrace(late));
});
test('queued and running trace prefixes obey lifecycle constraints', () => {
  const queued=[plan(),{kind:'run',schemaVersion:1,runId:'00000000-0000-5000-8000-000000000001',planId:plan().planId,status:'queued',cancelRequested:false}];
  assert.equal(c.validateTrace(queued),queued);
  const running=trace().filter(x=>x.kind==='plan'||x.kind==='run'||(x.kind==='event'&&x.sequence<=4)||
    (['attempt','authorization','result'].includes(x.kind)&&x.attemptId.endsWith('000000000010')));
  const run=running.find(x=>x.kind==='run'); run.status='running'; delete run.finishedAt;
  assert.equal(c.validateTrace(running),running);
  const bad=structuredClone(running); bad.find(x=>x.kind==='run').cancelRequested=true;
  assert.throws(()=>c.validateTrace(bad));
});
