'use strict';

const { createHash } = require('node:crypto');
const { canonicalJson } = require('../../bridge/orchestration/contracts.cjs');
const { createPlan } = require('../../bridge/orchestration/planner.cjs');

const schemas = {
  system_status: { type: 'object', properties: {}, required: [], additionalProperties: false },
  add: {
    type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer' } },
    required: ['a', 'b'], additionalProperties: false
  }
};
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const uuid = n => '00000000-0000-5000-8000-' + String(n).padStart(12, '0');
function ids() { let n = 0; return () => uuid(++n); }
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
class ManualClock {
  time = Date.parse('2026-12-17T19:00:00Z');
  timers = new Map();
  next = 0;
  now = () => this.time;
  setTimeout = (fn, ms) => {
    const id = ++this.next;
    this.timers.set(id, { fn, at: this.time + ms });
    return id;
  };
  clearTimeout = id => this.timers.delete(id);
  advance(ms) {
    this.time += ms;
    for (const [id, timer] of [...this.timers].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at <= this.time && this.timers.delete(id)) timer.fn();
    }
  }
}
function workflow() {
  const capability = toolName => ({
    kind: 'capability', schemaVersion: 1, providerId: 'python-example',
    toolName, schemaDigest: digest(schemas[toolName])
  });
  return {
    kind: 'workflow', schemaVersion: 1, id: 'status-sum', revision: 1, name: 'Status and sum',
    steps: [
      {
        kind: 'step', schemaVersion: 1, id: 'status', capability: capability('system_status'),
        bindings: [], outputType: 'string', assertEquals: 'Online'
      },
      {
        kind: 'step', schemaVersion: 1, id: 'sum', capability: capability('add'),
        bindings: [
          { kind: 'binding', schemaVersion: 1, target: 'a', source: 'literal', value: 19 },
          { kind: 'binding', schemaVersion: 1, target: 'b', source: 'literal', value: 23 }
        ],
        condition: { kind: 'condition', schemaVersion: 1, stepId: 'status', pointer: '', equals: 'Online' },
        outputType: 'integer', assertEquals: 42
      }
    ]
  };
}
function plan(definition = workflow(), mode = 'simulation') {
  const capabilities = Object.entries(schemas).map(([toolName, inputSchema]) => ({
    providerId: 'python-example', toolName, inputSchema,
    enabled: true, connected: true, approved: true, readOnlyHint: true
  }));
  return createPlan(definition, { capabilities, mode }).plan;
}
function gateway(hooks = {}) {
  const calls = [];
  return {
    mode: 'simulation', calls,
    authorize(request) {
      calls.push(['authorize', request.stepId]);
      if (hooks.authorize) return hooks.authorize(request);
      return { decision: 'allowed', reason: 'approved', policyVersion: 'synthetic-v1' };
    },
    describe(capability) {
      if (hooks.describe) return hooks.describe(capability);
      return schemas[capability.toolName] || null;
    },
    invoke(request) {
      calls.push(['invoke', request.stepId, structuredClone(request.args)]);
      if (hooks.invoke) return hooks.invoke(request);
      return request.capability.toolName === 'system_status' ? 'Online' : request.args.a + request.args.b;
    }
  };
}

module.exports = { schemas, uuid, ids, deferred, ManualClock, workflow, plan, gateway };
