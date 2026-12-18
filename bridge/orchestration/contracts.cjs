'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { types } = require('node:util');
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats');

const SCHEMA_PATH = [
  path.resolve(__dirname, '../../research/styx-1.5/workflow.schema.json'),
  path.resolve(__dirname, '../../../workflow.schema.json')
].find(candidate => fs.existsSync(candidate));
if (!SCHEMA_PATH) throw new Error('STYX orchestration schema not found');
const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, validateFormats: true });
addFormats(ajv, ['date-time', 'uuid']);
const validateShape = ajv.compile(schema);
const SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PLAN_NAMESPACE = '9f847b90-6504-5a34-9b25-ef8e6137ad20';

class ContractError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = 'ContractError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details) { throw new ContractError(code, message, details); }

function addTextBudget(value, at, state) {
  state.textUnits += value.length;
  if (state.textUnits > 1000000) fail('JSON_LIMIT', `JSON text exceeds one million UTF-16 code units at ${at}`);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail('INVALID_UNICODE', `Unpaired high surrogate at ${at}`);
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) fail('INVALID_UNICODE', `Unpaired low surrogate at ${at}`);
  }
}

function inspectJson(value, at = '$', state = { seen: new WeakSet(), nodes: 0, textUnits: 0 }, depth = 0) {
  if (++state.nodes > 20000 || depth > 64) fail('JSON_LIMIT', `JSON value exceeds structural limits at ${at}`);
  if (typeof value === 'string') { addTextBudget(value, at, state); return; }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) fail('UNSAFE_NUMBER', `Unsafe number at ${at}`);
    return;
  }
  if (typeof value !== 'object') fail('NOT_JSON', `Non-JSON value at ${at}`);
  if (types.isProxy(value)) fail('NOT_JSON', `Proxy at ${at}`);
  if (state.seen.has(value)) fail('NOT_JSON', `Cycle in JSON value at ${at}`);
  state.seen.add(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > 20000) fail('NOT_JSON', `Non-plain or oversized array at ${at}`);
    const descriptors = Object.getOwnPropertyDescriptors(value);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (key === 'length') continue;
      if (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) fail('NOT_JSON', `Non-JSON array property at ${at}`);
      const descriptor = descriptors[key];
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail('NOT_JSON', `Non-data array property at ${at}[${key}]`);
    }
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(descriptors, i)) fail('NOT_JSON', `Sparse array at ${at}[${i}]`);
      inspectJson(descriptors[i].value, `${at}[${i}]`, state, depth + 1);
    }
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) fail('NOT_JSON', `Non-plain object at ${at}`);
    if (Object.getOwnPropertySymbols(value).length) fail('NOT_JSON', `Symbol property at ${at}`);
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      addTextBudget(key, `${at} key`, state);
      if (BAD_KEYS.has(key)) fail('UNSAFE_KEY', `Prototype-related key at ${at}.${key}`);
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail('NOT_JSON', `Non-data property at ${at}.${key}`);
      inspectJson(descriptor.value, `${at}.${key}`, state, depth + 1);
    }
  }
  state.seen.delete(value);
}

function canonicalJson(value) {
  inspectJson(value);
  function encode(node) {
    if (node === null || typeof node !== 'object') return JSON.stringify(Object.is(node, -0) ? 0 : node);
    if (Array.isArray(node)) return `[${node.map(encode).join(',')}]`;
    return `{${Object.keys(node).sort().map(key => `${JSON.stringify(key)}:${encode(node[key])}`).join(',')}}`;
  }
  return encode(value);
}

function uuidV5(namespace, name) {
  const hex = namespace.replaceAll('-', '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new TypeError('Invalid UUID namespace');
  const ns = Buffer.from(hex, 'hex');
  const digest = createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const value = digest.toString('hex');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function expectedPlanId(definitionDigest, mode) {
  const identity = canonicalJson({ kind: 'plan-identity', schemaVersion: 1, definitionDigest, mode });
  return uuidV5(PLAN_NAMESPACE, identity);
}

function pointerTokens(pointer) {
  if (typeof pointer !== 'string' || (pointer !== '' && !pointer.startsWith('/')) || /~(?![01])/.test(pointer)) {
    fail('INVALID_POINTER', 'Invalid JSON Pointer');
  }
  if (pointer === '') return [];
  return pointer.slice(1).split('/').map(token => {
    const decoded = token.replace(/~1/g, '/').replace(/~0/g, '~');
    if (BAD_KEYS.has(decoded)) fail('UNSAFE_POINTER', `Prototype-related JSON Pointer token ${decoded}`);
    return decoded;
  });
}

function semanticRecord(record) {
  if (record.kind === 'capability' && !PROVIDER_ID.test(record.providerId)) fail('INVALID_PROVIDER_ID', 'Provider identifier does not match the registry constraint');
  if ((record.kind === 'workflow' || record.kind === 'plan') && (!Number.isSafeInteger(record.revision) || record.revision < 1)) fail('UNSAFE_REVISION', 'Revision must be a positive safe integer');
  if (record.kind === 'plan') {
    const definition = { kind: 'workflow', schemaVersion: 1, id: record.workflowId, revision: record.revision, name: record.workflowName, steps: record.steps };
    validateDefinition(definition);
    const digest = createHash('sha256').update(canonicalJson(definition), 'utf8').digest('hex');
    if (digest !== record.definitionDigest) fail('PLAN_CONTENT_MISMATCH', 'Plan snapshot does not match its definition digest');
    if (record.planId !== expectedPlanId(record.definitionDigest, record.mode)) fail('PLAN_ID_MISMATCH', 'Plan ID does not match its deterministic content identity');
  }
  if (record.kind === 'event' && (!Number.isSafeInteger(record.sequence) || record.sequence < 1)) fail('UNSAFE_SEQUENCE', 'Event sequence must be a positive safe integer');
  if (record.kind === 'receipt') {
    if ((record.source === 'registry') !== Object.hasOwn(record, 'journalId')) fail('RECEIPT_SOURCE', 'Only registry receipts carry a journal ID');
    if ((record.outcome === 'indeterminate') !== (record.evidence === 'inferred')) fail('RECEIPT_EVIDENCE', 'Indeterminate outcomes require inferred evidence');
  }
  if (record.kind === 'authorization') validateAuthorizationSemantics(record);
  if (record.kind === 'workflow') validateDefinitionSemantics(record);
  if (record.kind === 'step') validateStepPointers(record);
  if (record.kind === 'binding' && record.source === 'stepResult') pointerTokens(record.pointer);
  if (record.kind === 'condition') pointerTokens(record.pointer);
  return record;
}

function validateRecord(record) {
  inspectJson(record);
  if (record?.kind === 'capability' && typeof record.providerId === 'string' && !PROVIDER_ID.test(record.providerId)) fail('INVALID_PROVIDER_ID', 'Provider identifier does not match the registry constraint');
  if (!validateShape(record)) {
    const details = (validateShape.errors || []).map(e => ({ path: e.instancePath, keyword: e.keyword, message: e.message }));
    fail('INVALID_CONTRACT', 'Record does not match a supported versioned contract', details);
  }
  return semanticRecord(record);
}

function validateStepPointers(step) {
  if (step.outputPointer !== undefined) pointerTokens(step.outputPointer);
  for (const binding of step.bindings) if (binding.source === 'stepResult') pointerTokens(binding.pointer);
  if (step.condition) pointerTokens(step.condition.pointer);
  if (step.assertEquals !== undefined) {
    const valid = step.outputType === 'string' ? typeof step.assertEquals === 'string'
      : step.outputType === 'integer' ? Number.isSafeInteger(step.assertEquals)
        : step.outputType === 'boolean' ? typeof step.assertEquals === 'boolean' : false;
    if (!valid) fail('ASSERTION_TYPE', `assertEquals must match ${step.outputType}`);
  }
}

function validateDefinitionSemantics(definition) {
  if (!Number.isSafeInteger(definition.revision) || definition.revision < 1) fail('UNSAFE_REVISION', 'Revision must be a positive safe integer');
  const seen = new Set();
  for (const step of definition.steps) {
    validateStepPointers(step);
    if (seen.has(step.id)) fail('DUPLICATE_STEP_ID', `Duplicate step ID ${step.id}`);
    const prior = new Set(seen);
    for (const binding of step.bindings) {
      if (binding.source === 'stepResult') {
        pointerTokens(binding.pointer);
        if (!prior.has(binding.stepId)) fail('INVALID_REFERENCE', `Binding ${step.id}.${binding.target} must reference a preceding step`);
      }
    }
    const targets = new Set();
    for (const binding of step.bindings) {
      if (targets.has(binding.target)) fail('DUPLICATE_BINDING_TARGET', `Duplicate binding target ${step.id}.${binding.target}`);
      targets.add(binding.target);
    }
    if (step.condition) {
      pointerTokens(step.condition.pointer);
      if (!prior.has(step.condition.stepId)) fail('INVALID_REFERENCE', `Condition for ${step.id} must reference a preceding step`);
      const source = definition.steps.find(s => s.id === step.condition.stepId);
      if (source?.outputPointer && step.condition.pointer === '') fail('CONDITION_TYPE', 'Root pointer selects the complete structured result, which is not a scalar');
      const staticallyTyped = source && (step.condition.pointer === '' || step.condition.pointer === source.outputPointer);
      if (staticallyTyped && !scalarMatches(step.condition.equals, source.outputType)) fail('CONDITION_TYPE', `Condition value must match the prior result projection type ${source.outputType}`);
    }
    seen.add(step.id);
  }
}

function validateDefinition(definition) {
  validateRecord(definition);
  if (definition.kind !== 'workflow') fail('INVALID_DEFINITION', 'Expected a workflow definition');
  return definition;
}

function validateAuthorizationSemantics(record) {
  const allowedReasons = new Set(['unapproved', 'disconnected', 'schema_changed', 'policy_error']);
  const consistent = record.decision === 'allowed'
    ? record.reason === 'approved'
    : allowedReasons.has(record.reason);
  if (!consistent) fail('AUTHORIZATION_CONTRADICTION', `${record.decision} decision is inconsistent with reason ${record.reason}`);
  return record;
}

function validateAuthorization(record) {
  validateRecord(record);
  if (record.kind !== 'authorization') fail('INVALID_AUTHORIZATION', 'Expected an authorization record');
  return record;
}

function scalarMatches(value, type) {
  return type === 'integer' ? Number.isSafeInteger(value)
    : type === 'string' ? typeof value === 'string'
      : type === 'boolean' ? typeof value === 'boolean' : false;
}

const ROOT_SCHEMA_KEYS = new Set(['type', 'properties', 'required', 'additionalProperties', 'title', 'description']);
const PROPERTY_SCHEMA_KEYS = new Set(['type', 'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'title', 'description']);
const TYPES = new Set(['string', 'integer', 'number', 'boolean']);

function checkPrimitiveType(value, type, where) {
  const ok = type === 'string' ? typeof value === 'string'
    : type === 'integer' ? Number.isSafeInteger(value)
      : type === 'number' ? typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))
        : type === 'boolean' ? typeof value === 'boolean' : false;
  if (!ok) fail('ARGUMENT_TYPE', `${where} must be ${type}`);
}

function validateInputSchema(inputSchema) {
  inspectJson(inputSchema);
  if (!inputSchema || Array.isArray(inputSchema) || inputSchema.type !== 'object' || !inputSchema.properties || Array.isArray(inputSchema.properties) || typeof inputSchema.properties !== 'object') fail('UNSUPPORTED_INPUT_SCHEMA', 'Input schema must describe an object with named scalar properties');
  for (const key of Object.keys(inputSchema)) if (!ROOT_SCHEMA_KEYS.has(key)) fail('UNSUPPORTED_INPUT_SCHEMA', `Unsupported input schema keyword ${key}`);
  if (inputSchema.additionalProperties !== undefined && inputSchema.additionalProperties !== false) fail('UNSUPPORTED_INPUT_SCHEMA', 'additionalProperties must be false or omitted');
  const propertyNames = Object.keys(inputSchema.properties);
  for (const name of propertyNames) {
    if (BAD_KEYS.has(name)) fail('UNSAFE_KEY', `Prototype-related input property ${name}`);
    const property = inputSchema.properties[name];
    if (!property || Array.isArray(property) || typeof property !== 'object' || !TYPES.has(property.type)) fail('UNSUPPORTED_INPUT_SCHEMA', `Unsupported scalar input property ${name}`);
    for (const key of Object.keys(property)) if (!PROPERTY_SCHEMA_KEYS.has(key)) fail('UNSUPPORTED_INPUT_SCHEMA', `Unsupported constraint ${name}.${key}`);
    if (property.enum !== undefined && (!Array.isArray(property.enum) || property.enum.length === 0)) fail('UNSUPPORTED_INPUT_SCHEMA', `Invalid enum for ${name}`);
    if (property.const !== undefined) checkPrimitiveType(property.const, property.type, `${name}.const`);
    if (property.enum) for (const option of property.enum) checkPrimitiveType(option, property.type, `${name}.enum`);
    for (const keyword of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) {
      if (property[keyword] !== undefined && (typeof property[keyword] !== 'number' || !Number.isFinite(property[keyword]) || (property.type === 'integer' && !Number.isSafeInteger(property[keyword])) || (Number.isInteger(property[keyword]) && !Number.isSafeInteger(property[keyword])))) fail('UNSUPPORTED_INPUT_SCHEMA', `Invalid numeric bound ${name}.${keyword}`);
    }
    for (const keyword of ['minLength', 'maxLength']) {
      if (property[keyword] !== undefined && (!Number.isSafeInteger(property[keyword]) || property[keyword] < 0)) fail('UNSUPPORTED_INPUT_SCHEMA', `Invalid string bound ${name}.${keyword}`);
      if (property[keyword] !== undefined && property.type !== 'string') fail('UNSUPPORTED_INPUT_SCHEMA', `${keyword} only applies to string input`);
    }
    if (property.minLength !== undefined && property.maxLength !== undefined && property.minLength > property.maxLength) fail('UNSUPPORTED_INPUT_SCHEMA', `Inconsistent string bounds for ${name}`);
    if (property.minimum !== undefined && property.maximum !== undefined && property.minimum > property.maximum) fail('UNSUPPORTED_INPUT_SCHEMA', `Inconsistent numeric bounds for ${name}`);
  }
  if (inputSchema.required !== undefined && (!Array.isArray(inputSchema.required) || inputSchema.required.some(k => typeof k !== 'string' || !Object.hasOwn(inputSchema.properties, k)) || new Set(inputSchema.required).size !== inputSchema.required.length)) fail('UNSUPPORTED_INPUT_SCHEMA', 'required must contain unique declared properties');
  return inputSchema;
}

function validateInputArguments(inputSchema, args) {
  validateInputSchema(inputSchema);
  inspectJson(args);
  if (!args || Array.isArray(args) || typeof args !== 'object') fail('INVALID_ARGUMENTS', 'Arguments must be an object');
  const properties = inputSchema.properties;
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(properties, key)) fail('UNKNOWN_ARGUMENT', `Unknown argument ${key}`);
    const value = args[key]; const property = properties[key];
    checkPrimitiveType(value, property.type, key);
    if (property.enum && !property.enum.some(option => option === value)) fail('ARGUMENT_CONSTRAINT', `${key} is not an allowed enum value`);
    if (property.const !== undefined && property.const !== value) fail('ARGUMENT_CONSTRAINT', `${key} does not match const`);
    if (typeof value === 'number') {
      if (property.minimum !== undefined && value < property.minimum || property.maximum !== undefined && value > property.maximum || property.exclusiveMinimum !== undefined && value <= property.exclusiveMinimum || property.exclusiveMaximum !== undefined && value >= property.exclusiveMaximum) fail('ARGUMENT_CONSTRAINT', `${key} is outside its numeric bounds`);
    }
    const codePoints = typeof value === 'string' ? Array.from(value).length : 0;
    if (typeof value === 'string' && (property.minLength !== undefined && codePoints < property.minLength || property.maxLength !== undefined && codePoints > property.maxLength)) fail('ARGUMENT_CONSTRAINT', `${key} is outside its string length bounds`);
  }
  for (const key of inputSchema.required || []) if (!Object.hasOwn(args, key)) fail('MISSING_ARGUMENT', `Missing required argument ${key}`);
  return args;
}

function validateCapabilityReference(reference) {
  validateRecord(reference);
  if (reference.kind !== 'capability') fail('INVALID_CAPABILITY', 'Expected a capability reference');
  return reference;
}

function validateTrace(records) {
  if (!Array.isArray(records) || records.length > 1000) fail('INVALID_TRACE', 'Trace must be an array of at most 1000 records');
  inspectJson(records);
  records.forEach(validateRecord);
  const one = kind => records.filter(record => record.kind === kind);
  if (records.some(record => !['plan', 'run', 'attempt', 'authorization', 'result', 'event', 'receipt'].includes(record.kind))) fail('INVALID_TRACE', 'Unexpected record kind in trace');
  const plans = one('plan'); const runs = one('run');
  if (plans.length !== 1 || runs.length !== 1) fail('INVALID_TRACE', 'A trace must contain exactly one plan and one run');
  const plan = plans[0]; const run = runs[0];
  if (run.planId !== plan.planId) fail('TRACE_PLAN_MISMATCH', 'Run does not refer to the trace plan');
  const terminal = ['succeeded', 'denied', 'failed', 'cancelled'].includes(run.status);
  const stepIndex = new Map(plan.steps.map((step, i) => [step.id, i]));
  const attempts = one('attempt'); const attemptById = new Map(); const attemptByStep = new Map();
  for (const attempt of attempts) {
    if (attempt.runId !== run.runId || !stepIndex.has(attempt.stepId) || attemptById.has(attempt.attemptId) || attemptByStep.has(attempt.stepId)) fail('INVALID_TRACE_ATTEMPT', 'Attempt must uniquely refer to a planned step in this run');
    attemptById.set(attempt.attemptId, attempt); attemptByStep.set(attempt.stepId, attempt);
  }
  const receipts = new Map();
  const receiptIds = new Set();
  const identities = new Set([run.runId.toLowerCase()]);
  function unique(id) {
    const normalized = id.toLowerCase();
    if (identities.has(normalized)) fail('DUPLICATE_TRACE_ID', 'Trace identities must be unique');
    identities.add(normalized);
  }
  if (run.provenanceVersion) for (const attempt of attempts) unique(attempt.attemptId);
  for (const receipt of one('receipt')) {
    const attempt = attemptById.get(receipt.attemptId);
    if (!run.provenanceVersion || !attempt || receipt.runId !== run.runId ||
        receiptIds.has(receipt.receiptId) || receipts.has(receipt.attemptId) ||
        attempt.receiptId !== receipt.receiptId ||
        canonicalJson(receipt.capability) !== canonicalJson(plan.steps[stepIndex.get(attempt.stepId)].capability) ||
        receipt.source !== (plan.mode === 'simulation' ? 'simulation' : 'registry')) {
      fail('TRACE_RECEIPT_MISMATCH', 'Receipt must match its run, attempt, capability and execution mode');
    }
    unique(receipt.receiptId);
    if (receipt.source === 'registry') unique(receipt.journalId);
    receiptIds.add(receipt.receiptId);
    receipts.set(receipt.attemptId, receipt);
  }
  const results = new Map();
  const codes = {
    succeeded: ['ok'], denied: ['authorization_denied'],
    failed: ['invalid_input', 'invalid_result', 'transport_error', 'provider_error', 'indeterminate', 'disconnected'],
    cancelled: ['cancel_requested', 'indeterminate'],
    skipped: ['condition_false', 'upstream_failed', 'cancel_requested']
  };
  for (const result of one('result')) {
    const attempt = attemptById.get(result.attemptId);
    if (!attempt || results.has(result.attemptId) || result.status !== attempt.status || !codes[result.status]?.includes(result.code)) fail('TRACE_RESULT_MISMATCH', 'Result status or code contradicts its attempt');
    if (result.status === 'succeeded') {
      const step = plan.steps[stepIndex.get(attempt.stepId)];
      if (!Object.hasOwn(result, 'value') || !scalarMatches(result.value, step.outputType) || (Object.hasOwn(step, 'assertEquals') && result.value !== step.assertEquals)) fail('TRACE_RESULT_MISMATCH', 'Successful result must match the declared output and assertion');
    } else if (Object.hasOwn(result, 'value')) fail('TRACE_RESULT_MISMATCH', 'Only successful results may contain a value');
    results.set(result.attemptId, result);
  }
  const authByAttempt = new Map();
  for (const auth of one('authorization')) {
    if (!attemptById.has(auth.attemptId) || authByAttempt.has(auth.attemptId)) fail('TRACE_AUTH_MISMATCH', 'Authorization must refer to one unique attempt');
    authByAttempt.set(auth.attemptId, auth);
  }
  for (const attempt of attempts) {
    const auth = authByAttempt.get(attempt.attemptId); const result = results.get(attempt.attemptId);
    const receipt = receipts.get(attempt.attemptId);
    if (run.provenanceVersion) {
      if (attempt.journalId || (!!attempt.receiptId !== !!receipt)) fail('TRACE_RECEIPT_MISMATCH', 'Provenance attempts require explicit receipts');
      if (receipt) {
        const expected = result?.code === 'indeterminate' ? ['indeterminate']
          : result?.code === 'provider_error' ? ['tool_error']
          : result?.code === 'transport_error' ? ['failed', 'tool_error']
            : result?.code === 'ok' || result?.code === 'invalid_result' ? ['success'] : [];
        if (!expected.includes(receipt.outcome)) fail('TRACE_RECEIPT_MISMATCH', 'Receipt outcome contradicts step result');
      }
      const requiresReceipt = attempt.status === 'succeeded' ||
        ['invalid_result', 'transport_error', 'provider_error'].includes(result?.code) ||
        (result?.code === 'indeterminate' && plan.mode === 'simulation');
      if (requiresReceipt && !receipt) {
        fail('TRACE_RECEIPT_MISMATCH', 'Dispatched attempt requires a receipt');
      }
    } else if (attempt.receiptId || receipt) fail('TRACE_RECEIPT_MISMATCH', 'Receipt requires provenance version');
    if (attempt.status === 'skipped' && (auth || attempt.journalId || attempt.receiptId)) fail('TRACE_AUTH_MISMATCH', 'Skipped steps cannot be authorized or dispatched');
    if (attempt.status === 'denied' && (auth?.decision !== 'denied' || attempt.journalId)) fail('TRACE_AUTH_MISMATCH', 'Denied attempt requires denied authorization and no journal');
    if (auth?.decision === 'denied' && attempt.status !== 'denied') fail('TRACE_AUTH_MISMATCH', 'Denied authorization must produce a denied attempt');
    const dispatched = attempt.status === 'succeeded' || !!attempt.journalId || !!attempt.receiptId || (attempt.status === 'failed' && ['invalid_result', 'transport_error', 'indeterminate'].includes(result?.code));
    // A live indeterminate result can lack a journal receipt. It makes no claim
    // of provider completion; durable reservation metadata is kept separately.
    const uncertainLive = plan.mode === 'live' && run.provenanceVersion && result?.code === 'indeterminate';
    if (dispatched && (auth?.decision !== 'allowed' ||
        (!uncertainLive && !(run.provenanceVersion ? attempt.receiptId : attempt.journalId)))) {
      fail('TRACE_AUTH_MISMATCH', 'Dispatched attempts require allowed authorization and a receipt');
    }
    if (result?.code === 'provider_error' && plan.mode !== 'live') fail('TRACE_RESULT_MISMATCH', 'Provider errors require a live registry receipt');
    if (attempt.status !== 'running' && !result) fail('TRACE_RESULT_MISMATCH', 'Terminal attempt requires a result');
  }
  const events = one('event').sort((a, b) => a.sequence - b.sequence);
  const eventIds = new Set();
  events.forEach((event, i) => {
    if (event.runId !== run.runId || event.sequence !== i + 1 || eventIds.has(event.eventId)) fail('INVALID_TRACE_EVENT', 'Events must have unique IDs and contiguous sequence numbers for this run');
    eventIds.add(event.eventId);
    if (run.provenanceVersion) unique(event.eventId);
  });
  if (run.status === 'queued') {
    if (events.length || attempts.length || authByAttempt.size || results.size || run.cancelRequested) fail('TRACE_RUN_MISMATCH', 'Queued run must have no lifecycle activity');
    return records;
  }
  if (!events.length || events[0].type !== 'run_started' || events[0].status !== 'running') fail('INCOMPLETE_TRACE', 'Run must start with run_started');
  let cursor = 0; let active = null; let cancelled = false; let halted = false; let finished = false;
  const seenAttempts = new Set(); const seenAuth = new Set();
  function conditionMatches(step) {
    if (!step.condition) return true;
    const source = attemptByStep.get(step.condition.stepId);
    const result = source && results.get(source.attemptId);
    if (source?.status !== 'succeeded' || !result || !Object.hasOwn(result, 'value')) return 'unavailable';
    // Structured pointer values are transient and intentionally absent from provenance.
    // The coordinator validates them before dispatch. Trace validation can verify the
    // projected scalar when the pointer matches the source outputPointer.
    if (step.condition.pointer === '' || step.condition.pointer === plan.steps[stepIndex.get(step.condition.stepId)].outputPointer) {
      return result.value === step.condition.equals;
    }
    return 'unobserved';
  }
  for (const event of events) {
    if (!run.provenanceVersion && (event.receiptId || event.durationMs !== undefined)) fail('TRACE_EVENT_MISMATCH', 'Provenance fields require a versioned run');
    const linked = ['step_started', 'authorization', 'step_finished'].includes(event.type);
    if (!linked && (event.attemptId || event.stepId || event.journalId || event.receiptId)) fail('TRACE_EVENT_MISMATCH', 'Run-level event cannot reference an attempt');
    if (finished) fail('TRACE_EVENT_MISMATCH', 'No events may follow run_finished');
    if (run.provenanceVersion && !linked && event.type !== 'run_finished' && event.durationMs !== undefined) fail('TRACE_EVENT_MISMATCH', 'Unexpected duration');
    if (run.provenanceVersion && event.type === 'run_finished' && event.durationMs === undefined) fail('TRACE_EVENT_MISMATCH', 'Terminal duration is required');
    if (event.type === 'run_started') {
      if (event !== events[0]) fail('TRACE_EVENT_MISMATCH', 'Duplicate run_started');
    } else if (event.type === 'cancel_requested') {
      if (cancelled || !run.cancelRequested || event.status !== 'cancel_requested') fail('TRACE_RUN_MISMATCH', 'Invalid cancellation event');
      cancelled = true;
    } else if (event.type === 'run_finished') {
      if (event.status !== run.status) fail('TRACE_RUN_MISMATCH', 'Run-finished event contradicts run status');
      if (!terminal || active || cursor !== plan.steps.length) fail('INCOMPLETE_TRACE', 'Run cannot finish before all steps finish');
      finished = true;
    } else if (linked) {
      const attempt = attemptById.get(event.attemptId);
      if (run.provenanceVersion) {
        const receipt = receipts.get(event.attemptId);
        if (event.journalId || (event.type !== 'step_finished' && (event.receiptId || event.durationMs !== undefined)) ||
            (event.type === 'step_finished' && (event.receiptId !== receipt?.receiptId || event.durationMs !== receipt?.durationMs))) {
          fail('TRACE_RECEIPT_MISMATCH', 'Event receipt and duration must match the completed invocation');
        }
      }
      if (!attempt || event.stepId !== attempt.stepId || stepIndex.get(attempt.stepId) !== cursor) fail('TRACE_EVENT_MISMATCH', 'Step events must follow plan order and reference their attempt');
      if (event.type === 'step_started') {
        if (active || seenAttempts.has(attempt.attemptId) || cancelled || halted || attempt.status === 'skipped' || event.status !== 'running' || event.journalId) fail('TRACE_EVENT_MISMATCH', 'Invalid step start');
        const match = conditionMatches(plan.steps[cursor]);
        if (match === false || (match === 'unavailable' &&
            (attempt.status !== 'failed' || results.get(attempt.attemptId)?.code !== 'invalid_input' ||
             authByAttempt.has(attempt.attemptId) || attempt.receiptId || attempt.journalId))) {
          fail('TRACE_RUN_MISMATCH', 'A step requires a successful matching prerequisite');
        }
        active = attempt.attemptId; seenAttempts.add(active);
      } else if (event.type === 'authorization') {
        const auth = authByAttempt.get(attempt.attemptId);
        if (active !== attempt.attemptId || seenAuth.has(active) || !auth || event.status !== auth.decision || event.journalId || cancelled) fail('TRACE_AUTH_MISMATCH', 'Authorization event must precede dispatch for the active step');
        seenAuth.add(active);
      } else {
        if (event.status !== attempt.status || attempt.status === 'running' || event.journalId !== attempt.journalId) fail('TRACE_EVENT_MISMATCH', 'Step finish must match attempt status and journal');
        if (attempt.status === 'skipped') {
          if (active || seenAttempts.has(attempt.attemptId)) fail('TRACE_EVENT_MISMATCH', 'Skipped step cannot be active');
          const code = results.get(attempt.attemptId)?.code;
          const conditionMatch = plan.steps[cursor].condition ? conditionMatches(plan.steps[cursor]) : null;
          const structuredConditionUnverifiable = conditionMatch === 'unobserved';
          if ((cancelled && code !== 'cancel_requested') || (code === 'condition_false' &&
              (!plan.steps[cursor].condition || halted || conditionMatch !== false && !structuredConditionUnverifiable)) ||
              (code === 'upstream_failed' && !halted) || (code === 'cancel_requested' && !cancelled)) fail('TRACE_RUN_MISMATCH', 'Skip reason does not match lifecycle');
          seenAttempts.add(attempt.attemptId);
        } else {
          if (active !== attempt.attemptId) fail('TRACE_EVENT_MISMATCH', 'Step finish requires a preceding start');
          if (attempt.status === 'cancelled' && !cancelled) fail('TRACE_RUN_MISMATCH', 'Cancelled attempt requires a preceding cancellation request');
          if (authByAttempt.has(active) !== seenAuth.has(active)) fail('TRACE_AUTH_MISMATCH', 'Authorization record requires a matching event');
          active = null;
        }
        if (['failed', 'denied', 'cancelled'].includes(attempt.status)) halted = true;
        cursor++;
      }
    }
  }
  if (run.cancelRequested !== cancelled || (run.status === 'cancelled' && !cancelled) || (terminal && run.status !== 'cancelled' && cancelled)) fail('TRACE_RUN_MISMATCH', 'Cancellation state and events disagree');
  if (terminal && (!finished || cursor !== plan.steps.length || active)) fail('INCOMPLETE_TRACE', 'Terminal run requires a final event and every step outcome');
  if (attempts.some(a => !seenAttempts.has(a.attemptId))) fail('INCOMPLETE_TRACE', 'Attempt lacks a lifecycle event');
  if (authByAttempt.size !== seenAuth.size) fail('TRACE_AUTH_MISMATCH', 'Authorization lacks a lifecycle event');
  const statuses = attempts.map(a => a.status);
  if (run.status === 'succeeded' && statuses.some(s => !['succeeded', 'skipped'].includes(s))) fail('TRACE_RUN_MISMATCH', 'Succeeded run has an unsuccessful attempt');
  if (run.status === 'denied' && !statuses.includes('denied')) fail('TRACE_RUN_MISMATCH', 'Denied run has no denied attempt');
  if (run.status === 'failed' && !statuses.includes('failed')) fail('TRACE_RUN_MISMATCH', 'Failed run has no failed attempt');
  if (run.status === 'running' && finished) fail('TRACE_RUN_MISMATCH', 'Running run cannot be finished');
  return records;
}

module.exports = {
  ContractError, SAFE_INTEGER, PROVIDER_ID, PLAN_NAMESPACE, canonicalJson, uuidV5, expectedPlanId, pointerTokens,
  validateRecord, validateDefinition, validateAuthorization,
  validateInputSchema, validateInputArguments, validateCapabilityReference, validateTrace
};
