'use strict';
const {createHmac, timingSafeEqual, randomUUID}=require('node:crypto');
const {snapshotData,canonicalJSON}=require('../reservations/ledger.cjs');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// STYX attests an observed registry receipt. MCP itself does not sign completions.
function createRegistryAuthority(key) {
  if (!Buffer.isBuffer(key)||key.length<32) throw Error('INVALID_ATTESTATION_KEY');
  const secret=Buffer.from(key);
  const mac=body=>createHmac('sha256',secret).update(canonicalJSON(body)).digest('hex');
  function verify(e) {
    try {
      const copy=snapshotData(e), {proof,...body}=copy;
      return body.kind==='registry_completion' && typeof proof==='string' && /^[a-f0-9]{64}$/.test(proof) &&
        timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(mac(body),'hex'));
    } catch { return false; }
  }
  function issue(reservation, receipt, outcome) {
    const r=snapshotData(receipt);
    if (r.source!=='registry' || !uuid.test(r.journalId) || r.provider!==reservation.provider ||
        r.tool!==reservation.tool || r.decision!=='allowed' ||
        r.outcome!==(outcome==='success'?'success':'tool-error') ||
        !['success','provider_error'].includes(outcome)) throw Error('INVALID_JOURNAL_RECEIPT');
    return attest(reservation,{evidenceId:r.journalId,receiptId:r.journalId,outcome});
  }
  function attest(reservation,metadata) {
    const {evidenceId,receiptId,outcome}=metadata;
    if(!uuid.test(evidenceId)||!uuid.test(receiptId)||!['success','provider_error'].includes(outcome)) throw Error('INVALID_EVIDENCE');
    const body={kind:'registry_completion',evidenceId,receiptId,
      reservationId:reservation.reservationId,requestId:reservation.requestId,attempt:reservation.attempt,
      provider:reservation.provider,tool:reservation.tool,connection:reservation.connection,outcome};
    return Object.freeze({...body,proof:mac(body)});
  }
  return Object.freeze({kind:'registry_completion',verify,issue,rehydrate:attest,close(){secret.fill(0);}});
}
module.exports={createRegistryAuthority};
