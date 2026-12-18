'use strict';
// Test-only attestation. It can never verify as registry_completion.
const {createHmac,timingSafeEqual}=require('node:crypto');
const {canonicalJSON}=require('../../bridge/reservations/ledger.cjs');
function createSyntheticAuthority(key) {
  const secret=Buffer.from(key);
  const mac=b=>createHmac('sha256',secret).update(canonicalJSON(b)).digest('hex');
  function rehydrate(r,m) {
    const body={kind:'synthetic_completion',evidenceId:m.evidenceId,receiptId:m.receiptId,
      reservationId:r.reservationId,requestId:r.requestId,attempt:r.attempt,
      provider:r.provider,tool:r.tool,connection:r.connection,outcome:m.outcome};
    return {...body,proof:mac(body)};
  }
  function verify(e) {
    const {proof,...body}=e;
    return body.kind==='synthetic_completion'&&typeof proof==='string'&&/^[a-f0-9]{64}$/.test(proof)&&
      timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(mac(body),'hex'));
  }
  function issue(r,receipt,outcome) {
    if(receipt.source!=='registry'||receipt.provider!==r.provider||receipt.tool!==r.tool||
      receipt.decision!=='allowed'||receipt.outcome!==(outcome==='success'?'success':'tool-error'))
      throw Error('INVALID_TEST_RECEIPT');
    return rehydrate(r,{evidenceId:receipt.journalId,receiptId:receipt.journalId,outcome});
  }
  return {kind:'synthetic_completion',verify,issue,rehydrate,close(){secret.fill(0);}};
}
module.exports={createSyntheticAuthority};
