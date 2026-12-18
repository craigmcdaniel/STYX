'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const contracts = require('../bridge/orchestration/contracts.cjs');
const planner = require('../bridge/orchestration/planner.cjs');
const { createCoherentTrace } = require('./fixtures/orchestration-traces.cjs');

const examples = require('../research/styx-1.5/examples.json');
const sha = value => createHash('sha256').update(contracts.canonicalJson(value), 'utf8').digest('hex');
const inputSchemas = {
  system_status: { type: 'object', properties: {}, required: [], additionalProperties: false },
  add: { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false }
};
const discovery = Object.entries(inputSchemas).map(([toolName, inputSchema]) => ({
  providerId: 'python-example', toolName, inputSchema, enabled: true, connected: true,
  approved: true, readOnlyHint: true
}));
function definition() {
  return {
    kind: 'workflow', schemaVersion: 1, id: 'python-check', revision: 1,
    name: 'Python check',
    steps: [
      { kind: 'step', schemaVersion: 1, id: 'status', capability: { kind: 'capability', schemaVersion: 1, providerId: 'python-example', toolName: 'system_status', schemaDigest: sha(inputSchemas.system_status) }, bindings: [], outputType: 'string', assertEquals: 'Online' },
      { kind: 'step', schemaVersion: 1, id: 'sum', capability: { kind: 'capability', schemaVersion: 1, providerId: 'python-example', toolName: 'add', schemaDigest: sha(inputSchemas.add) }, bindings: [{ kind: 'binding', schemaVersion: 1, target: 'a', source: 'literal', value: 19 }, { kind: 'binding', schemaVersion: 1, target: 'b', source: 'literal', value: 23 }], condition: { kind: 'condition', schemaVersion: 1, stepId: 'status', pointer: '', equals: 'Online' }, outputType: 'integer', assertEquals: 42 }
    ]
  };
}
function errorCode(fn, code) { assert.throws(fn, error => error.code === code, `expected error code ${code}`); }
function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).reverse().map(key => [key, reverseKeys(value[key])]));
  return value;
}
const uuid = n => `00000000-0000-5000-8000-${String(n).padStart(12, '0')}`;

test('all 17 published synthetic records validate independently', () => {
  assert.equal(examples.length, 17);
  for (const record of examples) assert.equal(contracts.validateRecord(record), record);
});

test('the complete deterministic plan describes status then add(19, 23) without invoking tools', () => {
  const workflow = definition();
  contracts.validateDefinition(workflow);
  const { plan, diagnostics } = planner.createPlan(workflow, { capabilities: discovery });
  assert.deepEqual(diagnostics, []);
  assert.equal(plan.steps[0].capability.toolName, 'system_status');
  assert.equal(plan.steps[1].capability.toolName, 'add');
  assert.deepEqual(plan.steps[1].bindings.map(b => [b.target, b.value]), [['a', 19], ['b', 23]]);
  assert.equal(plan.definitionDigest, sha(workflow));
  assert.equal(planner.assessExecutability(workflow, { capabilities: discovery }).executable, true);
});

test('canonical digest and plan identity ignore object key order and are UUIDv5', () => {
  assert.equal(sha({ a: 1 }), '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862');
  const first = planner.createPlan(definition(), { capabilities: discovery }).plan;
  const reordered = planner.createPlan(reverseKeys(definition()), { capabilities: reverseKeys(discovery) }).plan;
  assert.equal(first.definitionDigest, reordered.definitionDigest);
  assert.equal(first.planId, reordered.planId);
  assert.match(first.planId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(planner.uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.widgets.com'), '21f7f8de-8051-5b89-8680-0195ef798b6a');
  const forged = { ...first, planId: uuid(7) };
  errorCode(() => contracts.validateRecord(forged), 'PLAN_ID_MISMATCH');
  assert.notEqual(first.planId, planner.createPlan(definition(), { capabilities: discovery, mode: 'live' }).plan.planId);
});

test('meaningful definition edits change definition digest and plan identity', () => {
  const original = definition(); const changed = definition();
  changed.steps[1].bindings[1].value = 24;
  const p1 = planner.createPlan(original, { capabilities: discovery }).plan;
  const p2 = planner.createPlan(changed, { capabilities: discovery }).plan;
  assert.notEqual(p1.definitionDigest, p2.definitionDigest);
  assert.notEqual(p1.planId, p2.planId);
});

test('plans are deep-frozen snapshots independent of source mutation', () => {
  const workflow = definition(); const { plan } = planner.createPlan(workflow, { capabilities: discovery });
  workflow.name = 'mutated'; workflow.steps[1].bindings[0].value = 99;
  assert.equal(plan.steps[1].bindings[0].value, 19);
  assert.equal(plan.workflowId, 'python-check');
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.steps) && Object.isFrozen(plan.steps[1].bindings[0]));
  assert.throws(() => { plan.steps[1].bindings[0].value = 77; }, TypeError);
});

test('valid definition is distinct from executable plan eligibility and discovery grants no permission', () => {
  const workflow = definition(); contracts.validateDefinition(workflow);
  const unapproved = discovery.map(item => ({ ...item, approved: false }));
  const plan = planner.createPlan(workflow, { capabilities: unapproved }).plan;
  assert.equal(plan.kind, 'plan');
  const eligibility = planner.assessExecutability(workflow, { capabilities: unapproved });
  assert.equal(eligibility.validDefinition, true); assert.equal(eligibility.executable, false);
  assert.ok(eligibility.issues.some(issue => issue.code === 'TOOL_NOT_APPROVED'));
  const missing = planner.assessExecutability(workflow, { capabilities: [] });
  assert.equal(missing.validDefinition, true); assert.equal(missing.executable, false);
});

test('unsupported tool input schema keywords block plan creation', () => {
  const bad = discovery.map(item => ({ ...item }));
  bad[1].inputSchema = { ...bad[1].inputSchema, properties: { ...bad[1].inputSchema.properties, a: { type: 'integer', multipleOf: 2 } } };
  const wf = definition(); wf.steps[1].capability.schemaDigest = sha(bad[1].inputSchema);
  errorCode(() => planner.createPlan(wf, { capabilities: bad }), 'UNSUPPORTED_INPUT_SCHEMA');
});

test('all explicit execution-schema constraints are enforced', () => {
  const schema = { type: 'object', properties: { n: { type: 'integer', minimum: 2, maximum: 8 }, tag: { type: 'string', minLength: 2, maxLength: 4, enum: ['ok', 'fine'] } }, required: ['n', 'tag'], additionalProperties: false };
  assert.deepEqual(contracts.validateInputArguments(schema, { n: 4, tag: 'ok' }), { n: 4, tag: 'ok' });
  for (const args of [{ n: 1, tag: 'ok' }, { n: 9, tag: 'ok' }, { n: 4, tag: 'x' }, { n: 4, tag: 'unknown' }, { n: 4, tag: 'ok', extra: true }, { n: 4 }]) assert.throws(() => contracts.validateInputArguments(schema, args));
  assert.throws(() => contracts.validateInputArguments({ type: 'object', properties: { s: { type: 'string', minLength: 2 } } }, { s: '😀' }));
});

test('unsupported schema constraints are rejected rather than ignored', () => {
  for (const schema of [
    { type: 'object', properties: { xs: { type: 'array', items: { type: 'string' } } } },
    { type: 'object', properties: { name: { type: 'string', pattern: '^[a-z]+$' } } },
    { type: 'object', properties: { name: { type: 'string', format: 'email' } } },
    { type: 'object', properties: { n: { type: 'number', multipleOf: 0.5 } } },
    { type: 'object', properties: { n: { type: 'integer' } }, additionalProperties: true }
  ]) errorCode(() => contracts.validateInputSchema(schema), 'UNSUPPORTED_INPUT_SCHEMA');
});

test('unsupported versions and unexpected fields are rejected', () => {
  const wf = definition(); wf.schemaVersion = 2;
  errorCode(() => contracts.validateDefinition(wf), 'INVALID_CONTRACT');
  const extra = definition(); extra.secret = 'unexpected';
  errorCode(() => contracts.validateDefinition(extra), 'INVALID_CONTRACT');
});

test('duplicate step IDs, binding targets, forward references and invalid pointers fail', () => {
  const duplicate = definition(); duplicate.steps[1].id = 'status';
  errorCode(() => contracts.validateDefinition(duplicate), 'DUPLICATE_STEP_ID');
  const targets = definition(); targets.steps[1].bindings[1].target = 'a';
  errorCode(() => contracts.validateDefinition(targets), 'DUPLICATE_BINDING_TARGET');
  const forward = definition(); forward.steps[0].bindings.push({ kind: 'binding', schemaVersion: 1, target: 'a', source: 'stepResult', stepId: 'sum', pointer: '' });
  errorCode(() => contracts.validateDefinition(forward), 'INVALID_REFERENCE');
  for (const pointer of ['/bad~2escape', '/constructor/prototype', '/__proto__']) {
    const bad = definition(); bad.steps[1].condition.pointer = pointer;
    assert.throws(() => contracts.validateDefinition(bad));
  }
});

test('provider IDs match the registry identifier constraint', () => {
  const ref = { kind: 'capability', schemaVersion: 1, providerId: 'python_example', toolName: 'add', schemaDigest: 'a'.repeat(64) };
  errorCode(() => contracts.validateCapabilityReference(ref), 'INVALID_PROVIDER_ID');
  ref.providerId = 'x'.repeat(65);
  errorCode(() => contracts.validateCapabilityReference(ref), 'INVALID_PROVIDER_ID');
  ref.providerId = 'python-example';
  assert.equal(contracts.validateCapabilityReference(ref), ref);
});

test('revision, assertion, binding and event integers are safe-integer bounded', () => {
  const wf = definition(); wf.revision = Number.MAX_SAFE_INTEGER + 1;
  errorCode(() => contracts.validateDefinition(wf), 'UNSAFE_NUMBER');
  const assertion = definition(); assertion.steps[1].assertEquals = Number.MAX_SAFE_INTEGER + 1;
  errorCode(() => contracts.validateDefinition(assertion), 'UNSAFE_NUMBER');
  const binding = definition(); binding.steps[1].bindings[0].value = Number.MAX_SAFE_INTEGER + 1;
  errorCode(() => contracts.validateDefinition(binding), 'UNSAFE_NUMBER');
  const event = examples.find(record => record.kind === 'event'); event.sequence = Number.MAX_SAFE_INTEGER + 1;
  errorCode(() => contracts.validateRecord(event), 'UNSAFE_NUMBER');
  assert.equal(contracts.canonicalJson(Number.MAX_SAFE_INTEGER), '9007199254740991');
  assert.throws(() => contracts.canonicalJson('\ud800'), error => error.code === 'INVALID_UNICODE');
});

test('prototype-related object and pointer keys are rejected', () => {
  const polluted = JSON.parse('{"kind":"binding","schemaVersion":1,"target":"x","source":"stepResult","stepId":"status","pointer":"/constructor"}');
  errorCode(() => contracts.validateRecord(polluted), 'UNSAFE_POINTER');
  const props = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}');
  errorCode(() => contracts.validateInputSchema(props), 'UNSAFE_KEY');
});

test('authorization decision and reason pairs are consistent', () => {
  const denied = { kind: 'authorization', schemaVersion: 1, attemptId: uuid(8), decision: 'denied', reason: 'unapproved', policyVersion: 'v1' };
  assert.equal(contracts.validateRecord(denied), denied);
  for (const bad of [
    { ...denied, decision: 'allowed' },
    { ...denied, reason: 'approved' },
    { ...denied, decision: 'allowed', reason: 'disconnected' }
  ]) errorCode(() => contracts.validateRecord(bad), 'AUTHORIZATION_CONTRADICTION');
});

test('coherent success, denial, failure, cancellation and skipped traces validate end to end', () => {
  const built = planner.createPlan(definition(), { capabilities: discovery }).plan;
  const skippedWorkflow = definition();
  skippedWorkflow.steps[1].condition.equals = 'Offline';
  const skippedPlan = planner.createPlan(skippedWorkflow, { capabilities: discovery }).plan;
  const traces = [
    createCoherentTrace(built, 'succeeded', ['succeeded', 'succeeded']),
    createCoherentTrace(built, 'denied', ['succeeded', 'denied']),
    createCoherentTrace(built, 'failed', ['succeeded', 'failed']),
    createCoherentTrace(built, 'cancelled', ['cancelled', 'skipped'], { skippedCode: 'cancel_requested' }),
    createCoherentTrace(skippedPlan, 'succeeded', ['succeeded', 'skipped'])
  ];
  assert.deepEqual(traces.map(trace => contracts.validateTrace(trace).find(r => r.kind === 'run').status), ['succeeded', 'denied', 'failed', 'cancelled', 'succeeded']);
  const contradictory = structuredClone(traces[0]);
  contradictory.find(r => r.kind === 'run').status = 'failed';
  errorCode(() => contracts.validateTrace(contradictory), 'TRACE_RUN_MISMATCH');
});

