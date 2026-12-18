'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SequentialCoordinator } = require('../bridge/orchestration/coordinator.cjs');
const { plan, gateway, ids, uuid, ManualClock } = require('./fixtures/synthetic-orchestration.cjs');

test('invalid second identifier is rejected before dispatch or retention', async () => {
  const g = gateway(); let n = 0;
  const engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: () => ++n === 2 ? 'invalid' : uuid(n) });
  assert.throws(() => engine.start(plan(), { idempotencyKey: 'bad-id' }), e => e.code === 'INVALID_GENERATED_ID');
  assert.deepEqual(g.calls, []);
  assert.equal(engine.get(uuid(1)), null);
});

test('authorization accessor cannot cancel or create an event after cancellation', async () => {
  let engine, runId, reads = 0;
  const g = gateway({ authorize: () => ({
    get decision() { reads++; engine.cancel(runId); return 'allowed'; },
    reason: 'approved', policyVersion: 'synthetic-v1'
  }) });
  engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: ids() });
  runId = engine.start(plan(), { idempotencyKey: 'accessor' }).run.runId;
  const result = await engine.wait(runId);
  assert.equal(reads, 0);
  assert.equal(result.run.status, 'denied');
  assert.equal(result.authorizations[0].reason, 'policy_error');
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 0);
  assert.deepEqual(engine.get(runId), result);
  assert.deepEqual(engine.start(plan(), { idempotencyKey: 'accessor' }), result);
});

test('duplicate IDs are rejected within a reservation and across retained runs', async () => {
  const g = gateway(); let duplicate = true, n = 0;
  const engine = new SequentialCoordinator({
    gateway: g, clock: new ManualClock(),
    idFactory: () => duplicate ? uuid(1) : uuid(++n)
  });
  assert.throws(() => engine.start(plan(), { idempotencyKey: 'duplicate' }), e => e.code === 'DUPLICATE_GENERATED_ID');
  assert.equal(engine.get(uuid(1)), null);
  assert.deepEqual(g.calls, []);
  duplicate = false;
  const id = engine.start(plan(), { idempotencyKey: 'first' }).run.runId;
  assert.equal((await engine.wait(id)).run.status, 'succeeded');
  n = 0;
  assert.throws(() => engine.start(plan(), { idempotencyKey: 'second' }), e => e.code === 'DUPLICATE_GENERATED_ID');
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 2);
});

test('invalid factory exceptions leave no run or key behind', async () => {
  let broken = true; const next = ids(); const g = gateway();
  const engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: () => {
    if (broken) throw Error('factory failure');
    return next();
  } });
  assert.throws(() => engine.start(plan(), { idempotencyKey: 'reuse' }), e => e.code === 'INVALID_GENERATED_ID');
  broken = false;
  const id = engine.start(plan(), { idempotencyKey: 'reuse' }).run.runId;
  assert.equal((await engine.wait(id)).run.status, 'succeeded');
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 2);
});

test('authorization proxies and then accessors are never evaluated', async () => {
  let traps = 0;
  const proxy = new Proxy({}, {
    get() { traps++; throw Error('get'); },
    ownKeys() { traps++; throw Error('keys'); },
    getPrototypeOf() { traps++; throw Error('prototype'); }
  });
  const thenable = { decision: 'allowed', reason: 'approved', policyVersion: 'v1',
    get then() { traps++; throw Error('then'); } };
  for (const response of [proxy, thenable, { decision: 'allowed', reason: 'approved', policyVersion: 'v1', extra: true }]) {
    const g = gateway({ authorize: () => response });
    const engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: ids() });
    const id = engine.start(plan(), { idempotencyKey: 'unsafe' }).run.runId;
    const result = await engine.wait(id);
    assert.equal(result.run.status, 'denied');
    assert.equal(result.authorizations[0].reason, 'policy_error');
    assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 0);
    assert.deepEqual(engine.get(id), result);
  }
  assert.equal(traps, 0);
});

test('reentrant cancellation from authorization precedes all further events', async () => {
  let engine, id;
  const g = gateway({ authorize: () => {
    engine.cancel(id);
    return { decision: 'allowed', reason: 'approved', policyVersion: 'v1' };
  } });
  engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: ids() });
  id = engine.start(plan(), { idempotencyKey: 'cancel' }).run.runId;
  const result = await engine.wait(id);
  assert.equal(result.run.status, 'cancelled');
  assert.deepEqual(result.attempts.map(a => a.status), ['cancelled', 'skipped']);
  assert.equal(result.authorizations.length, 0);
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 0);
  const at = result.events.findIndex(e => e.type === 'cancel_requested');
  assert.ok(at >= 0);
  assert.ok(!result.events.slice(at + 1).some(e => e.type === 'authorization' || e.type === 'step_started'));
  assert.deepEqual(engine.get(id), result);
  assert.deepEqual(engine.start(plan(), { idempotencyKey: 'cancel' }), result);
});

test('internal validation failure is quarantined before terminal publication', async () => {
  const contracts = require('../bridge/orchestration/contracts.cjs');
  const modulePath = require.resolve('../bridge/orchestration/coordinator.cjs');
  const previousModule = require.cache[modulePath];
  const validate = contracts.validateTrace;
  let engine, id, during, publishedCursor;
  try {
    contracts.validateTrace = () => {
      during = engine.get(id);
      publishedCursor = engine.getEvents(id).latestSequence;
      throw Error('injected validation failure');
    };
    delete require.cache[modulePath];
    const { SequentialCoordinator: FreshCoordinator } = require(modulePath);
    const g = gateway();
    engine = new FreshCoordinator({ gateway: g, clock: new ManualClock(), idFactory: ids() });
    id = engine.start(plan(), { idempotencyKey: 'fault' }).run.runId;
    const result = await engine.wait(id);
    assert.equal(during.run.status, 'running');
    assert.ok(!during.events.some(e => e.type === 'run_finished'));
    assert.equal(publishedCursor, 7);
    assert.equal(during.eventWindow.latestSequence, publishedCursor);
    assert.equal(result.run.status, 'failed');
    assert.deepEqual(result.fault, { code: 'COORDINATOR_FAILURE', traceComplete: false, dispatchMayHaveOccurred: true });
    assert.equal(result.eventWindow.latestSequence, publishedCursor);
    assert.equal(result.eventWindow.gap.to, publishedCursor);
    assert.equal(engine.getEvents(id, publishedCursor).latestSequence, publishedCursor);
    assert.equal(engine.getEvents(id, publishedCursor).gap, null);
    assert.equal(engine.getEvents(id, publishedCursor).cursorInvalidated, true);
    assert.deepEqual(engine.getEvents(id, publishedCursor - 1).gap, { from: publishedCursor, to: publishedCursor });
    assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 2);
    assert.deepEqual(engine.get(id), result);
    assert.deepEqual(engine.start(plan(), { idempotencyKey: 'fault' }), result);
    assert.deepEqual(await engine.wait(id), result);
    assert.deepEqual(engine.cancel(id), result);
  } finally {
    contracts.validateTrace = validate;
    require.cache[modulePath] = previousModule;
  }
});

test('internal failures obey completed-run retention and release the active slot', async () => {
  const clock = new ManualClock();
  clock.now = () => { throw Error('clock failure'); };
  const g = gateway();
  const engine = new SequentialCoordinator({ gateway: g, clock, idFactory: ids(), completedLimit: 2 });
  const runs = [];
  for (const key of ['a', 'b', 'c']) {
    const id = engine.start(plan(), { idempotencyKey: key }).run.runId;
    const result = await engine.wait(id);
    assert.equal(result.run.status, 'failed');
    assert.equal(result.fault.dispatchMayHaveOccurred, false);
    assert.deepEqual(engine.get(id), result);
    runs.push(id);
  }
  assert.equal(engine.get(runs[0]), null);
  assert.ok(engine.get(runs[1])); assert.ok(engine.get(runs[2]));
  assert.deepEqual(g.calls, []);
  const fresh = engine.start(plan(), { idempotencyKey: 'a' }).run.runId;
  assert.notEqual(fresh, runs[0]);
  assert.equal((await engine.wait(fresh)).run.status, 'failed');
});

test('cancellation during description prevents dispatch', async () => {
  let engine, id;
  const g = gateway({ describe: () => { engine.cancel(id); return null; } });
  engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: ids() });
  id = engine.start(plan(), { idempotencyKey: 'describe-cancel' }).run.runId;
  const result = await engine.wait(id);
  assert.equal(result.run.status, 'cancelled');
  assert.deepEqual(result.attempts.map(a => a.status), ['cancelled', 'skipped']);
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 0);
  assert.deepEqual(engine.get(id), result);
});

test('failure while recording cancellation is recovered after the active call settles', async () => {
  let resolve;
  const pending = new Promise(yes => { resolve = yes; });
  const clock = new ManualClock();
  const g = gateway({ invoke: () => pending });
  const engine = new SequentialCoordinator({ gateway: g, clock, idFactory: ids() });
  const id = engine.start(plan(), { idempotencyKey: 'cancel-fault' }).run.runId;
  for (let i = 0; i < 100 && !g.calls.some(c => c[0] === 'invoke'); i++) await new Promise(yes => setImmediate(yes));
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 1);
  clock.now = () => { throw Error('clock failure'); };
  engine.cancel(id);
  resolve('Online');
  const result = await engine.wait(id);
  assert.equal(result.run.status, 'failed');
  assert.equal(result.fault.dispatchMayHaveOccurred, true);
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 1);
  assert.deepEqual(engine.get(id), result);
  assert.deepEqual(engine.start(plan(), { idempotencyKey: 'cancel-fault' }), result);
});

test('identifier reservations expire with completed retention', async () => {
  let offset = 0, n = 0;
  const engine = new SequentialCoordinator({
    gateway: gateway(), clock: new ManualClock(), completedLimit: 1,
    idFactory: () => uuid(offset + ++n)
  });
  const first = engine.start(plan(), { idempotencyKey: 'one' }).run.runId;
  await engine.wait(first);
  offset = 100; n = 0;
  const second = engine.start(plan(), { idempotencyKey: 'two' }).run.runId;
  await engine.wait(second);
  assert.equal(engine.get(first), null);
  offset = 0; n = 0;
  const third = engine.start(plan(), { idempotencyKey: 'three' }).run.runId;
  assert.equal(third, first);
  assert.equal((await engine.wait(third)).run.status, 'succeeded');
});
