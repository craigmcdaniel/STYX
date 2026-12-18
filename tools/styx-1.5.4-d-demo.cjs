'use strict';
// Run with STYX_PYTHON_EXAMPLE set to an approved Python environment.
// All state is temporary. Output contains correlation metadata only.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {openLedger}=require('../bridge/reservations/ledger.cjs');
const {createRegistryAuthority}=require('../bridge/gateway/registry-evidence.cjs');
const {createRegistry}=require('../bridge/provider-registry.cjs');
const {createRestrictedCoordinatorAdapter}=require('../bridge/orchestration/restricted-adapter.cjs');
const {SequentialCoordinator}=require('../bridge/orchestration/coordinator.cjs');
const {createPlan}=require('../bridge/orchestration/planner.cjs');
const {canonicalJson}=require('../bridge/orchestration/contracts.cjs');
async function main() {
  if(!process.env.STYX_PYTHON_EXAMPLE)throw Error('STYX_PYTHON_EXAMPLE is required');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'styx-live-demo-'));
  const authority=createRegistryAuthority(randomBytes(32));
  let ledger,registry;
  try {
    ledger=openLedger(dir,{key:randomBytes(32),keyId:'demo',verifyCompletion:authority.verify});
    registry=createRegistry({file:path.join(dir,'providers.json'),reservation:{ledger,authority}});
    await registry.act('add',{id:'python-example',name:'Python',transport:'stdio',
      enabled:true,approvedTools:['system_status','add']});
    await registry.act('connect',{id:'python-example'});
    const adapter=createRestrictedCoordinatorAdapter({registry,ledger});
    const catalog=adapter.catalog();
    const cap=toolName=>({kind:'capability',schemaVersion:1,providerId:'python-example',toolName,
      schemaDigest:createHash('sha256').update(canonicalJson(catalog.find(c=>c.toolName===toolName).inputSchema)).digest('hex')});
    const definition={kind:'workflow',schemaVersion:1,id:'isolated-status-sum',revision:1,name:'Status and sum',
      steps:[
        {kind:'step',schemaVersion:1,id:'status',capability:cap('system_status'),bindings:[],
          outputType:'string',assertEquals:'Online'},
        {kind:'step',schemaVersion:1,id:'sum',capability:cap('add'),
          bindings:[{kind:'binding',schemaVersion:1,target:'a',source:'literal',value:19},
            {kind:'binding',schemaVersion:1,target:'b',source:'literal',value:23}],
          condition:{kind:'condition',schemaVersion:1,stepId:'status',pointer:'',equals:'Online'},
          outputType:'integer',assertEquals:42}
      ]};
    const plan=createPlan(definition,{capabilities:catalog,mode:'live'}).plan;
    const engine=new SequentialCoordinator({gateway:adapter});
    const run=engine.start(plan,{idempotencyKey:'isolated-demo'}).run;
    const result=await engine.wait(run.runId);
    if(result.run.status!=='succeeded'||result.receipts.length!==2)throw Error('DEMO_FAILED');
    const db=new DatabaseSync(path.join(dir,'ledger.sqlite'));
    let reservations;
    try {
      reservations=db.prepare('SELECT id,request_id,run_id,attempt_id,provider,tool,state,fenced FROM reservations WHERE run_id=? ORDER BY rowid').all(run.runId);
    } finally {db.close();}
    console.log(JSON.stringify({mode:'live',runId:run.runId,planId:plan.planId,status:result.run.status,
      authorizations:result.authorizations.map(a=>({attemptId:a.attemptId,decision:a.decision})),
      events:result.events.map(({sequence,type,status,attemptId,receiptId})=>({sequence,type,status,attemptId,receiptId})),
      receipts:result.receipts.map(({receiptId,attemptId,journalId,source,outcome})=>({receiptId,attemptId,journalId,source,outcome})),
      reservations},null,2));
  } finally {
    if(registry)await registry.close();
    if(ledger)ledger.close();
    authority.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
