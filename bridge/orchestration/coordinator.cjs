'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { types } = require('node:util');
const {
  ContractError, canonicalJson, uuidV5, validateRecord, validateAuthorization,
  validateTrace
} = require('./contracts.cjs');
const { MemoryRunStore } = require('./memory-store.cjs');
const { RunEvents, eventPage, elapsedMs, monotonicNow } = require('./events.cjs');
const { resolveArguments, resolvePointer, normalizeResult } = require('./bindings.cjs');
const { isRestrictedCoordinatorAdapter } = require('./restricted-adapter.cjs');

const systemClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id)
};
const terminal = status => ['succeeded', 'denied', 'failed', 'cancelled'].includes(status);
const copy = value => structuredClone(value);
const digest = value => createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
function reject(code, message) { throw new ContractError(code, message); }
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
// Internal API. The caller supplies a synthetic gateway, never a registry or transport.
class SequentialCoordinator {
  #gateway;
  #clock;
  #id;
  #timeout;
  #store;
  #eventLimit;
  #active = null;
  #starting = false;

  constructor({ gateway, clock = systemClock, idFactory = randomUUID, timeoutMs = 30000, completedLimit = 50, eventLimit = 256 } = {}) {
    if (!gateway || !(gateway.mode === 'simulation' || isRestrictedCoordinatorAdapter(gateway)) ||
      !['authorize', 'describe', 'invoke'].every(key => typeof gateway[key] === 'function')) {
      reject('INVALID_GATEWAY', 'A synthetic gateway or restricted registry adapter is required');
    }
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
      reject('INVALID_TIMEOUT', 'Timeout must fit a positive timer interval');
    }
    this.#gateway = gateway;
    this.#clock = clock;
    this.#id = idFactory;
    this.#timeout = timeoutMs;
    this.#store = new MemoryRunStore({ completedLimit });
    new RunEvents(eventLimit); // Validate retention configuration at construction.
    this.#eventLimit = eventLimit;
  }

  #at() { return new Date(this.#clock.now()).toISOString(); }
  #mono() { return this.#clock.monotonic ? this.#clock.monotonic() : monotonicNow(); }

  #allocate(count) {
    const identifiers = [];
    const seen = new Set();
    this.#starting = true;
    try {
      for (let i = 0; i < count; i++) {
        let id;
        try { id = this.#id(); } catch { reject('INVALID_GENERATED_ID', 'Identifier factory failed'); }
        if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
          reject('INVALID_GENERATED_ID', 'Identifier factory must return a UUID');
        }
        id = id.toLowerCase();
        if (seen.has(id) || this.#store.hasIdentifier(id)) reject('DUPLICATE_GENERATED_ID', 'Identifier is already reserved');
        seen.add(id);
        identifiers.push(id);
      }
      return identifiers;
    } finally { this.#starting = false; }
  }

  #next(state) {
    const id = state.identifiers.shift();
    if (!id) reject('IDENTIFIER_EXHAUSTED', 'Reserved identifiers exhausted');
    return id;
  }

  start(inputPlan, { idempotencyKey } = {}) {
    // Snapshot before validation so subsequent caller mutation cannot affect dispatch.
    const plan = freeze(JSON.parse(canonicalJson(inputPlan)));
    validateRecord(plan);
    if (plan.kind !== 'plan' || plan.mode !== this.#gateway.mode) reject('UNSUPPORTED_MODE', 'Plan and gateway execution modes must match');
    if (typeof idempotencyKey !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(idempotencyKey)) {
      reject('INVALID_IDEMPOTENCY_KEY', 'An ASCII idempotency key of 1 to 128 characters is required');
    }
    const prior = this.#store.lookupKey(idempotencyKey);
    if (prior) {
      if (prior.planId !== plan.planId) reject('IDEMPOTENCY_CONFLICT', 'Key already identifies a different plan');
      return this.#store.get(prior.runId);
    }
    if (this.#active || this.#starting) reject('COORDINATOR_BUSY', 'Another workflow is active');
    const revisionDigest = this.#store.lookupRevision(plan.workflowId, plan.revision);
    if (revisionDigest && revisionDigest !== plan.definitionDigest) reject('REVISION_CONFLICT', 'A retained workflow revision has different content');
    // A live key has a stable ledger-keyed identity across process restarts.
    // Existing durable attempts cannot be replayed into transient workflow values.
    const liveRunId = this.#gateway.mode === 'live' ? this.#gateway.runIdentity(idempotencyKey) : null;
    if (liveRunId && this.#gateway.hasRun(liveRunId))
      reject('DURABLE_RUN_REPLAY', 'This workflow key has durable invocation records; inspect or reconcile them before starting a new run');
    // Reserve the maximum number of IDs before any run becomes visible.
    const identifiers = this.#allocate(5 * plan.steps.length + 4);
    const runId = liveRunId || identifiers[0];
    const attemptIds = liveRunId ? plan.steps.map((_,i)=>uuidV5(runId,'step-attempt:'+(i+1))) : null;
    const reservedIdentifiers = liveRunId ? [...identifiers,runId,...attemptIds] : identifiers;
    if (new Set(reservedIdentifiers).size!==reservedIdentifiers.length ||
        reservedIdentifiers.some(id=>this.#store.hasIdentifier(id)))
      reject('DUPLICATE_GENERATED_ID', 'Workflow identity conflicts with a retained identifier');
    const run = {
      kind: 'run', schemaVersion: 1, runId, planId: plan.planId,
      status: 'queued', cancelRequested: false, provenanceVersion: 1
    };
    validateRecord(run);
    const state = { plan, run, identifiers: identifiers.slice(1), attemptIds, dispatchMayHaveOccurred: false, attempts: [], authorizations: [], results: [], receipts: [], invocations: [], history: new RunEvents(this.#eventLimit), values: new Map(), cancel: false };
    this.#store.create(idempotencyKey, plan.planId, this.#snapshot(state), {
      workflowId: plan.workflowId, revision: plan.revision, digest: plan.definitionDigest
    }, reservedIdentifiers);
    const active = { state, promise: null };
    this.#active = active;
    // Reserve the slot and key before yielding to any gateway code.
    active.promise = Promise.resolve().then(() => this.#execute(state)).catch(() => this.#recover(state, runId)).finally(() => {
      if (this.#active === active) this.#active = null;
      state.values.clear();
    });
    // The caller may choose to poll instead of waiting.
    active.promise.catch(() => {});
    return this.#store.get(run.runId);
  }

  get(runId) { return this.#store.get(runId); }

  getEvents(runId, after = 0) {
    const snapshot = this.#store.get(runId);
    if (!snapshot) reject('RUN_NOT_FOUND', 'Run is no longer retained');
    if (snapshot.fault) {
      const latestSequence = snapshot.eventWindow.latestSequence;
      if (!Number.isSafeInteger(after) || after < 0 || after > latestSequence) {
        reject('INVALID_CURSOR', 'Event cursor must be within the last published sequence');
      }
      return {
        events: [], firstAvailableSequence: null, latestSequence,
        gap: after < latestSequence ? { from: after + 1, to: latestSequence } : null,
        cursorInvalidated: true, fault: snapshot.fault
      };
    }
    return eventPage(snapshot.events, snapshot.eventWindow.latestSequence, after);
  }

  wait(runId) {
    if (this.#active?.state.run.runId === runId) return this.#active.promise.then(copy);
    const snapshot = this.#store.get(runId);
    if (!snapshot) return Promise.reject(new ContractError('RUN_NOT_FOUND', 'Run is no longer retained'));
    return Promise.resolve(snapshot);
  }

  cancel(runId) {
    const state = this.#active?.state;
    if (!state || state.run.runId !== runId || terminal(state.run.status)) {
      const snapshot = this.#store.get(runId);
      if (!snapshot) reject('RUN_NOT_FOUND', 'Run is no longer retained');
      return snapshot;
    }
    if (!state.cancel) {
      state.cancel = true;
      state.run.cancelRequested = true;
      state.controller?.abort();
      // A queued cancellation is emitted immediately after run_started.
      try {
        if (state.run.status === 'running') this.#event(state, 'cancel_requested', 'cancel_requested');
        else this.#publish(state);
      } catch { state.internalFailure = true; }
    }
    return this.#store.get(runId);
  }

  #snapshot(state) {
    // Successful values are transient and never retained in run metadata.
    const { events, ...eventWindow } = state.history.page();
    return copy({
      run: state.run, attempts: state.attempts, authorizations: state.authorizations,
      results: state.results.map(({ value, ...metadata }) => metadata), receipts: state.receipts,
      events, eventWindow, ...(this.#gateway.mode === 'live' ? { invocations: state.invocations } : {})
    });
  }

  #publish(state) { this.#store.update(this.#snapshot(state)); }

  #recover(state, runId) {
    // Quarantine incomplete traces but preserve the last sequence already published.
    const lastPublishedSequence = this.#store.get(runId)?.eventWindow.latestSequence ?? 0;
    const run = {
      kind: 'run', schemaVersion: 1, runId, planId: state.plan.planId,
      status: 'failed', cancelRequested: state.cancel, provenanceVersion: 1, finishedAt: new Date().toISOString()
    };
    validateRecord(run);
    const snapshot = {
      run, attempts: [], authorizations: [], results: [], receipts: [], events: [],
      eventWindow: {
        firstAvailableSequence: null, latestSequence: lastPublishedSequence,
        gap: lastPublishedSequence ? { from: 1, to: lastPublishedSequence } : null,
        cursorInvalidated: true
      },
      fault: { code: 'COORDINATOR_FAILURE', traceComplete: false, dispatchMayHaveOccurred: state.dispatchMayHaveOccurred }
    };
    this.#store.finish(snapshot);
    return snapshot;
  }

  #event(state, type, status, attempt, publish = true, durationMs) {
    const event = {
      kind: 'event', schemaVersion: 1, eventId: this.#next(state), runId: state.run.runId,
      type, at: this.#at(), status
    };
    if (attempt) {
      event.attemptId = attempt.attemptId;
      event.stepId = attempt.stepId;
      if (attempt.receiptId) event.receiptId = attempt.receiptId;
    }
    if (durationMs !== undefined) event.durationMs = durationMs;
    state.history.append(event);
    if (publish) this.#publish(state);
  }

  #attempt(state, step, status) {
    const attempt = {
      kind: 'attempt', schemaVersion: 1,
      attemptId: state.attemptIds ? state.attemptIds[state.attempts.length] : this.#next(state), runId: state.run.runId,
      stepId: step.id, ordinal: 1, status
    };
    if (status === 'running') attempt.startedAt = this.#at();
    state.attempts.push(attempt);
    if (status === 'running') this.#event(state, 'step_started', 'running', attempt);
    return attempt;
  }

  #finishAttempt(state, attempt, status, code, value) {
    attempt.status = status;
    attempt.finishedAt = this.#at();
    const result = { kind: 'result', schemaVersion: 1, attemptId: attempt.attemptId, status, code };
    if (status === 'succeeded') result.value = value;
    state.results.push(result);
    const receipt = state.receipts.find(item => item.attemptId === attempt.attemptId);
    this.#event(state, 'step_finished', status, attempt, true, receipt?.durationMs);
  }

  #skip(state, step, code) {
    const attempt = this.#attempt(state, step, 'skipped');
    this.#finishAttempt(state, attempt, 'skipped', code);
  }

  async #bounded(call) {
    let timer;
    const timeout = new Promise(resolve => {
      timer = this.#clock.setTimeout(() => resolve({ kind: 'timeout' }), this.#timeout);
    });
    let operation;
    try {
      const value = call();
      // Never assimilate arbitrary thenables. Promise.resolve would read a hostile
      // "then" accessor before authorization data can be validated.
      if (!types.isProxy(value) && types.isPromise(value) &&
          Object.getPrototypeOf(value) === Promise.prototype && !Object.hasOwn(value, 'constructor')) {
        operation = new Promise(resolve => Promise.prototype.then.call(value,
          result => resolve({ kind: 'value', value: result }),
          () => resolve({ kind: 'error' })
        ));
      } else {
        operation = Promise.resolve({ kind: 'value', value });
      }
    } catch {
      operation = Promise.resolve({ kind: 'error' });
    }
    try { return await Promise.race([operation, timeout]); }
    finally { this.#clock.clearTimeout(timer); }
  }

  async #invokeRestricted(state, step, attempt, request, authorization, args) {
    const receiptId = this.#next(state);
    const startedAt = this.#at(), startedMono = this.#mono();
    if (state.cancel) {
      this.#finishAttempt(state, attempt, 'cancelled', 'cancel_requested');
      return;
    }
    state.controller = new AbortController();
    state.dispatchMayHaveOccurred = true;
    let response;
    try {
      // The restricted gateway owns the timeout and observes late completion.
      response = await this.#gateway.invoke(freeze({
        ...request, authorization: copy(authorization), args: copy(args)
      }), state.controller.signal);
    } catch { response = { status: 'unresolved' }; }
    finally { state.controller = null; }
    if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
    if (response.reservation) state.invocations.push({ attemptId: attempt.attemptId, ...response.reservation });
    if (response.status === 'rejected') {
      this.#finishAttempt(state, attempt, state.cancel ? 'cancelled' : 'failed',
        state.cancel ? 'cancel_requested' : 'invalid_input');
      return;
    }
    if (!['success','provider_error'].includes(response.status)) {
      this.#finishAttempt(state, attempt, 'failed', 'indeterminate');
      return;
    }
    const finishedAt = this.#at();
    const receipt = {
      kind: 'receipt', schemaVersion: 1, receiptId, runId: state.run.runId,
      attemptId: attempt.attemptId, source: 'registry', capability: copy(step.capability),
      journalId: response.journalId, outcome: response.status === 'success' ? 'success' : 'tool_error',
      evidence: 'observed', startedAt, finishedAt, durationMs: elapsedMs(startedMono, this.#mono())
    };
    attempt.receiptId = receiptId;
    state.receipts.push(receipt);
    if (response.status === 'provider_error') {
      this.#finishAttempt(state, attempt, 'failed', 'provider_error');
      return;
    }
    let normalized;
    try {
      normalized = normalizeResult(response.value, step);
      if (Object.hasOwn(step, 'assertEquals') && normalized.value !== step.assertEquals) throw Error('INVALID_RESULT');
    } catch {
      this.#finishAttempt(state, attempt, 'failed', 'invalid_result');
      return;
    }
    state.values.set(step.id, normalized.normalized);
    this.#finishAttempt(state, attempt, 'succeeded', 'ok', normalized.value);
  }

  async #execute(state) {
    state.run.status = 'running';
    state.startedMono = this.#mono();
    state.run.startedAt = this.#at();
    this.#event(state, 'run_started', 'running');
    if (state.cancel) this.#event(state, 'cancel_requested', 'cancel_requested');
    let outcome = 'succeeded';
    for (const step of state.plan.steps) {
      if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
      if (state.cancel || outcome !== 'succeeded') {
        this.#skip(state, step, state.cancel ? 'cancel_requested' : 'upstream_failed');
        continue;
      }
      if (step.condition) {
        let matches = false;
        try {
          if (!state.values.has(step.condition.stepId)) throw new Error('Missing prerequisite');
          const operand = resolvePointer(state.values.get(step.condition.stepId), step.condition.pointer);
          const valid = typeof step.condition.equals === 'number'
            ? Number.isSafeInteger(operand)
            : typeof operand === typeof step.condition.equals && (typeof operand === 'string' || typeof operand === 'boolean');
          if (!valid) throw new ContractError('CONDITION_TYPE', 'Condition requires a compatible scalar');
          matches = operand === step.condition.equals;
        } catch {
          const attempt = this.#attempt(state, step, 'running');
          this.#finishAttempt(state, attempt, 'failed', 'invalid_input');
          outcome = 'failed';
          continue;
        }
        if (!matches) {
          this.#skip(state, step, 'condition_false');
          continue;
        }
      }
      const attempt = this.#attempt(state, step, 'running');
      const request = freeze({ runId: state.run.runId, attemptId: attempt.attemptId, stepId: step.id, capability: copy(step.capability) });
      const decision = await this.#bounded(() => this.#gateway.authorize(request));
      if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
      if (state.cancel) {
        this.#finishAttempt(state, attempt, 'cancelled', 'cancel_requested');
        continue;
      }
      let authorization = {
        kind: 'authorization', schemaVersion: 1, attemptId: attempt.attemptId,
        decision: 'denied', reason: 'policy_error', policyVersion: 'synthetic-v1'
      };
      if (decision.kind === 'value') {
        try {
          // Canonicalization rejects proxies, accessors and non-plain data
          // without reading their properties.
          const data = JSON.parse(canonicalJson(decision.value));
          if (!data || Array.isArray(data) || typeof data !== 'object' ||
              Object.keys(data).some(key => !['decision', 'reason', 'policyVersion'].includes(key))) {
            throw new Error('Invalid authorization data');
          }
          const candidate = {
            kind: 'authorization', schemaVersion: 1, attemptId: attempt.attemptId,
            decision: data.decision, reason: data.reason, policyVersion: data.policyVersion
          };
          validateAuthorization(candidate);
          authorization = candidate;
        } catch { /* Fail closed on malformed decisions. */ }
      }
      if (state.cancel) {
        this.#finishAttempt(state, attempt, 'cancelled', 'cancel_requested');
        continue;
      }
      state.authorizations.push(authorization);
      this.#event(state, 'authorization', authorization.decision, attempt);
      if (authorization.decision === 'denied') {
        this.#finishAttempt(state, attempt, 'denied', 'authorization_denied');
        outcome = 'denied';
        continue;
      }
      let args;
      let preflight;
      let schemaSnapshot;
      try {
        const schema = this.#gateway.describe(request.capability);
        if (!schema) preflight = 'disconnected';
        else {
          schemaSnapshot = JSON.parse(canonicalJson(schema));
          if (digest(schemaSnapshot) !== step.capability.schemaDigest) preflight = 'invalid_input';
          else args = resolveArguments({
            step, inputSchema: schemaSnapshot, priorResults: state.values,
            isCancelled: () => state.cancel
          });
        }
      } catch (error) {
        preflight = error?.code === 'CANCELLED_DURING_MAPPING' ? 'cancel_requested' : 'invalid_input';
      }
      if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
      if (state.cancel) {
        this.#finishAttempt(state, attempt, 'cancelled', 'cancel_requested');
        continue;
      }
      if (preflight) {
        if (preflight === 'cancel_requested') this.#finishAttempt(state, attempt, 'cancelled', 'cancel_requested');
        else {
          this.#finishAttempt(state, attempt, 'failed', preflight);
          outcome = 'failed';
        }
        continue;
      }
      if (this.#gateway.mode === 'live') {
        await this.#invokeRestricted(state, step, attempt, request, authorization, args);
        if (attempt.status !== 'succeeded') outcome = 'failed';
        continue;
      }
      // The synthetic receipt has its own identity and never claims a journal ID.
      const receiptId = this.#next(state);
      const startedAt = this.#at();
      const startedMono = this.#mono();
      if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
      if (state.cancel) {
        this.#finishAttempt(state, attempt, 'cancelled', 'cancel_requested');
        continue;
      }
      state.dispatchMayHaveOccurred = true;
      const response = await this.#bounded(() => this.#gateway.invoke(freeze({
        ...request, receiptId, args: copy(args)
      })));
      if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
      const receipt = {
        kind: 'receipt', schemaVersion: 1, receiptId, runId: state.run.runId,
        attemptId: attempt.attemptId, source: 'simulation', capability: copy(step.capability),
        outcome: response.kind === 'timeout' ? 'indeterminate' : response.kind === 'error' ? 'failed' : 'success',
        evidence: response.kind === 'timeout' ? 'inferred' : 'observed',
        startedAt, finishedAt: this.#at(), durationMs: elapsedMs(startedMono, this.#mono())
      };
      attempt.receiptId = receiptId;
      state.receipts.push(receipt);
      if (response.kind !== 'value') {
        this.#finishAttempt(state, attempt, 'failed', response.kind === 'timeout' ? 'indeterminate' : 'transport_error');
        outcome = 'failed';
      } else {
        let normalized;
        try {
          normalized = normalizeResult(response.value, step);
          if (Object.hasOwn(step, 'assertEquals') && normalized.value !== step.assertEquals) {
            throw new ContractError('INVALID_RESULT', 'Normalized result did not satisfy its assertion');
          }
        } catch {
          this.#finishAttempt(state, attempt, 'failed', 'invalid_result');
          outcome = 'failed';
          continue;
        }
        state.values.set(step.id, normalized.normalized);
        this.#finishAttempt(state, attempt, 'succeeded', 'ok', normalized.value);
        // Yield at the step boundary so a pending cancellation can be observed.
        await Promise.resolve();
      }
    }
    if (state.internalFailure) reject('COORDINATOR_FAILURE', 'Coordinator state failed');
    if (state.cancel) outcome = 'cancelled';
    state.run.status = outcome;
    state.run.finishedAt = this.#at();
    // Terminal metadata is published only after the complete trace validates.
    this.#event(state, 'run_finished', outcome, undefined, false, elapsedMs(state.startedMono, this.#mono()));
    validateTrace([state.plan, state.run, ...state.attempts, ...state.authorizations, ...state.results, ...state.receipts, ...state.history.all()]);
    const snapshot = this.#snapshot(state);
    this.#store.finish(snapshot);
    return snapshot;
  }
}

module.exports = { SequentialCoordinator };
