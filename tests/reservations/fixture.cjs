'use strict';
// Synthetic test authority. Never use this as a production attestation.
const { createHmac, randomUUID } = require('node:crypto');
const key = Buffer.alloc(32, 7);
function request(overrides = {}) {
  return { key:'key1', run:'run1', attempt:'attempt1', provider:'python-example', tool:'add',
    schema:'schema1', policy:'policy1', connection:'session1', mode:'synthetic', args:{a:19,b:23}, ...overrides };
}
function proof(body) {
  return createHmac('sha256', Buffer.alloc(32, 9))
    .update(JSON.stringify(Object.fromEntries(Object.entries(body).sort(([a],[b]) => a.localeCompare(b))))).digest('hex');
}
function evidence(r, overrides = {}) {
  const body = { kind:'synthetic_completion', evidenceId:randomUUID(), receiptId:randomUUID(),
    reservationId:r.reservationId, requestId:r.requestId, attempt:r.attempt, provider:r.provider,
    tool:r.tool, connection:r.connection, outcome:'success', ...overrides };
  return { ...body, proof:proof(body) };
}
function verify(e) { const { proof:p, ...body } = e; return p === proof(body); }
function options(extra = {}) {
  return { key, keyId:'test-key', verifyCompletion:verify,
    authorizeOperator: actor => actor === 'operator', ...extra };
}
module.exports = { request, evidence, options };
