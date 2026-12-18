'use strict';
// Internal adapter. Only a registry constructed with the real restricted gateway can
// produce a live adapter. No reader configuration or routes instantiate this module.
const {createHash}=require('node:crypto');
const {isRestrictedLiveRegistry}=require('../provider-registry.cjs');
const {canonicalJson,uuidV5,PLAN_NAMESPACE}=require('./contracts.cjs');
const adapters=new WeakSet();
const digest=value=>createHash('sha256').update(canonicalJson(value)).digest('hex');
const permitted=new Set(['system_status','add']);
function createRestrictedCoordinatorAdapter({registry,ledger}) {
  if(!isRestrictedLiveRegistry(registry,ledger)||!ledger||typeof ledger.get!=='function')
    throw Error('RESTRICTED_LIVE_REGISTRY_REQUIRED');
  function current(cap) {
    if(cap.providerId!=='python-example'||!permitted.has(cap.toolName))throw Error('INVOCATION_DENIED');
    const d=registry.dispatchDescriptor(cap.providerId,cap.toolName);
    const p=registry.list().find(x=>x.id===cap.providerId);
    const t=p?.discoveredTools.find(x=>x.name===cap.toolName);
    if(!p?.enabled||p.status!=='Connected'||!p.approvedTools.includes(cap.toolName)||!t?.approved)
      throw Error('INVOCATION_DENIED');
    if(digest(t.inputSchema)!==cap.schemaDigest)throw Error('SCHEMA_CHANGED');
    return {descriptor:d,inputSchema:t.inputSchema};
  }
  function metadata(r) {
    if(!r)return undefined;
    return Object.freeze({reservationId:r.reservationId,requestId:r.requestId,
      run:r.run,attempt:r.attempt,state:r.state,revision:r.revision,fenced:r.fenced});
  }
  function disposition(key) {
    try{return metadata(ledger.get(key));}catch{return undefined;}
  }
  const api=Object.freeze({
    mode:'live',
    runIdentity(key) {
      return uuidV5(PLAN_NAMESPACE,'restricted-workflow:'+ledger.workflowIdentity(key));
    },
    hasRun(runId) { return ledger.hasWorkflowRun(runId); },
    catalog() {
      const p=registry.list().find(x=>x.id==='python-example');
      if(!p?.enabled||p.status!=='Connected')return [];
      return p.discoveredTools.filter(t=>permitted.has(t.name)&&t.approved).flatMap(t=>{
        try {
          registry.dispatchDescriptor(p.id,t.name);
          return [{providerId:p.id,toolName:t.name,inputSchema:t.inputSchema,
            enabled:true,connected:true,approved:true,readOnlyHint:true}];
        } catch{return [];}
      });
    },
    authorize({capability}) {
      try {
        const {descriptor}=current(capability);
        return {decision:'allowed',reason:'approved',policyVersion:descriptor.policy};
      } catch(e) {
        return {decision:'denied',reason:e.message==='SCHEMA_CHANGED'?'schema_changed':
          e.message==='INVOCATION_DENIED'?'unapproved':'policy_error',policyVersion:'registry-v1'};
      }
    },
    describe(capability) {
      try{return current(capability).inputSchema;}catch{return null;}
    },
    async invoke({runId,attemptId,capability,args,authorization},signal) {
      const key='wf:'+runId+':'+attemptId;
      let d;
      try {
        d=current(capability).descriptor;
        if(authorization?.decision!=='allowed'||authorization.policyVersion!==d.policy||signal?.aborted)
          return {status:'rejected',code:signal?.aborted?'cancel_requested':'invalid_input'};
      } catch{return {status:'rejected',code:'invalid_input'};}
      let response;
      try {
        response=await registry.invokeReserved({key,run:runId,attempt:attemptId,
          provider:capability.providerId,tool:capability.toolName,...d,mode:'live',args},signal);
      } catch (error) {
        // Unknown failures cannot establish that transport did not run.
        const reservation=disposition(key);
        if(reservation && reservation.state!=='rejected')return {status:'unresolved',reservation};
        const preflight=['POLICY_CHANGE_PENDING','HANDOFF_REJECTED','INVOCATION_DENIED',
          'SCHEMA_OR_POLICY_DRIFT','CANCELLED_BEFORE_DISPATCH','INVALID_ARGUMENTS',
          'UNSUPPORTED_SCHEMA','GATEWAY_CLOSED','SCOPE_CONFLICT','KEY_CONFLICT'];
        if(preflight.includes(error?.message))return {status:'rejected',
          code:signal?.aborted?'cancel_requested':'invalid_input',reservation};
        return {status:'unresolved',reservation};
      }
      const reservation=metadata(response.reservation)||disposition(key);
      if(response.status==='success'||response.status==='provider_error') {
        const receipt=response.receipt;
        if(!receipt||receipt.source!=='registry'||!reservation||
          reservation.run!==runId||reservation.attempt!==attemptId||
          receipt.provider!==capability.providerId||receipt.tool!==capability.toolName)
          return {status:'unresolved',reservation};
        return {status:response.status,value:response.value,journalId:receipt.journalId,reservation};
      }
      // A replay never reconstructs a transient result, even for confirmed rows.
      return {status:'unresolved',reservation};
    }
  });
  adapters.add(api);
  return api;
}
module.exports={createRestrictedCoordinatorAdapter,isRestrictedCoordinatorAdapter:api=>adapters.has(api)};
