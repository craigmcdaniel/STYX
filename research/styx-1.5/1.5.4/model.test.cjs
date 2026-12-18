'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, Gate, createAuthority } = require('./model.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
const request = (key = 'k1', extra = {}) => ({
  key, args: { a: 19, b: 23 }, run: 'r1', attempt: 'a1', provider: 'python-example',
  tool: 'add', schema: 's1', connection: 'c1', revision: 'p1', ...extra
});
function fixture() {
  const store = new Store(), calls = [], authority = createAuthority();
  let resolve, reject, context, lastEvidence;
  const pending = new Promise((a, b) => { resolve = a; reject = b; });
  const transport = (r, c) => { calls.push(r.key); context = c; return pending; };
  const evidence = () => authority.issue(context);
  const finish = value => {
    lastEvidence = value?.missingReceipt ? undefined :
      authority.issue(context, value?.providerError ? 'provider_error' : 'success');
    resolve(lastEvidence);
  };
  const gate = new Gate(store, transport, {}, undefined, authority, actor => actor === 'operator');
  return { store, calls, resolve: finish, reject, gate, transport, evidence,
    get lastEvidence() { return lastEvidence; } };
}
test('reservation failure prevents submission', async () => {
  const f = fixture(); f.store.fault = 'reserve';
  await assert.rejects(f.gate.start(request()), /STORE_FAILURE/);
  assert.deepEqual(f.calls, []); assert.equal(f.store.read('k1'), undefined);
});
for (const fault of ['unavailable', 'locked', 'corrupt']) {
  test('store ' + fault + ' fails closed', async () => {
    const f = fixture(); f.store.fault = fault;
    await assert.rejects(f.gate.start(request()), /STORE_FAILURE/);
    assert.deepEqual(f.calls, []);
  });
}
test('crash after reservation is fenced on restart', async () => {
  const f = fixture();
  await assert.rejects(f.gate.start(request(), { afterReserve() { throw Error('CRASH'); } }), /CRASH/);
  assert.deepEqual(f.calls, []); assert.equal(f.store.read('k1').state, 'reserved');
  const restarted = new Gate(f.store, f.transport);
  assert.equal(await restarted.start(request()), 'reserved');
  await assert.rejects(restarted.start(request('k2')), /SCOPE_CONFLICT/);
  assert.deepEqual(f.calls, []);
});
test('crash after intent before submission remains fenced', async () => {
  const f = fixture();
  await assert.rejects(f.gate.start(request(), { beforeSubmit() { throw Error('CRASH'); } }), /CRASH/);
  assert.equal(f.store.read('k1').state, 'intent'); assert.deepEqual(f.calls, []);
  const restarted = new Gate(f.store, f.transport);
  await assert.rejects(restarted.start(request('k2')), /SCOPE_CONFLICT/);
});
test('crash after submission and before completion is fenced on restart', async () => {
  const f = fixture(); assert.equal(await f.gate.start(request()), 'submitted');
  const restarted = new Gate(f.store, f.transport);
  assert.equal(await restarted.start(request()), 'intent');
  await assert.rejects(restarted.start(request('k2')), /SCOPE_CONFLICT/);
  assert.deepEqual(f.calls, ['k1']);
});
test('completion write failure preserves reservation after successful response', async () => {
  const f = fixture(); await f.gate.start(request());
  f.store.fault = 'completion'; f.resolve(); await tick();
  assert.equal(f.store.read('k1').fenced, true);
  f.store.fault = null;
  assert.equal(await f.gate.start(request()), 'intent');
  await assert.rejects(f.gate.start(request('k2')), /SCOPE_CONFLICT/);
  assert.deepEqual(f.calls, ['k1']);
});
test('concurrent identical starts submit once and changed fingerprints conflict', async () => {
  const f = fixture();
  const results = await Promise.all([f.gate.start(request()), f.gate.start(request())]);
  assert.deepEqual(results, ['submitted', 'intent']);
  await assert.rejects(f.gate.start(request('k1', { args: { a: 1 } })), /KEY_CONFLICT/);
  assert.deepEqual(f.calls, ['k1']);
});
test('different keys cannot bypass capability fence', async () => {
  const f = fixture();
  const results = await Promise.allSettled([f.gate.start(request()), f.gate.start(request('k2'))]);
  assert.equal(results[1].reason.message, 'SCOPE_CONFLICT'); assert.deepEqual(f.calls, ['k1']);
});
test('timeout and expired lease do not release the fence', async () => {
  const f = fixture(); await f.gate.start(request());
  await f.gate.uncertain('k1', 'timeout');
  await f.gate.uncertain('k1', 'lease_expired');
  await assert.rejects(f.gate.start(request('k2')), /SCOPE_CONFLICT/);
  assert.equal(await f.gate.start(request()), 'unresolved'); assert.deepEqual(f.calls, ['k1']);
});
test('late completion after timeout resolves metadata without redispatch', async () => {
  const f = fixture(); await f.gate.start(request()); await f.gate.uncertain('k1');
  f.resolve(); await tick();
  assert.equal(f.store.read('k1').state, 'success');
  assert.equal(await f.gate.start(request()), 'success'); assert.deepEqual(f.calls, ['k1']);
});
test('abandonment retains fence and late completion never resumes workflow', async () => {
  const f = fixture(); await f.gate.start(request());
  await f.gate.abandon('k1', f.store.read('k1').version, 'operator');
  f.resolve(); await tick();
  const row = f.store.read('k1');
  assert.equal(row.state, 'abandoned'); assert.equal(row.lateEvidence, true);
  assert.equal(row.fenced, true);
  await assert.rejects(f.gate.start(request('k2')), /SCOPE_CONFLICT/);
  assert.deepEqual(f.calls, ['k1']);
});
test('concurrent reconciliation uses revision checks and preserves late evidence', async () => {
  const f = fixture(); await f.gate.start(request());
  const version = f.store.read('k1').version;
  const results = await Promise.allSettled([f.gate.abandon('k1', version, 'operator'), f.gate.reconcile('k1', version, f.evidence(), 'operator')]);
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].reason.message, 'VERSION_CONFLICT');
  f.resolve(); await tick();
  assert.equal(f.store.read('k1').state, 'abandoned');
  await f.gate.reconcile('k1', f.store.read('k1').version, f.lastEvidence, 'operator');
  assert.equal(f.store.read('k1').state, 'reconciled');
  assert.deepEqual(f.calls, ['k1']);
});
for (const patch of [{ approved: false }, { schema: 's2' }, { connection: 'c2' },
  { enabled: false }, { readOnly: false }, { allowlisted: false }, { revision: 'p2' }]) {
  test('dispatch recheck rejects changed ' + Object.keys(patch)[0], async () => {
    const f = fixture();
    // Simulates detection of an external change, which must normally use the gate.
    const result = await f.gate.start(request(), { beforeSubmit() { Object.assign(f.gate.policy, patch); } });
    assert.equal(result, 'rejected'); assert.equal(f.store.read('k1').fenced, false);
    assert.deepEqual(f.calls, []);
  });
}
test('policy changes serialize with handoff', async () => {
  const f = fixture(); let release, reached;
  const wait = new Promise(r => { release = r; });
  const inside = new Promise(r => { reached = r; });
  const start = f.gate.start(request(), { beforeSubmit() { reached(); return wait; } });
  await inside;
  const revoke = f.gate.changePolicy({ approved: false });
  release(); assert.equal(await start, 'submitted'); await revoke;
  await assert.rejects(f.gate.start(request('k2')), /DENIED/);
  assert.deepEqual(f.calls, ['k1']);
});
test('revocation before gate prevents dispatch', async () => {
  const f = fixture(); await f.gate.changePolicy({ approved: false });
  await assert.rejects(f.gate.start(request()), /DENIED/); assert.deepEqual(f.calls, []);
});
test('transport rejection is uncertain and fenced', async () => {
  const f = fixture(); await f.gate.start(request()); f.reject(Error('private')); await tick();
  assert.equal(f.store.read('k1').state, 'unresolved');
  assert.equal(f.store.events.at(-1).reason, 'transport_error');
  assert.equal(f.store.read('k1').fenced, true);
  assert.doesNotMatch(JSON.stringify(f.store.events), /private/);
});
test('synchronous submission failure remains uncertain', async () => {
  const store = new Store(); let calls = 0;
  const gate = new Gate(store, () => { calls++; throw Error('partial write'); });
  assert.equal(await gate.start(request()), 'unresolved');
  assert.equal(store.read('k1').fenced, true); assert.equal(calls, 1);
});
test('intent write failure prevents transport and keeps reservation', async () => {
  const f = fixture(); f.store.fault = 'intent';
  await assert.rejects(f.gate.start(request()), /STORE_FAILURE/);
  assert.equal(f.store.read('k1').state, 'reserved'); assert.deepEqual(f.calls, []);
});
test('metadata contains no raw invocation values or provider errors', async () => {
  const f = fixture(); await f.gate.start(request('k1', { args: { a: 190023, b: 23 } }));
  f.reject(Error('credential')); await tick();
  const audit = JSON.stringify([f.store.read('k1'), f.store.events]);
  assert.doesNotMatch(audit, /190023|credential|secret/);
});

test('lost journal receipt after response remains unresolved', async () => {
  const f = fixture(); await f.gate.start(request()); f.resolve({ missingReceipt: true }); await tick();
  assert.equal(f.store.read('k1').state, 'unresolved');
  assert.equal(f.store.read('k1').fenced, true);
  assert.equal(f.store.events.at(-1).reason, 'invalid_completion');
  await assert.rejects(f.gate.start(request('k2')), /SCOPE_CONFLICT/);
  assert.deepEqual(f.calls, ['k1']);
});
test('provider reported error is distinct from transport uncertainty', async () => {
  const f = fixture(); await f.gate.start(request()); f.resolve({ providerError: true }); await tick();
  assert.equal(f.store.read('k1').state, 'provider_error');
  assert.equal(f.store.read('k1').fenced, false); assert.deepEqual(f.calls, ['k1']);
});
test('cancellation after handoff retains uncertainty until late evidence', async () => {
  const f = fixture(); await f.gate.start(request()); await f.gate.uncertain('k1', 'cancel_requested');
  assert.equal(f.store.read('k1').fenced, true);
  f.resolve(); await tick();
  assert.equal(f.store.read('k1').state, 'success'); assert.deepEqual(f.calls, ['k1']);
});

test('reconciliation requires conclusive evidence', async () => {
  const f = fixture(); await f.gate.start(request()); await f.gate.uncertain('k1');
  await assert.rejects(f.gate.reconcile('k1', f.store.read('k1').version, 'lease_expired', 'operator'), /INVALID_EVIDENCE/);
  assert.equal(f.store.read('k1').fenced, true); assert.deepEqual(f.calls, ['k1']);
});

test('synthetic providers share the gate contract with separate capability approvals', async () => {
  const fixture = require('./cross-provider.json');
  const store = new Store(), calls = [], authority = createAuthority();
  let inventoryValue;
  const transport = (r, context) => {
    calls.push({ provider: r.provider, tool: r.tool, args: r.args });
    if (r.provider === 'synthetic-inventory') {
      inventoryValue = structuredClone(fixture.inventoryResult);
      return authority.issue(context, 'success', inventoryValue);
    }
    return authority.issue(context, 'success', 9);
  };
  const gate = new Gate(store, transport, {}, fixture.profiles, authority);
  const inventory = request('i', { provider: 'synthetic-inventory', tool: 'count', args: {} });
  const pricing = request('p', { provider: 'synthetic-pricing', tool: 'quote', args: {} });
  await gate.start(inventory); await tick();
  // The synthetic adapter supplies the validated transient result to the coordinator.
  pricing.args = { quantity: inventoryValue.count };
  await gate.start(pricing); await tick();
  await assert.rejects(gate.start(request('bad', { provider: 'synthetic-pricing', tool: 'count' })), /DENIED/);
  assert.deepEqual(calls.map(c => [c.provider, c.tool]), [
    ['synthetic-inventory', 'count'], ['synthetic-pricing', 'quote']
  ]);
  assert.deepEqual(structuredClone(calls[1].args), fixture.expectedQuoteArguments);
  assert.equal(store.read('i').state, 'success'); assert.equal(store.read('p').state, 'success');
  assert.doesNotMatch(JSON.stringify([store.events, [...store.rows.values()]]), /quantity/);
});
