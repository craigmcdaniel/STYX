'use strict';
const {randomUUID}=require('node:crypto');
const {prepareRequest,snapshotData}=require('../reservations/ledger.cjs');
const {descriptor,argumentsFor,normalize}=require('./python-result.cjs');
function fail(code){throw Error(code);}
function createRestrictedGateway({ledger,authority,inspect,refresh,submit,mode='live',timeoutMs=30000}) {
  if (!['live','synthetic'].includes(mode) || authority?.kind!==(mode==='live'?'registry_completion':'synthetic_completion') ||
      !ledger || !authority || typeof inspect!=='function' || typeof submit!=='function' || typeof refresh!=='function' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>300000) fail('INVALID_GATEWAY');
  let tail=Promise.resolve(), closing=false, mutationEpoch=0;
  const pending=new Set();
  function exclusive(fn) {
    const next=tail.then(fn); tail=next.catch(()=>{}); return next;
  }
  function checked(provider,tool) {
    if(provider!=='python-example'||!['add','system_status'].includes(tool)) fail('INVOCATION_DENIED');
    const d=inspect(provider,tool);
    if(!d || !d.enabled || !d.connected || !d.approved || !d.generation || d.tool?.name!==tool) fail('INVOCATION_DENIED');
    return {schema:descriptor(d.tool),policy:d.policy,connection:d.generation};
  }
  function uncertain(key,reason) {
    try {
      const r=ledger.get(key);
      if(r && r.fenced && ['reserved','intent','unresolved','abandoned'].includes(r.state))
        return ledger.uncertain(key,r.revision,reason);
    } catch {}
    try { return ledger.get(key); } catch { return undefined; }
  }
  function needsRecovery() { try{return ledger.recoveryStatus().required;}catch{return true;} }
  function observe(r, response) {
    const work=Promise.resolve(response).then(
      packet=>exclusive(()=>{
        try {
          if(!packet || packet.journalFailure || packet.transportFailure || !packet.receipt) {
            const reason=packet?.transportFailure?'transport_error':packet?.journalFailure?'journal_failure':'receipt_missing';
            uncertain(r.key,reason==='transport_error'?reason:'receipt_missing');
            return {status:'unresolved',reason,...(packet?.transportFailure&&packet.receipt?{receipt:packet.receipt}:{})};
          }
          const normalized=normalize(r.tool,packet.result);
          const evidence=authority.issue(r,packet.receipt,normalized.outcome);
          const current=ledger.get(r.key);
          const updated=ledger.recordCompletion(r.key,current.revision,evidence);
          if(updated.state==='abandoned') return {status:'abandoned'};
          return {status:normalized.outcome,result:normalized.raw,receipt:packet.receipt,
            value:normalized.value, reservation:updated};
        } catch {
          const reason=needsRecovery()?'ledger_recovery_required':'invalid_completion';
          uncertain(r.key,'invalid_completion');
          return {status:'unresolved',reason};
        }
      }),
      ()=>exclusive(()=>{uncertain(r.key,'transport_error');return {status:'unresolved',reason:'transport_error'};})
    );
    pending.add(work);
    work.finally(()=>pending.delete(work)).catch(()=>{});
    return work;
  }
  function begin(snapshot, signal, epoch) {
    if(closing) fail('GATEWAY_CLOSED');
    if(epoch!==mutationEpoch) fail('POLICY_CHANGE_PENDING');
    if(signal?.aborted) fail('CANCELLED_BEFORE_DISPATCH');
    ledger.assertOwnership();
    if(snapshot.mode!==mode) fail('INVOCATION_DENIED');
    // A matching replay only reads the durable disposition, even after reconnect.
    // It never obtains a permit or reaches transport.
    if(ledger.get(snapshot.key)) {
      const reservation=ledger.reserve(snapshot);
      return {replay:{status:'replay',reservation}};
    }
    const current=checked(snapshot.provider,snapshot.tool);
    if(current.schema!==snapshot.schema || current.policy!==snapshot.policy ||
        current.connection!==snapshot.connection || snapshot.mode!==mode) fail('SCHEMA_OR_POLICY_DRIFT');
    argumentsFor(snapshot.tool,snapshot.args);
    const reservation=ledger.reserve(snapshot);
    if(!reservation.permit) return {replay:{status:'replay',reservation}};
    if(epoch!==mutationEpoch || signal?.aborted) {
      ledger.rejectBeforeIntent(reservation.key,reservation.revision,reservation.permit);
      fail(epoch!==mutationEpoch?'POLICY_CHANGE_PENDING':'CANCELLED_BEFORE_DISPATCH');
    }
    const intent=ledger.intent(reservation.key,reservation.revision,reservation.permit);
    // No await between the final ownership/policy check and transport submission.
    try {
      ledger.assertOwnership();
      const final=checked(snapshot.provider,snapshot.tool);
      if(epoch!==mutationEpoch || closing || signal?.aborted ||
          final.schema!==snapshot.schema || final.policy!==snapshot.policy ||
          final.connection!==snapshot.connection) fail('HANDOFF_REJECTED');
    } catch(e) {
      // Intent is durable. Keep the fence without asserting a transport call occurred.
      uncertain(intent.key,'handoff_prevented');
      throw e;
    }
    let response;
    try { response=submit(snapshot,intent); }
    catch { uncertain(intent.key,'transport_error'); return {replay:{status:'unresolved',reservation:intent}}; }
    return {work:observe(intent,response),key:intent.key};
  }
  async function wait(start,signal) {
    if(start.replay) return start.replay;
    let timer, abort;
    const stop=new Promise(resolve=>{
      timer=setTimeout(()=>resolve('timeout'),timeoutMs);
      if(signal) {
        abort=()=>resolve('cancel_requested');
        signal.addEventListener('abort',abort,{once:true});
        if(signal.aborted) abort();
      }
    });
    try {
      const result=await Promise.race([start.work,stop]);
      if(typeof result==='string') {
        const r=await exclusive(()=>uncertain(start.key,result));
        return {status:'unresolved',reason:result,reservation:r};
      }
      return result;
    } finally {clearTimeout(timer);if(abort)signal.removeEventListener('abort',abort);}
  }
  async function execute(input,signal) {
    const snapshot=prepareRequest(input), epoch=mutationEpoch;
    const start=await exclusive(async()=>{
      if(epoch!==mutationEpoch) fail('POLICY_CHANGE_PENDING');
      if(!ledger.get(snapshot.key) && !signal?.aborted) {
        checked(snapshot.provider,snapshot.tool);
        await refresh(snapshot.provider,snapshot.tool);
      }
      if(epoch!==mutationEpoch) fail('POLICY_CHANGE_PENDING');
      return begin(snapshot,signal,epoch);
    });
    return wait(start,signal);
  }
  async function legacy(payload,withReceipt=false) {
    const p=snapshotData(payload);
    if(!p || typeof p!=='object' || Array.isArray(p) || typeof p.id!=='string' ||
        typeof p.name!=='string' || Object.keys(p).some(k=>!['id','name','arguments'].includes(k)))
      fail('INVALID_REQUEST');
    const epoch=mutationEpoch;
    const start=await exclusive(async()=>{
      if(epoch!==mutationEpoch) fail('POLICY_CHANGE_PENDING');
      checked(p.id,p.name);
      await refresh(p.id,p.name);
      if(epoch!==mutationEpoch) fail('POLICY_CHANGE_PENDING');
      const d=checked(p.id,p.name);
      const snapshot=prepareRequest({key:randomUUID(),run:randomUUID(),attempt:randomUUID(),
        provider:p.id,tool:p.name,...d,mode,args:p.arguments??{}});
      return begin(snapshot,undefined,epoch);
    });
    const result=await wait(start);
    if(result.status==='success'||result.status==='provider_error')
      return withReceipt?{ok:result.status==='success',receipt:result.receipt}:{result:structuredClone(result.result)};
    if(withReceipt && result.receipt) return {ok:false,receipt:result.receipt};
    if(withReceipt) return {ok:false,journalFailure:{code:result.reason==='journal_failure'?
      'JOURNAL_COMPLETION_FAILED':'INVOCATION_UNCERTAIN',dispatchMayHaveOccurred:true}};
    fail('INVOCATION_OUTCOME_UNCERTAIN');
  }
  async function reconcile(key,revision,actor) {
    return exclusive(()=>{
      const r=ledger.get(key), metadata=ledger.evidenceMetadata(key);
      if(!r||!metadata) fail('VERIFIED_EVIDENCE_REQUIRED');
      return ledger.reconcile(key,revision,authority.rehydrate(r,metadata),actor);
    });
  }
  async function drain(){await Promise.allSettled([...pending]);}
  return Object.freeze({execute,legacy,reconcile,exclusive,drain,invalidate(){mutationEpoch++;},
    stop(){closing=true;}});
}
function describe(d) {
  if(!d || !d.enabled || !d.connected || !d.approved || !d.generation) fail('INVOCATION_DENIED');
  return Object.freeze({schema:descriptor(d.tool),policy:d.policy,connection:d.generation});
}
function validateWorkflowResult(completion,expected) {
  const value=snapshotData(expected);
  if(value===null || !['string','number','boolean'].includes(typeof value)) fail('INVALID_ASSERTION');
  if(completion.status!=='success')return completion;
  return completion.value===value?completion:Object.freeze({
    status:'invalid_result',providerStatus:'confirmed_success',reservation:completion.reservation});
}
module.exports={createRestrictedGateway,describe,validateWorkflowResult};
