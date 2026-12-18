'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SequentialCoordinator } = require('../bridge/orchestration/coordinator.cjs');
const { MemoryRunStore } = require('../bridge/orchestration/memory-store.cjs');
const { workflow, plan, gateway, ids, deferred, ManualClock } = require('./fixtures/synthetic-orchestration.cjs');

function setup(hooks = {}, options = {}) {
  const g = gateway(hooks);
  const clock = new ManualClock();
  const engine = new SequentialCoordinator({ gateway: g, clock, idFactory: ids(), timeoutMs: 100, ...options });
  return { engine, g, clock };
}
const start = (engine, p = plan(), key = 'request-1') => engine.start(p, { idempotencyKey: key });
const codes = s => s.results.map(r => r.code);
const statuses = s => s.attempts.map(a => a.status);
const invokes = g => g.calls.filter(c => c[0] === 'invoke');
const auths = g => g.calls.filter(c => c[0] === 'authorize');
function outcome(s, status, attempts, results) {
  assert.equal(s.run.status, status);
  assert.deepEqual(statuses(s), attempts);
  assert.deepEqual(codes(s), results);
  assert.equal(s.events.filter(e => e.type === 'run_finished').length, 1);
  assert.equal(s.events.at(-1).type, 'run_finished');
  assert.deepEqual(s.events.map(e => e.sequence), s.events.map((_, i) => i + 1));
}
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('Expected deterministic checkpoint was not reached');
}
async function completed(hooks = {}, definition = workflow()) {
  const env = setup(hooks);
  const initial = start(env.engine, plan(definition));
  return { ...env, initial, result: await env.engine.wait(initial.run.runId) };
}
const allowed = () => ({ decision: 'allowed', reason: 'approved', policyVersion: 'synthetic-v1' });
const denied = reason => ({ decision: 'denied', reason, policyVersion: 'synthetic-v1' });

test('successful status then sum is authorized and dispatched in order', async () => {
  const { g, result } = await completed();
  assert.deepEqual(g.calls, [
    ['authorize', 'status'], ['invoke', 'status', {}],
    ['authorize', 'sum'], ['invoke', 'sum', { a: 19, b: 23 }]
  ]);
  outcome(result, 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  assert.equal(result.authorizations.length, 2);
  assert.ok(result.attempts.every(a => a.runId === result.run.runId && a.receiptId));
  assert.notEqual(result.attempts[0].receiptId, result.attempts[1].receiptId);
  assert.ok(result.results.every(r => !Object.hasOwn(r, 'value')));
});

test('modified and malformed plans and live mode are rejected without calls', () => {
  const { engine, g } = setup();
  const modified = structuredClone(plan()); modified.steps[1].bindings[0].value++;
  assert.throws(() => start(engine, modified), e => e.code === 'PLAN_CONTENT_MISMATCH');
  assert.throws(() => start(engine, {}));
  assert.throws(() => start(engine, plan(workflow(), 'live')), e => e.code === 'UNSUPPORTED_MODE');
  assert.throws(() => engine.start(plan(), {}), e => e.code === 'INVALID_IDEMPOTENCY_KEY');
  assert.deepEqual(g.calls, []);
});

test('gateway must explicitly be synthetic', () => {
  assert.throws(() => new SequentialCoordinator({ gateway: { ...gateway(), mode: 'live' } }), e => e.code === 'INVALID_GATEWAY');
});

for (const [deniedStep, expected, expectedCalls] of [
  ['status', ['denied', 'skipped'], [['authorize', 'status']]],
  ['sum', ['succeeded', 'denied'], [['authorize', 'status'], ['invoke', 'status', {}], ['authorize', 'sum']]]
]) {
  test('denial at ' + deniedStep + ' prevents dispatch', async () => {
    const { g, result } = await completed({ authorize: r => r.stepId === deniedStep ? denied('unapproved') : allowed() });
    outcome(result, 'denied', expected, deniedStep === 'status' ? ['authorization_denied', 'upstream_failed'] : ['ok', 'authorization_denied']);
    assert.deepEqual(g.calls, expectedCalls);
    assert.ok(result.attempts.filter(a => a.status !== 'succeeded').every(a => !a.receiptId));
  });
}

test('disconnected provider denied before invocation', async () => {
  const { g, result } = await completed({ authorize: () => denied('disconnected') });
  outcome(result, 'denied', ['denied', 'skipped'], ['authorization_denied', 'upstream_failed']);
  assert.equal(result.authorizations[0].reason, 'disconnected');
  assert.equal(invokes(g).length, 0);
});

test('missing descriptor after authorization fails before dispatch', async () => {
  const { g, result } = await completed({ describe: () => null });
  outcome(result, 'failed', ['failed', 'skipped'], ['disconnected', 'upstream_failed']);
  assert.equal(invokes(g).length, 0);
  assert.ok(!result.attempts[0].receiptId);
});

test('changed schema fails before dispatch', async () => {
  const { g, result } = await completed({ describe: () => ({ type: 'object', properties: { x: { type: 'string' } } }) });
  outcome(result, 'failed', ['failed', 'skipped'], ['invalid_input', 'upstream_failed']);
  assert.equal(invokes(g).length, 0);
});

for (const [name, invoke, expected, expectedCodes, count] of [
  ['unexpected status', () => 'Offline', ['failed', 'skipped'], ['invalid_result', 'upstream_failed'], 1],
  ['wrong sum', r => r.stepId === 'status' ? 'Online' : 41, ['succeeded', 'failed'], ['ok', 'invalid_result'], 2],
  ['gateway exception', () => { throw Error('private error'); }, ['failed', 'skipped'], ['transport_error', 'upstream_failed'], 1],
  ['async gateway rejection', () => Promise.reject(Error('private error')), ['failed', 'skipped'], ['transport_error', 'upstream_failed'], 1],
  ['wrong scalar type', () => ({ value: 'Online' }), ['failed', 'skipped'], ['invalid_result', 'upstream_failed'], 1]
]) {
  test(name + ' stops later dispatch', async () => {
    const { g, result } = await completed({ invoke });
    outcome(result, 'failed', expected, expectedCodes);
    assert.equal(invokes(g).length, count);
    assert.ok(!JSON.stringify(result).includes('private error'));
  });
}

test('malformed authorization fails closed', async () => {
  const { g, result } = await completed({ authorize: () => ({ decision: 'allowed', reason: 'unapproved', policyVersion: 'bad' }) });
  outcome(result, 'denied', ['denied', 'skipped'], ['authorization_denied', 'upstream_failed']);
  assert.equal(result.authorizations[0].reason, 'policy_error');
  assert.equal(invokes(g).length, 0);
});

test('false condition skips without authorization or invocation', async () => {
  const w = workflow(); w.steps[1].condition.equals = 'Offline';
  const { g, result } = await completed({}, w);
  outcome(result, 'succeeded', ['succeeded', 'skipped'], ['ok', 'condition_false']);
  assert.equal(auths(g).length, 1);
  assert.equal(invokes(g).length, 1);
});

test('cancel queued prevents all dispatch', async () => {
  const { engine, g } = setup();
  const id = start(engine).run.runId;
  engine.cancel(id);
  const s = await engine.wait(id);
  outcome(s, 'cancelled', ['skipped', 'skipped'], ['cancel_requested', 'cancel_requested']);
  assert.deepEqual(g.calls, []);
});

test('cancel at step boundary skips next step', async () => {
  const { engine, g } = setup();
  const id = start(engine).run.runId;
  for (let i = 0; i < 200 && engine.get(id).attempts[0]?.status !== 'succeeded'; i++) await Promise.resolve();
  assert.equal(engine.get(id).attempts[0]?.status, 'succeeded');
  engine.cancel(id);
  const s = await engine.wait(id);
  outcome(s, 'cancelled', ['succeeded', 'skipped'], ['ok', 'cancel_requested']);
  assert.equal(invokes(g).length, 1);
  assert.equal(auths(g).length, 1);
});

test('cancel during authorization prevents dispatch', async () => {
  const pending = deferred();
  const { engine, g } = setup({ authorize: () => pending.promise });
  const id = start(engine).run.runId;
  await until(() => auths(g).length === 1);
  engine.cancel(id); pending.resolve(allowed());
  const s = await engine.wait(id);
  outcome(s, 'cancelled', ['cancelled', 'skipped'], ['cancel_requested', 'cancel_requested']);
  assert.equal(invokes(g).length, 0);
});

test('cancel during invocation records actual result and prevents next dispatch', async () => {
  const pending = deferred();
  const { engine, g } = setup({ invoke: () => pending.promise });
  const id = start(engine).run.runId;
  await until(() => invokes(g).length === 1);
  engine.cancel(id);
  assert.equal(engine.get(id).run.status, 'running');
  pending.resolve('Online');
  const s = await engine.wait(id);
  outcome(s, 'cancelled', ['succeeded', 'skipped'], ['ok', 'cancel_requested']);
  assert.ok(s.attempts[0].receiptId);
  assert.equal(invokes(g).length, 1);
});

test('cancel after completion leaves terminal state unchanged', async () => {
  const { engine, g } = setup();
  const id = start(engine).run.runId;
  const s = await engine.wait(id);
  assert.deepEqual(engine.cancel(id), s);
  assert.deepEqual(engine.cancel(id), s);
  assert.equal(invokes(g).length, 2);
  outcome(s, 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
});

test('timeout is indeterminate and never retried, including late completion', async () => {
  const pending = deferred();
  const { engine, g, clock } = setup({ invoke: () => pending.promise });
  const id = start(engine).run.runId;
  await until(() => invokes(g).length === 1);
  clock.advance(100);
  const s = await engine.wait(id);
  outcome(s, 'failed', ['failed', 'skipped'], ['indeterminate', 'upstream_failed']);
  pending.resolve('Online'); await Promise.resolve();
  assert.deepEqual(engine.get(id), s);
  assert.equal(invokes(g).length, 1);
});

test('cancel plus timeout records ambiguous invocation and cancelled run', async () => {
  const pending = deferred();
  const { engine, g, clock } = setup({ invoke: () => pending.promise });
  const id = start(engine).run.runId;
  await until(() => invokes(g).length === 1);
  engine.cancel(id); clock.advance(100);
  const s = await engine.wait(id);
  outcome(s, 'cancelled', ['failed', 'skipped'], ['indeterminate', 'cancel_requested']);
  assert.equal(invokes(g).length, 1);
  pending.resolve('Online');
});

test('authorization timeout fails closed without invocation', async () => {
  const pending = deferred();
  const { engine, g, clock } = setup({ authorize: () => pending.promise });
  const id = start(engine).run.runId;
  await until(() => auths(g).length === 1); clock.advance(100);
  const s = await engine.wait(id);
  outcome(s, 'denied', ['denied', 'skipped'], ['authorization_denied', 'upstream_failed']);
  assert.equal(s.authorizations[0].reason, 'policy_error');
  assert.equal(invokes(g).length, 0);
  pending.resolve(allowed());
});

test('identical concurrent starts share a run and dispatch once', async () => {
  const pending = deferred();
  const { engine, g } = setup({ invoke: r => r.stepId === 'status' ? pending.promise : 42 });
  const a = start(engine); const b = start(engine);
  assert.equal(a.run.runId, b.run.runId);
  await until(() => invokes(g).length === 1);
  assert.equal(start(engine).run.runId, a.run.runId);
  pending.resolve('Online');
  const [x, y] = await Promise.all([engine.wait(a.run.runId), engine.wait(b.run.runId)]);
  assert.deepEqual(x, y);
  outcome(x, 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  assert.equal(invokes(g).length, 2);
  assert.equal(start(engine).run.runId, a.run.runId);
  assert.equal(invokes(g).length, 2);
});

test('conflicting keys and distinct concurrent starts are rejected', async () => {
  const pending = deferred();
  const { engine, g } = setup({ invoke: r => r.stepId === 'status' ? pending.promise : 42 });
  const w = workflow(); w.revision = 2; const other = plan(w);
  const a = start(engine);
  assert.throws(() => start(engine, other), e => e.code === 'IDEMPOTENCY_CONFLICT');
  assert.throws(() => start(engine, other, 'other'), e => e.code === 'COORDINATOR_BUSY');
  assert.throws(() => start(engine, plan(), 'different-key'), e => e.code === 'COORDINATOR_BUSY');
  pending.resolve('Online');
  const s = await engine.wait(a.run.runId);
  outcome(s, 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  assert.equal(invokes(g).length, 2);
  assert.throws(() => start(engine, other), e => e.code === 'IDEMPOTENCY_CONFLICT');
});

test('retention evicts completed runs and keys together', async () => {
  const { engine, g } = setup({}, { completedLimit: 2 });
  const ids = [];
  for (const key of ['a', 'b', 'c']) {
    const id = start(engine, plan(), key).run.runId;
    ids.push(id);
    outcome(await engine.wait(id), 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  }
  assert.equal(engine.get(ids[0]), null);
  await assert.rejects(engine.wait(ids[0]), e => e.code === 'RUN_NOT_FOUND');
  assert.ok(engine.get(ids[1])); assert.ok(engine.get(ids[2]));
  const fresh = start(engine, plan(), 'a').run.runId;
  assert.notEqual(fresh, ids[0]);
  outcome(await engine.wait(fresh), 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  assert.equal(invokes(g).length, 8);
});

test('returned snapshots and original plans cannot mutate execution state', async () => {
  const pending = deferred();
  const { engine, g } = setup({ invoke: r => r.stepId === 'status' ? pending.promise : r.args.a + r.args.b });
  const original = structuredClone(plan());
  const initial = start(engine, original);
  const id = initial.run.runId;
  initial.run.status = 'failed'; initial.events.push({});
  original.steps[1].bindings[0].value = 100;
  pending.resolve('Online');
  const s = await engine.wait(id);
  outcome(s, 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  assert.deepEqual(invokes(g)[1][2], { a: 19, b: 23 });
  s.attempts[0].status = 'failed'; s.events.length = 0;
  assert.equal(engine.get(id).attempts[0].status, 'succeeded');
  assert.ok(engine.get(id).events.length > 0);
});

test('store refuses duplicate finalization', () => {
  const store = new MemoryRunStore({ completedLimit: 1 });
  const snapshot = { run: { runId: 'x', status: 'queued' } };
  store.create('key', 'plan', snapshot);
  snapshot.run.status = 'succeeded';
  store.finish(snapshot);
  assert.throws(() => store.finish(snapshot));
  assert.throws(() => store.update(snapshot));
});

test('a condition referencing a skipped step fails before authorization', async () => {
  const w = workflow();
  w.steps[1].condition.equals = 'Offline';
  w.steps.push({
    ...structuredClone(w.steps[1]), id: 'later',
    condition: { kind: 'condition', schemaVersion: 1, stepId: 'sum', pointer: '', equals: 42 }
  });
  const { g, result } = await completed({}, w);
  outcome(result, 'failed', ['succeeded', 'skipped', 'failed'], ['ok', 'condition_false', 'invalid_input']);
  assert.equal(auths(g).length, 1);
  assert.equal(invokes(g).length, 1);
  assert.ok(!result.attempts[2].receiptId);
});

test('a retained definition revision cannot be replaced with different content', async () => {
  const { engine, g } = setup({}, { completedLimit: 1 });
  const first = start(engine).run.runId;
  await engine.wait(first);
  const changed = workflow(); changed.name = 'Changed';
  assert.throws(() => start(engine, plan(changed), 'changed'), e => e.code === 'REVISION_CONFLICT');
  assert.equal(invokes(g).length, 2);
  const next = workflow(); next.revision = 2;
  await engine.wait(start(engine, plan(next), 'revision-2').run.runId);
  assert.equal(engine.get(first), null);
  // Revision metadata is session-local and expires with the last retained run.
  const fresh = start(engine, plan(changed), 'changed').run.runId;
  outcome(await engine.wait(fresh), 'succeeded', ['succeeded', 'succeeded'], ['ok', 'ok']);
  assert.equal(invokes(g).length, 6);
});
