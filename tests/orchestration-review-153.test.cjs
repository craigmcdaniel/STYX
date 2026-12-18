'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SequentialCoordinator } = require('../bridge/orchestration/coordinator.cjs');
const { resolveArguments, normalizeResult } = require('../bridge/orchestration/bindings.cjs');
const { workflow, plan, gateway, ids } = require('./fixtures/synthetic-orchestration.cjs');

function definition(pointer = '/other', equals = true) {
  const w = workflow();
  w.steps[0].outputPointer = '/state';
  w.steps[1].condition.pointer = pointer;
  w.steps[1].condition.equals = equals;
  return w;
}
async function run(hooks = {}, w = definition()) {
  const g = gateway(hooks);
  const engine = new SequentialCoordinator({ gateway: g, idFactory: ids() });
  const initial = engine.start(plan(w), { idempotencyKey: 'review' });
  return { g, result: await engine.wait(initial.run.runId), engine };
}
const invokes = g => g.calls.filter(x => x[0] === 'invoke');
test('structured source cannot use root as a scalar condition', () => {
  assert.throws(() => plan(definition('', 'Online')), e => e.code === 'CONDITION_TYPE');
});
for (const [name, sum, code] of [
  ['transport failure', () => { throw Error('private'); }, 'transport_error'],
  ['invalid assertion', () => 43, 'invalid_result']
]) test('structured condition preserves ' + name, async () => {
  const { g, result } = await run({ invoke: r => r.stepId === 'status' ? { state: 'Online', other: true } : sum() });
  assert.equal(result.fault, undefined);
  assert.equal(result.run.status, 'failed');
  assert.deepEqual(result.results.map(r => r.code), ['ok', code]);
  assert.deepEqual(result.attempts.map(a => a.status), ['succeeded', 'failed']);
  assert.equal(result.authorizations.length, 2);
  assert.equal(result.receipts.length, 2);
  assert.equal(result.receipts[1].outcome, code === 'transport_error' ? 'failed' : 'success');
  assert.equal(result.events.at(-1).status, 'failed');
  assert.equal(invokes(g).length, 2);
});
test('structured condition operand is invalid input', async () => {
  const { g, result } = await run({ invoke: () => ({ state: 'Online', other: { x: 1 } }) });
  assert.equal(result.fault, undefined);
  assert.equal(result.run.status, 'failed');
  assert.deepEqual(result.results.map(r => r.code), ['ok', 'invalid_input']);
  assert.equal(invokes(g).length, 1);
});
test('standalone helpers reject accessors without evaluation', () => {
  let reads = 0;
  const step = { get bindings() { reads++; return []; } };
  assert.throws(() => resolveArguments({ step, inputSchema: { type: 'object', properties: {} }, priorResults: new Map() }));
  assert.equal(reads, 0);
});

const { schemas, deferred, ManualClock } = require('./fixtures/synthetic-orchestration.cjs');
for (const [name, hooks, expected, codes, receipts, calls] of [
  ['success', { invoke: r => r.stepId === 'status' ? { state: 'Online', other: true } : 42 }, 'succeeded', ['ok', 'ok'], 2, 2],
  ['false', { invoke: () => ({ state: 'Online', other: false }) }, 'succeeded', ['ok', 'condition_false'], 1, 1],
  ['denial', { invoke: () => ({ state: 'Online', other: true }), authorize: r => r.stepId === 'sum'
    ? { decision: 'denied', reason: 'unapproved', policyVersion: 'test' }
    : { decision: 'allowed', reason: 'approved', policyVersion: 'test' } }, 'denied', ['ok', 'authorization_denied'], 1, 1],
  ['disconnected', { invoke: () => ({ state: 'Online', other: true }), describe: c => c.toolName === 'add' ? null : schemas.system_status }, 'failed', ['ok', 'disconnected'], 1, 1],
  ['schema drift', { invoke: () => ({ state: 'Online', other: true }), describe: c => c.toolName === 'add'
    ? { type: 'object', properties: {} } : schemas.system_status }, 'failed', ['ok', 'invalid_input'], 1, 1],
  ...[undefined, null, {}, [], 'true', 1].map((value, i) => ['invalid operand ' + i,
    { invoke: () => value === undefined ? { state: 'Online' } : { state: 'Online', other: value } },
    'failed', ['ok', 'invalid_input'], 1, 1])
]) test('structured condition outcome ' + name, async () => {
  const { g, result, engine } = await run(hooks);
  assert.equal(result.fault, undefined);
  assert.equal(result.run.status, expected);
  assert.deepEqual(result.results.map(r => r.code), codes);
  assert.equal(result.receipts.length, receipts);
  assert.equal(invokes(g).length, calls);
  assert.equal(result.events.filter(e => e.type === 'run_finished').length, 1);
  assert.deepEqual(engine.get(result.run.runId), result);
  assert.equal(JSON.stringify(result).includes('"other"'), false);
});

for (const cancel of [false, true]) test('structured condition ' + (cancel ? 'cancellation' : 'timeout'), async () => {
  const started = deferred(), pending = deferred(), clock = new ManualClock();
  const g = gateway({ invoke: r => {
    if (r.stepId === 'status') return { state: 'Online', other: true };
    started.resolve();
    return pending.promise;
  } });
  const engine = new SequentialCoordinator({ gateway: g, idFactory: ids(), clock, timeoutMs: 100 });
  const id = engine.start(plan(definition()), { idempotencyKey: 'async' }).run.runId;
  await started.promise;
  if (cancel) { engine.cancel(id); pending.resolve(42); } else clock.advance(101);
  const result = await engine.wait(id);
  assert.equal(result.fault, undefined);
  assert.equal(result.run.status, cancel ? 'cancelled' : 'failed');
  assert.deepEqual(result.results.map(r => r.code), ['ok', cancel ? 'ok' : 'indeterminate']);
  assert.equal(result.receipts[1].outcome, cancel ? 'success' : 'indeterminate');
  assert.equal(invokes(g).length, 2);
  assert.equal(result.events.filter(e => e.type === 'run_finished').length, 1);
  pending.resolve(42);
});

test('all exported data boundaries reject getters and proxies without evaluating them', () => {
  let reads = 0;
  const getter = () => { reads++; return {}; };
  const step = Object.defineProperty({}, 'bindings', { enumerable: true, get: getter });
  const opts = Object.defineProperty({}, 'step', { enumerable: true, get: getter });
  const proxy = new Proxy({}, { get: getter, ownKeys: getter, getPrototypeOf: getter });
  const schema = { type: 'object', properties: {} };
  for (const candidate of [step, proxy]) {
    assert.throws(() => resolveArguments({ step: candidate, inputSchema: schema, priorResults: new Map() }));
    assert.throws(() => normalizeResult('Online', candidate));
  }
  assert.throws(() => resolveArguments(opts));
  assert.throws(() => resolveArguments(proxy));
  assert.equal(reads, 0);
});
