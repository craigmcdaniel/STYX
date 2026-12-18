'use strict';

const {
  ContractError, canonicalJson, validateDefinition, validateRecord,
  validateInputSchema, validateInputArguments, expectedPlanId, uuidV5, PLAN_NAMESPACE
} = require('./contracts.cjs');

function sha256(value) { return require('node:crypto').createHash('sha256').update(value, 'utf8').digest('hex'); }
// Mirrors the registry's existing Python Example invocation allowlist.
const LIVE_PYTHON_TOOLS = new Set(['add', 'system_status']);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function capabilityIndex(capabilities) {
  if (!Array.isArray(capabilities)) throw new ContractError('INVALID_CATALOG', 'Capabilities must be an array of discovery descriptors');
  const index = new Map();
  for (const item of capabilities) {
    if (!item || typeof item !== 'object' || typeof item.providerId !== 'string' || typeof item.toolName !== 'string') throw new ContractError('INVALID_CATALOG', 'Each capability requires providerId and toolName');
    const key = `${item.providerId}\u0000${item.toolName}`;
    if (index.has(key)) throw new ContractError('DUPLICATE_CAPABILITY', `Duplicate discovered capability ${item.providerId}/${item.toolName}`);
    index.set(key, item);
  }
  return index;
}

function expectResolved(workflow, capabilities) {
  const index = capabilityIndex(capabilities);
  const resolved = new Map();
  for (const step of workflow.steps) {
    const ref = step.capability;
    const item = index.get(`${ref.providerId}\u0000${ref.toolName}`);
    if (!item) throw new ContractError('CAPABILITY_UNAVAILABLE', `Capability ${ref.providerId}/${ref.toolName} is not present in the supplied discovery snapshot`);
    validateInputSchema(item.inputSchema);
    const actualDigest = sha256(canonicalJson(item.inputSchema));
    if (actualDigest !== ref.schemaDigest) throw new ContractError('SCHEMA_CHANGED', `Input schema changed for ${ref.providerId}/${ref.toolName}`);
    resolved.set(step.id, item);
  }
  return resolved;
}

function compatible(sourceType, targetType) {
  return sourceType === targetType || sourceType === 'integer' && targetType === 'number';
}

function stepArguments(step, allSteps, resolved, issues) {
  const descriptor = resolved.get(step.id);
  const args = Object.create(null);
  const dynamic = [];
  for (const binding of step.bindings) {
    if (binding.source === 'literal') args[binding.target] = binding.value;
    else {
      dynamic.push(binding);
      const source = allSteps.find(s => s.id === binding.stepId);
      const targetSchema = descriptor.inputSchema.properties[binding.target];
      if (binding.pointer === '' && source?.outputPointer) {
        throw new ContractError('BINDING_TYPE', 'Root pointer selects a structured result, which cannot bind to a scalar');
      }
      if (binding.pointer === '' && source && !source.outputPointer && targetSchema && !compatible(source.outputType, targetSchema.type)) {
        throw new ContractError('BINDING_TYPE', `Result from ${binding.stepId} cannot bind to ${step.id}.${binding.target}`);
      }
      // Dynamic values are type-checked against the discovered schema immediately before dispatch.
    }
  }
  for (const key of descriptor.inputSchema.required || []) {
    if (!Object.hasOwn(args, key) && !dynamic.some(b => b.target === key)) throw new ContractError('MISSING_ARGUMENT', `Step ${step.id} does not bind required argument ${key}`);
  }
  for (const binding of step.bindings) if (!Object.hasOwn(descriptor.inputSchema.properties, binding.target)) throw new ContractError('UNKNOWN_ARGUMENT', `Step ${step.id} binds undeclared argument ${binding.target}`);
  const dynamicTargets = new Set(dynamic.map(binding => binding.target));
  const staticSchema = {
    ...descriptor.inputSchema,
    required: (descriptor.inputSchema.required || []).filter(key => !dynamicTargets.has(key))
  };
  validateInputArguments(staticSchema, args);
  // Pointer target types and values are checked against normalized runtime results.
}

function prepare(workflow, capabilities) {
  validateDefinition(workflow);
  const resolved = expectResolved(workflow, capabilities);
  const issues = [];
  for (const step of workflow.steps) stepArguments(step, workflow.steps, resolved, issues);
  return { resolved, issues };
}

function createPlan(workflow, { capabilities, mode = 'simulation' } = {}) {
  if (!['simulation', 'live'].includes(mode)) throw new ContractError('INVALID_MODE', 'Plan mode must be simulation or live');
  const { issues } = prepare(workflow, capabilities);
  const canonicalDefinition = canonicalJson(workflow);
  const definitionDigest = sha256(canonicalDefinition);
  const plan = {
    kind: 'plan', schemaVersion: 1,
    planId: expectedPlanId(definitionDigest, mode),
    workflowId: workflow.id,
    workflowName: workflow.name,
    revision: workflow.revision,
    definitionDigest,
    mode,
    steps: JSON.parse(canonicalJson(workflow.steps))
  };
  validateRecord(plan);
  deepFreeze(plan);
  return { plan, diagnostics: Object.freeze(issues.map(Object.freeze)) };
}

function assessExecutability(workflow, { capabilities } = {}) {
  validateDefinition(workflow);
  const issues = [];
  let resolved;
  try {
    const prepared = prepare(workflow, capabilities);
    resolved = prepared.resolved;
    issues.push(...prepared.issues);
  } catch (error) {
    if (!(error instanceof ContractError)) throw error;
    issues.push({ code: error.code, message: error.message });
    return { validDefinition: true, executable: false, issues };
  }
  for (const step of workflow.steps) {
    const item = resolved.get(step.id);
    if (item.enabled !== true) issues.push({ code: 'PROVIDER_DISABLED', stepId: step.id, message: 'Provider is not enabled' });
    if (item.connected !== true) issues.push({ code: 'PROVIDER_DISCONNECTED', stepId: step.id, message: 'Provider is not connected' });
    if (item.approved !== true) issues.push({ code: 'TOOL_NOT_APPROVED', stepId: step.id, message: 'Discovery does not authorize invocation' });
    if (item.readOnlyHint !== true) issues.push({ code: 'TOOL_NOT_READ_ONLY', stepId: step.id, message: 'The current invocation path requires readOnlyHint true' });
    if (item.providerId !== 'python-example') issues.push({ code: 'POLICY_RESTRICTED', stepId: step.id, message: 'Current registry execution policy permits only Python Example tools' });
    if (item.providerId === 'python-example' && !LIVE_PYTHON_TOOLS.has(item.toolName)) issues.push({ code: 'TOOL_NOT_ALLOWLISTED', stepId: step.id, message: 'Tool is outside the existing Python Example allowlist' });
    if (Object.values(item.inputSchema.properties).some(property => !['integer', 'string'].includes(property.type))) {
      issues.push({ code: 'LIVE_SCHEMA_UNSUPPORTED', stepId: step.id, message: 'Current MCP invocation adapter supports only integer and string input properties' });
    }
  }
  return { validDefinition: true, executable: issues.length === 0, issues };
}

module.exports = { PLAN_NAMESPACE, uuidV5, createPlan, assessExecutability };
