'use strict';

const { types } = require('node:util');
const { ContractError, canonicalJson, validateInputSchema, validateInputArguments, pointerTokens } = require('./contracts.cjs');

const fail = (code, message) => { throw new ContractError(code, message); };
const scalarType = value => Number.isSafeInteger(value) ? 'integer'
  : typeof value === 'number' && Number.isFinite(value) ? 'number'
    : typeof value === 'string' ? 'string'
    : typeof value === 'boolean' ? 'boolean' : null;

function plainSnapshot(value, label = 'value') {
  let json;
  try { json = canonicalJson(value); }
  catch (error) { fail(error.code || 'INVALID_DATA', `${label} is not bounded plain JSON data`); }
  if (Buffer.byteLength(json, 'utf8') > 262144) fail('RESULT_TOO_LARGE', `${label} exceeds the 256 KiB normalization limit`);
  return JSON.parse(json);
}

function resolvePointer(document, pointer) {
  const tokens = pointerTokens(pointer);
  // Treat standalone callers and gateway-originated values alike as untrusted.
  // Snapshotting rejects accessors and proxies without evaluating them.
  let current = plainSnapshot(document, 'Pointer source');
  for (const token of tokens) {
    if (current === null || typeof current !== 'object') fail('BINDING_MISSING', `Pointer ${pointer} traverses a scalar value`);
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(token) || Number(token) >= current.length) fail('BINDING_MISSING', `Pointer ${pointer} does not identify an array item`);
      current = current[Number(token)];
    } else {
      if (!Object.hasOwn(current, token)) fail('BINDING_MISSING', `Pointer ${pointer} does not identify a value`);
      const descriptor = Object.getOwnPropertyDescriptor(current, token);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail('UNSAFE_RESULT', `Pointer ${pointer} identifies a non-data property`);
      current = descriptor.value;
    }
  }
  return current;
}

function checkCancelled(isCancelled) {
  if (isCancelled?.()) fail('CANCELLED_DURING_MAPPING', 'Cancellation was requested while resolving capability arguments');
}

function dataOptions(options) {
  if (!options || typeof options !== 'object' || types.isProxy(options) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(options)) || Object.getOwnPropertySymbols(options).length) {
    fail('INVALID_DATA', 'Binding options must be a plain data object');
  }
  const result = Object.create(null);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(options))) {
    if (!['step', 'inputSchema', 'priorResults', 'isCancelled'].includes(key) ||
        !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      fail('INVALID_DATA', 'Binding options must contain only supported data properties');
    }
    result[key] = descriptor.value;
  }
  return result;
}

function resolveArguments(options) {
  const data = dataOptions(options);
  const { priorResults, isCancelled = () => false } = data;
  const inputSchema = plainSnapshot(data.inputSchema, 'Input schema');
  const step = plainSnapshot(data.step, 'Step');
  if (!step || !Array.isArray(step.bindings) || !types.isMap(priorResults) ||
      types.isProxy(priorResults) || typeof isCancelled !== 'function') {
    fail('INVALID_DATA', 'Expected step bindings, a result Map and a cancellation callback');
  }
  validateInputSchema(inputSchema);
  const args = Object.create(null);
  for (const binding of step.bindings) {
    checkCancelled(isCancelled);
    let value;
    if (binding.source === 'literal') value = binding.value;
    else {
      if (binding.source !== 'stepResult') fail('INVALID_DATA', 'Unsupported binding source');
      if (!Map.prototype.has.call(priorResults, binding.stepId)) fail('BINDING_MISSING', `Step ${binding.stepId} has no successful normalized result`);
      value = resolvePointer(Map.prototype.get.call(priorResults, binding.stepId), binding.pointer);
    }
    const expected = inputSchema.properties[binding.target];
    if (!expected) fail('UNKNOWN_ARGUMENT', `Argument ${binding.target} is not declared by the capability`);
    const actualType = scalarType(value);
    if (!actualType || actualType !== expected.type && !(actualType === 'integer' && expected.type === 'number')) {
      fail('BINDING_TYPE', `Argument ${binding.target} requires ${expected.type}`);
    }
    // Run each mapped scalar against the exact supported schema constraints.
    validateInputArguments({ type: 'object', properties: { [binding.target]: expected }, required: [binding.target], additionalProperties: false }, { [binding.target]: value });
    args[binding.target] = value;
  }
  checkCancelled(isCancelled);
  validateInputArguments(inputSchema, args);
  return Object.freeze(JSON.parse(canonicalJson(args)));
}

function normalizeResult(raw, step) {
  step = plainSnapshot(step, 'Result step');
  if (!step || !['string', 'integer', 'boolean'].includes(step.outputType)) fail('INVALID_DATA', 'Invalid result step');
  const normalized = plainSnapshot(raw, 'Synthetic capability result');
  let value;
  if (normalized !== null && typeof normalized === 'object') {
    if (step.outputPointer === undefined || step.outputPointer === '') fail('INVALID_RESULT', 'Structured results require an explicit scalar outputPointer');
    value = resolvePointer(normalized, step.outputPointer);
  } else {
    if (step.outputPointer !== undefined && step.outputPointer !== '') fail('INVALID_RESULT', 'Scalar results cannot be traversed by outputPointer');
    value = normalized;
  }
  if (scalarType(value) !== step.outputType) fail('INVALID_RESULT', `Normalized result must be a ${step.outputType}`);
  if (typeof value === 'string' && Array.from(value).length > 4096) fail('INVALID_RESULT', 'Normalized string result exceeds 4096 code points');
  return { normalized, value };
}

module.exports = { resolveArguments, resolvePointer, normalizeResult, plainSnapshot };
