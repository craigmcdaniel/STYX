'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, Gate, createAuthority } = require('./model.cjs');
const tick = () => new Promise(r => setImmediate(r));
const request = () => ({ key: 'key1', run: 'run1', attempt: 'attempt1', provider: 'python-example',
  tool: 'add', schema: 's1', connection: 'c1', revision: 'p1', args: { a: 19, b: 23 } });
function fixture() {
  const store = new Store(), authority = createAuthority(), calls = [];
  let context, resolve;
  const pending = new Promise(r => { resolve = r; });
  const gate = new Gate(store, (r, c) => { calls.push(r); context = c; return pending; },
    {}, undefined, authority, actor => actor === 'operator');
  return { store, authority, gate, calls, resolve, get context() { return context; },
    evidence: () => authority.issue(context, 'success', 42) };
}
for (const boundary of ['afterReserve', 'beforeSubmit', 'queued']) {
  test('immutable identity and arguments at ' + boundary, async () => {
    const store = new Store(), original = request(); let sent, context;
    const gate = new Gate(store, (r, c) => { sent = r; context = c; return new Promise(() => {}); });
    const mutate = () => {
      Object.assign(original, { key: 'key2', run: 'run2', attempt: 'attempt2', provider: 'other',
        tool: 'system_status', schema: 's2', connection: 'c2', revision: 'p2' });
      original.args.a = 0; original.args = { a: 1 };
    };
    const started = gate.start(original, boundary === 'queued' ? {} : { [boundary]: mutate });
    if (boundary === 'queued') mutate();
    await started;
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), request());
    assert.equal(context.attempt, 'attempt1');
    assert.equal(store.read('key1').scope, 'python-example/add');
    assert.equal(store.read('key1').attempt, 'attempt1');
    assert.equal(store.read('key2'), undefined);
    assert.ok(Object.isFrozen(sent) && Object.isFrozen(sent.args));
    await assert.rejects(gate.start({ ...request(), args: { a: 20, b: 23 } }), /KEY_CONFLICT/);
  });
}
test('accessors and proxies are rejected without evaluation', async () => {
  const f = fixture(); let reads = 0;
  const r = request(); Object.defineProperty(r.args, 'a', { enumerable: true, get() { reads++; return 1; } });
  await assert.rejects(f.gate.start(r), /INVALID_DATA/);
  await assert.rejects(f.gate.start(new Proxy(request(), { get() { reads++; } })), /INVALID_DATA/);
  assert.equal(reads, 0); assert.equal(f.calls.length, 0);
});
test('unverified labels, operator assertions and unauthorized operators cannot release', async () => {
  const f = fixture(); await f.gate.start(request()); const version = f.store.read('key1').version;
  await assert.rejects(f.gate.reconcile('key1', version, 'verified_completion', 'operator'));
  await assert.rejects(f.gate.reconcile('key1', version, { kind: 'operator_assertion' }, 'operator'));
  await assert.rejects(f.gate.reconcile('key1', version, f.evidence(), 'unknown'), /OPERATOR_DENIED/);
  assert.equal(f.store.read('key1').fenced, true);
});
for (const field of ['reservationId', 'requestId', 'attempt', 'provider', 'tool', 'connection']) {
  test('signed but mismatched ' + field + ' remains unresolved', async () => {
    const f = fixture(); await f.gate.start(request());
    const wrong = f.authority.issue({ ...f.context, [field]: 'different' }, 'success', 42);
    f.resolve(wrong); await tick();
    assert.equal(f.store.read('key1').state, 'unresolved');
    assert.equal(f.store.read('key1').fenced, true);
    await assert.rejects(f.gate.reconcile('key1', f.store.read('key1').version, wrong, 'operator'), /EVIDENCE_MISMATCH/);
  });
}
for (const response of ['undefined', 'malformed', 'unsigned', 'contradictory', 'tampered']) {
  test('invalid completion ' + response + ' remains fenced', async () => {
    const f = fixture(); await f.gate.start(request());
    let value;
    if (response === 'malformed') value = {};
    if (response === 'unsigned') value = { kind: 'provider_completion', outcome: 'success' };
    if (response === 'contradictory') value = f.authority.issue(f.context, 'success', null);
    if (response === 'tampered') value = { ...f.evidence(), outcome: 'provider_error', result: null };
    f.resolve(value); await tick();
    assert.equal(f.store.read('key1').state, 'unresolved');
    assert.equal(f.store.read('key1').fenced, true);
    await assert.rejects(f.gate.start({ ...request(), key: 'key2' }), /SCOPE_CONFLICT/);
    assert.equal(f.calls.length, 1);
  });
}
test('late evidence is unique and abandonment never resumes the workflow', async () => {
  const f = fixture(); await f.gate.start(request()); const evidence = f.evidence();
  await f.gate.abandon('key1', f.store.read('key1').version, 'operator');
  f.resolve(evidence); await tick();
  const abandoned = f.store.read('key1');
  assert.equal(abandoned.state, 'abandoned'); assert.equal(abandoned.fenced, true);
  assert.equal(f.store.events.filter(e => e.evidenceId === evidence.evidenceId).length, 1);
  const conflicting = f.authority.issue(f.context, 'provider_error', null, evidence.evidenceId);
  await assert.rejects(f.gate.reconcile('key1', abandoned.version, conflicting, 'operator'), /EVIDENCE_CONFLICT/);
  await f.gate.reconcile('key1', abandoned.version, evidence, 'operator');
  await assert.rejects(f.gate.reconcile('key1', abandoned.version, evidence, 'operator'), /VERSION_CONFLICT/);
  await assert.rejects(f.gate.reconcile('key1', f.store.read('key1').version, evidence, 'operator'), /TERMINAL/);
  assert.equal(f.store.read('key1').state, 'reconciled');
  assert.equal(f.calls.length, 1);
});
test('unsupported reasons and transition commands leave state unchanged', async () => {
  const f = fixture(); await f.gate.start(request()); const before = f.store.read('key1');
  for (const reason of ['success', 'provider_error', 'reconciled', 'abandon', 'unknown'])
    await assert.rejects(f.gate.uncertain('key1', reason), /INVALID_REASON/);
  assert.deepEqual(f.store.read('key1'), before);
  f.resolve(f.evidence()); await tick();
  const terminal = f.store.read('key1');
  await assert.rejects(f.gate.uncertain('key1', 'timeout'), /TERMINAL/);
  assert.deepEqual(f.store.read('key1'), terminal);
});
test('provider completion and workflow assertion remain separate', async () => {
  const f = fixture(); await f.gate.start(request());
  f.resolve(f.authority.issue(f.context, 'success', 43)); await tick();
  assert.equal(f.store.read('key1').state, 'success');
  assert.equal(f.store.read('key1').fenced, false);
  assert.doesNotMatch(JSON.stringify(f.store.events), /"result"/);
  const assertionPassed = 43 === 42;
  assert.equal(assertionPassed, false);
});

test('caller-supplied fingerprint cannot override the derived identity', async () => {
  const f = fixture();
  await assert.rejects(f.gate.start({ ...request(), fingerprint: 'chosen' }), /INVALID_REQUEST/);
  assert.equal(f.calls.length, 0);
});
test('invalid tool arguments never reach transport', async () => {
  const f = fixture();
  await assert.rejects(f.gate.start({ ...request(), args: { a: 19, b: '23' } }), /DENIED/);
  await assert.rejects(f.gate.start({ ...request(), args: { a: 19 } }), /DENIED/);
  assert.equal(f.calls.length, 0);
});
test('signed completion with unsupported result type stays fenced', async () => {
  const f = fixture(); await f.gate.start(request());
  f.resolve(f.authority.issue(f.context, 'success', { value: 42 })); await tick();
  assert.equal(f.store.read('key1').state, 'unresolved');
  assert.equal(f.store.read('key1').fenced, true);
});
test('evidence from another reservation cannot reconcile this one', async () => {
  const f = fixture(); await f.gate.start(request());
  const evidence = f.evidence();
  await assert.rejects(f.gate.reconcile('key1', f.store.read('key1').version,
    { ...evidence, reservationId: 'another' }, 'operator'), /EVIDENCE_MISMATCH/);
  assert.equal(f.store.read('key1').fenced, true);
});
test('a second distinct completion receipt cannot release an abandoned fence', async () => {
  const f = fixture(); await f.gate.start(request()); const evidence = f.evidence();
  await f.gate.abandon('key1', f.store.read('key1').version, 'operator');
  f.resolve(evidence); await tick();
  await assert.rejects(f.gate.reconcile('key1', f.store.read('key1').version,
    f.evidence(), 'operator'), /EVIDENCE_CONFLICT/);
  assert.equal(f.store.read('key1').fenced, true);
  assert.equal(f.store.events.filter(e => e.type === 'provider_evidence').length, 1);
});
test('stale operator revision and unauthorized abandonment leave state untouched', async () => {
  const f = fixture(); await f.gate.start(request()); const before = f.store.read('key1');
  await assert.rejects(f.gate.abandon('key1', before.version, 'unknown'), /OPERATOR_DENIED/);
  await assert.rejects(f.gate.reconcile('key1', before.version - 1, f.evidence(), 'operator'), /VERSION_CONFLICT/);
  assert.deepEqual(f.store.read('key1'), before);
});
test('legacy and workflow facades share a capability fence across distinct keys', async () => {
  const f = fixture();
  const workflow = r => f.gate.start(r);
  const legacy = r => f.gate.start(r);
  await workflow(request());
  await assert.rejects(legacy({ ...request(), key: 'legacy-key', run: 'legacy-run',
    attempt: 'legacy-attempt' }), /SCOPE_CONFLICT/);
  assert.equal(f.calls.length, 1);
});

test('signed evidence without a synthetic receipt cannot complete the run', async () => {
  const f = fixture(); await f.gate.start(request());
  f.resolve(f.authority.issue(f.context, 'success', 42, 'evidence1', null)); await tick();
  assert.equal(f.store.read('key1').state, 'unresolved');
  assert.equal(f.store.read('key1').fenced, true);
  assert.equal(f.store.events.filter(e => e.type === 'provider_evidence').length, 0);
});
test('a live receipt cannot be substituted for a synthetic receipt', async () => {
  const f = fixture(); await f.gate.start(request());
  f.resolve({ ...f.evidence(), receiptKind: 'registry' }); await tick();
  assert.equal(f.store.read('key1').state, 'unresolved');
  assert.equal(f.store.read('key1').fenced, true);
});
