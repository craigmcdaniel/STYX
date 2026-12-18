'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveArguments, resolvePointer, normalizeResult } = require('../bridge/orchestration/bindings.cjs');

const { SequentialCoordinator } = require('../bridge/orchestration/coordinator.cjs');
const { workflow, plan, gateway, ids } = require('./fixtures/synthetic-orchestration.cjs');

function mappedWorkflow({ aPointer = '/payload/a', conditionPointer = '/state', conditionEquals = 'Online', statusAssertion, sumAssertion } = {}) {
  const w = workflow();
  w.steps[0].outputPointer = '/state';
  if (statusAssertion === undefined) delete w.steps[0].assertEquals;
  else w.steps[0].assertEquals = statusAssertion;
  w.steps[1].bindings = [
    { kind: 'binding', schemaVersion: 1, target: 'a', source: 'stepResult', stepId: 'status', pointer: aPointer },
    { kind: 'binding', schemaVersion: 1, target: 'b', source: 'literal', value: 23 }
  ];
  w.steps[1].condition.pointer = conditionPointer;
  w.steps[1].condition.equals = conditionEquals;
  if (sumAssertion === undefined) delete w.steps[1].assertEquals;
  else w.steps[1].assertEquals = sumAssertion;
  return { w };
}
function mappedPlan(opts) { return plan(mappedWorkflow(opts).w); }
function setup(hooks = {}) {
  const g = gateway(hooks);
  const engine = new SequentialCoordinator({ gateway: g, idFactory: ids() });
  return { engine, g };
}
async function execute(opts = {}, hooks = {}) {
  const { engine, g } = setup(hooks);
  const p = mappedPlan(opts);
  const accepted = engine.start(p, { idempotencyKey: 'mapping-run' });
  const result = await engine.wait(accepted.run.runId);
  return { engine, g, result };
}

test('checked-in structured mapping example plans and executes in simulation', async () => {
  const example = JSON.parse(fs.readFileSync(path.join(__dirname, '../research/styx-1.5/structured-mapping-example.json'), 'utf8'));
  assert.equal(example.label, 'SIMULATION ONLY');
  const g = gateway({ invoke: request => request.stepId === 'status'
    ? example.syntheticResponses.system_status : example.syntheticResponses.add });
  const engine = new SequentialCoordinator({ gateway: g, idFactory: ids() });
  const accepted = engine.start(plan(example.workflow), { idempotencyKey: 'documented-mapping-example' });
  const result = await engine.wait(accepted.run.runId);
  assert.equal(result.run.status, 'succeeded');
  assert.deepEqual(g.calls.find(x => x[0] === 'invoke' && x[1] === 'sum')[2],
    example.expectedDispatchArguments[1].arguments);
  assert.equal(result.receipts.length, 2);
});

test('structured result maps deterministically into later capability arguments', async () => {
  const { g, result } = await execute({}, {
    invoke: request => request.stepId === 'status'
      ? { state: 'Online', payload: { a: 19 } }
      : request.args.a + request.args.b
  });
  assert.equal(result.run.status, 'succeeded');
  assert.deepEqual(g.calls.filter(x => x[0] === 'invoke'), [
    ['invoke', 'status', {}], ['invoke', 'sum', { a: 19, b: 23 }]
  ]);
  assert.equal(result.receipts.length, 2);
  assert.notEqual(result.receipts[0].receiptId, result.receipts[1].receiptId);
  assert.ok(result.events.filter(e => e.type === 'step_finished').every(e => e.receiptId));
  assert.equal(result.events.filter(e => e.type === 'run_finished').length, 1);
  assert.equal(JSON.stringify(result).includes('payload'), false);
});

test('changing a prior structured result deterministically changes mapped arguments', async () => {
  const { g, result } = await execute({ sumAssertion: undefined }, {
    invoke: request => request.stepId === 'status'
      ? { state: 'Online', payload: { a: 20 } }
      : request.args.a + request.args.b
  });
  assert.equal(result.run.status, 'succeeded');
  assert.deepEqual(g.calls.find(x => x[0] === 'invoke' && x[1] === 'sum')[2], { a: 20, b: 23 });
  assert.equal(result.results.at(-1).code, 'ok');
});

test('escaped JSON Pointer tokens resolve slash and tilde keys', () => {
  const value = { 'a/b': { 'm~n': 42 } };
  assert.equal(resolvePointer(value, '/a~1b/m~0n'), 42);
});

test('canonical array indices and cross-type structured conditions are checked at runtime', async () => {
  assert.equal(resolvePointer({ values: [4, 19] }, '/values/1'), 19);
  const { g, result } = await execute({ conditionPointer: '/payload/a', conditionEquals: 19 }, {
    invoke: request => request.stepId === 'status' ? { state: 'Online', payload: { a: 19 } } : request.args.a + request.args.b
  });
  assert.equal(result.run.status, 'succeeded');
  assert.deepEqual(g.calls.find(x => x[0] === 'invoke' && x[1] === 'sum')[2], { a: 19, b: 23 });
});

test('missing and null mapped values fail without coercion', () => {
  const step = {
    bindings: [{ target: 'a', source: 'stepResult', stepId: 'prior', pointer: '/x' }],
  };
  const schema = { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'], additionalProperties: false };
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', {}]]) }), e => e.code === 'BINDING_MISSING');
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', { x: null }]]) }), e => e.code === 'BINDING_TYPE');
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', { x: '19' }]]) }), e => e.code === 'BINDING_TYPE');
});

test('unsafe integers and schema numeric limits reject mapped input', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer', minimum: 0, maximum: 10 } }, required: ['a'], additionalProperties: false };
  const step = { bindings: [{ target: 'a', source: 'stepResult', stepId: 'prior', pointer: '' }] };
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', Number.MAX_SAFE_INTEGER + 1]]) }));
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', 11]]) }), e => e.code === 'ARGUMENT_CONSTRAINT');
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', -1]]) }), e => e.code === 'ARGUMENT_CONSTRAINT');
});

test('enum and constant constraints apply to mapped values', () => {
  const step = { bindings: [{ target: 'a', source: 'stepResult', stepId: 'prior', pointer: '' }] };
  for (const property of [{ type: 'integer', enum: [2, 3] }, { type: 'integer', const: 2 }]) {
    const schema = { type: 'object', properties: { a: property }, required: ['a'], additionalProperties: false };
    assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', 4]]) }), e => e.code === 'ARGUMENT_CONSTRAINT');
  }
});

test('required mapped argument cannot be omitted', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'], additionalProperties: false };
  assert.throws(() => resolveArguments({ step: { bindings: [] }, inputSchema: schema, priorResults: new Map() }), e => e.code === 'MISSING_ARGUMENT');
});

test('forward references and prototype-related pointer tokens are rejected by contracts', () => {
  const { w } = mappedWorkflow();
  w.steps[0].bindings = [{ kind: 'binding', schemaVersion: 1, target: 'x', source: 'stepResult', stepId: 'sum', pointer: '' }];
  assert.throws(() => plan(w), e => e.code === 'INVALID_REFERENCE');
  assert.throws(() => resolvePointer({ constructor: { prototype: 1 } }, '/constructor/prototype'), e => e.code === 'UNSAFE_POINTER');
});

test('accessors and proxies are rejected without reading accessor values', () => {
  let read = 0;
  const accessor = {};
  Object.defineProperty(accessor, 'state', { enumerable: true, get() { read++; return 'Online'; } });
  assert.throws(() => normalizeResult(accessor, { outputType: 'string', outputPointer: '/state' }));
  assert.throws(() => resolvePointer(accessor, '/state'));
  assert.equal(read, 0);
  const proxy = new Proxy({ state: 'Online' }, { get() { throw new Error('getter evaluated'); } });
  assert.throws(() => normalizeResult(proxy, { outputType: 'string', outputPointer: '/state' }));
  assert.throws(() => resolvePointer(proxy, '/state'));
});

test('normalized results are isolated from caller mutation and enforce bounds', () => {
  const raw = { state: 'Online', values: [1, 2] };
  const normalized = normalizeResult(raw, { outputType: 'string', outputPointer: '/state' });
  raw.values[0] = 99;
  assert.deepEqual(normalized.normalized.values, [1, 2]);
  assert.throws(() => normalizeResult({ state: 'Online', huge: 'x'.repeat(262145) }, { outputType: 'string', outputPointer: '/state' }), e => e.code === 'RESULT_TOO_LARGE');
});

test('invalid structured projection fails before dispatch and later steps are skipped', async () => {
  const { g, result } = await execute({}, { invoke: request => request.stepId === 'status' ? { noState: true } : 42 });
  assert.equal(result.run.status, 'failed');
  assert.deepEqual(result.attempts.map(a => a.status), ['failed', 'skipped']);
  assert.equal(result.results[0].code, 'invalid_result');
  assert.equal(g.calls.filter(x => x[0] === 'invoke').length, 1);
});

test('missing mapped field fails pre-dispatch and retains no raw result', async () => {
  const { g, result } = await execute({ sumAssertion: undefined }, {
    invoke: request => request.stepId === 'status'
      ? { state: 'Online', payload: {} }
      : 42
  });
  assert.equal(result.run.status, 'failed');
  assert.equal(result.results[1].code, 'invalid_input');
  assert.equal(result.attempts[1].receiptId, undefined);
  assert.equal(g.calls.filter(x => x[0] === 'invoke').length, 1);
  assert.equal(JSON.stringify(result).includes('payload'), false);
});

test('schema drift prevents dynamic dispatch', async () => {
  const { engine, g } = setup({
    invoke: request => request.stepId === 'status' ? { state: 'Online', payload: { a: 19 } } : 42,
    describe: capability => capability.toolName === 'add'
      ? { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false }
      : require('./fixtures/synthetic-orchestration.cjs').schemas[capability.toolName]
  });
  const first = engine.start(mappedPlan(), { idempotencyKey: 'schema-drift' });
  const result = await engine.wait(first.run.runId);
  assert.equal(result.run.status, 'failed');
  assert.equal(result.results.at(-1).code, 'invalid_input');
  assert.equal(g.calls.filter(x => x[0] === 'invoke').length, 1);
});

test('cancellation requested during schema mapping prevents dispatch', async () => {
  let engine, runId;
  const g = gateway({
    invoke(request) { return request.stepId === 'status' ? { state: 'Online', payload: { a: 19 } } : 42; },
    describe(capability) {
      if (capability.toolName === 'add') engine.cancel(runId);
      return require('./fixtures/synthetic-orchestration.cjs').schemas[capability.toolName];
    }
  });
  engine = new SequentialCoordinator({ gateway: g, idFactory: ids() });
  const accepted = engine.start(mappedPlan({ sumAssertion: undefined }), { idempotencyKey: 'cancel-map' });
  runId = accepted.run.runId;
  const result = await engine.wait(runId);
  assert.equal(result.run.status, 'cancelled');
  assert.deepEqual(result.attempts.map(a => a.status), ['succeeded', 'cancelled']);
  assert.equal(g.calls.filter(x => x[0] === 'invoke').length, 1);
});

test('false structured condition skips later invocation without authorizing it', async () => {
  const { g, result } = await execute({ statusAssertion: undefined }, {
    invoke: request => request.stepId === 'status' ? { state: 'Offline', payload: { a: 19 } } : 42
  });
  assert.equal(result.run.status, 'succeeded');
  assert.deepEqual(result.attempts.map(a => a.status), ['succeeded', 'skipped']);
  assert.equal(result.results[1].code, 'condition_false');
  assert.equal(g.calls.filter(x => x[0] === 'invoke').length, 1);
  assert.equal(g.calls.filter(x => x[0] === 'authorize').length, 1);
});

test('unmapped malformed structures, NaN and non-JSON values are rejected', () => {
  assert.throws(() => normalizeResult({ state: 'Online', bad: NaN }, { outputType: 'string', outputPointer: '/state' }));
  assert.throws(() => normalizeResult({ state: 'Online', missing: undefined }, { outputType: 'string', outputPointer: '/state' }));
  assert.throws(() => resolvePointer([10], '/01'), e => e.code === 'BINDING_MISSING');
});

test('invalid mapping never creates a dispatch receipt or invocation', async () => {
  const { g, result } = await execute({ sumAssertion: undefined }, {
    invoke: request => request.stepId === 'status' ? { state: 'Online', payload: { a: '19' } } : 42
  });
  assert.equal(result.run.status, 'failed');
  assert.equal(result.results[1].code, 'invalid_input');
  assert.equal(result.attempts[1].receiptId, undefined);
  assert.equal(result.receipts.length, 1);
  assert.equal(g.calls.filter(x => x[0] === 'invoke').length, 1);
});

test('object and array values cannot be implicitly bound to scalar arguments', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'], additionalProperties: false };
  const step = { bindings: [{ target: 'a', source: 'stepResult', stepId: 'prior', pointer: '' }] };
  for (const value of [{ nested: 1 }, [1]]) {
    assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', value]]) }), e => e.code === 'BINDING_TYPE');
  }
});

test('pointer type compatibility is enforced at execution', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'], additionalProperties: false };
  const step = { bindings: [{ target: 'a', source: 'stepResult', stepId: 'prior', pointer: '/value' }] };
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', { value: '19' }]]) }), e => e.code === 'BINDING_TYPE');
});

test('result values and mapping context stay out of retained history', async () => {
  const secret = 'PRIVATE_SYNTHETIC_PAYLOAD_9c72';
  const { result } = await execute({}, {
    invoke: request => request.stepId === 'status' ? { state: 'Online', payload: { a: 19, token: secret } } : 42
  });
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(JSON.stringify(result).includes('payload'), false);
});

test('binding cancellation check runs before and after resolution', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'], additionalProperties: false };
  const step = { bindings: [{ target: 'a', source: 'stepResult', stepId: 'prior', pointer: '' }] };
  let checks = 0;
  assert.throws(() => resolveArguments({ step, inputSchema: schema, priorResults: new Map([['prior', 19]]), isCancelled: () => ++checks > 1 }), e => e.code === 'CANCELLED_DURING_MAPPING');
});

test('same normalized structured value yields same arguments regardless of key order', async () => {
  for (const value of [{ state: 'Online', payload: { a: 19 } }, { payload: { a: 19 }, state: 'Online' }]) {
    const { g, result } = await execute({}, { invoke: request => request.stepId === 'status' ? value : 42 });
    assert.equal(result.run.status, 'succeeded');
    assert.deepEqual(g.calls.find(x => x[0] === 'invoke' && x[1] === 'sum')[2], { a: 19, b: 23 });
  }
});
