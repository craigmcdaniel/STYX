'use strict';
// Research model only. No disk, network or production integration.
const { randomUUID, randomBytes, createHmac, timingSafeEqual } = require('node:crypto');
const { types } = require('node:util');
const reasons = new Set(['timeout', 'lease_expired', 'transport_error', 'receipt_missing',
  'cancel_requested', 'invalid_completion']);
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
function plain(value, depth = 0, budget = { n: 0 }) {
  if (++budget.n > 1024 || depth > 8) throw Error('INVALID_DATA');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string' && value.length <= 4096) return value;
  if (typeof value === 'number' && Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  if (!value || typeof value !== 'object' || types.isProxy(value)) throw Error('INVALID_DATA');
  const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
    throw Error('INVALID_DATA');
  const out = array ? [] : Object.create(null);
  const keys = Reflect.ownKeys(value);
  if (array && keys.length !== value.length + 1) throw Error('INVALID_DATA');
  for (const key of keys) {
    if (array && key === 'length') continue;
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || forbidden.has(key) || key.length > 128 ||
        !d || !d.enumerable || !Object.hasOwn(d, 'value') ||
        (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)))
      throw Error('INVALID_DATA');
    Object.defineProperty(out, key, { value: plain(d.value, depth + 1, budget),
      enumerable: true, writable: true, configurable: true });
  }
  return Object.freeze(out);
}
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort()
    .map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
function bounded(value) {
  const copy = plain(value);
  if (Buffer.byteLength(canonical(copy), 'utf8') > 65536) throw Error('INVALID_DATA');
  return copy;
}
function mac(secret, data) {
  return createHmac('sha256', secret).update(canonical(data)).digest('hex');
}
function id(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(v))
    throw Error('INVALID_ID');
  return v;
}
function snapshot(input) {
  const r = bounded(input);
  const fields = ['key', 'run', 'attempt', 'provider', 'tool', 'schema', 'connection', 'revision', 'args'];
  if (Array.isArray(r) || Object.keys(r).length !== fields.length ||
      fields.some(k => !Object.hasOwn(r, k))) throw Error('INVALID_REQUEST');
  for (const k of fields.filter(k => k !== 'args')) id(r[k]);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(r.provider) ||
      !/^[A-Za-z0-9_.-]{1,64}$/.test(r.tool)) throw Error('INVALID_ID');
  if (!r.args || typeof r.args !== 'object' || Array.isArray(r.args) ||
      Object.values(r.args).some(v => v === null || typeof v === 'object'))
    throw Error('INVALID_ARGUMENTS');
  return r;
}
// Synthetic trusted adapter authority. Production requires authenticated session evidence.
function createAuthority() {
  const secret = randomBytes(32);
  return {
    issue(context, outcome = 'success', result = 42, evidenceId = randomUUID(), receiptId = randomUUID()) {
      const body = plain({ kind: 'provider_completion', evidenceId, receiptId, receiptKind: 'synthetic', ...context, outcome,
        result: outcome === 'provider_error' ? null : result });
      return { ...body, signature: mac(secret, body) };
    },
    verify(body, signature) {
      if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return false;
      return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(mac(secret, body), 'hex'));
    }
  };
}
class Store {
  constructor() {
    this.rows = new Map(); this.events = []; this.fault = null;
    this.fingerprintKey = randomBytes(32);
  }
  transaction(label, change) {
    if ([label, 'unavailable', 'locked', 'corrupt'].includes(this.fault))
      throw Error('STORE_FAILURE');
    const rows = structuredClone(this.rows), events = structuredClone(this.events);
    const value = change(rows, events);
    this.rows = rows; this.events = events;
    return value;
  }
  read(key) {
    if (['unavailable', 'locked', 'corrupt'].includes(this.fault)) throw Error('STORE_FAILURE');
    return structuredClone(this.rows.get(key));
  }
}
class Gate {
  constructor(store, transport, policy = {}, profiles = { 'python-example': ['system_status', 'add'] },
    authority = createAuthority(), authorizeOperator = () => false) {
    this.store = store; this.transport = transport; this.authority = authority;
    this.authorizeOperator = authorizeOperator;
    this.profiles = plain(profiles);
    this.policy = { enabled: true, approved: true, readOnly: true, allowlisted: true,
      schema: 's1', connection: 'c1', revision: 'p1', ...policy };
    this.tail = Promise.resolve();
  }
  serial(fn) {
    const next = this.tail.then(fn); this.tail = next.catch(() => {}); return next;
  }
  changePolicy(patch) {
    const copy = plain(patch);
    return this.serial(() => Object.assign(this.policy, copy));
  }
  permitted(r) {
    const p = this.policy;
    if (r.provider === 'python-example') {
      const keys = Object.keys(r.args).sort().join(',');
      if (r.tool === 'add' && (keys !== 'a,b' ||
          !Number.isSafeInteger(r.args.a) || !Number.isSafeInteger(r.args.b))) return false;
      if (r.tool === 'system_status' && keys !== '') return false;
    }
    return p.enabled && p.approved && p.readOnly && p.allowlisted &&
      r.schema === p.schema && r.connection === p.connection && r.revision === p.revision &&
      Object.hasOwn(this.profiles, r.provider) && this.profiles[r.provider].includes(r.tool);
  }
  start(input, hooks = {}) {
    let r;
    try { r = snapshot(input); } catch (e) { return Promise.reject(e); }
    const fingerprint = mac(this.store.fingerprintKey, r);
    return this.serial(async () => {
      const prior = this.store.read(r.key);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw Error('KEY_CONFLICT');
        return prior.state;
      }
      if (!this.permitted(r)) throw Error('DENIED');
      const scope = r.provider + '/' + r.tool;
      const context = Object.freeze({ reservationId: randomUUID(), requestId: randomUUID(),
        attempt: r.attempt, provider: r.provider, tool: r.tool, connection: r.connection });
      this.store.transaction('reserve', (rows, events) => {
        if (events.some(e => e.type === 'scope_quarantined' && e.scope === scope)) throw Error('SCOPE_CONFLICT');
        for (const row of rows.values())
          if (row.scope === scope && row.fenced) throw Error('SCOPE_CONFLICT');
        rows.set(r.key, { key: r.key, fingerprint, run: r.run, attempt: r.attempt,
          scope, context, submissionPossible: false, state: 'reserved', fenced: true, version: 1 });
        events.push({ key: r.key, type: 'reserved' });
      });
      if (hooks.afterReserve) await hooks.afterReserve();
      if (!this.permitted(r)) return this.#reject(r.key);
      this.store.transaction('intent', (rows, events) => {
        const row = rows.get(r.key); row.state = 'intent'; row.submissionPossible = true; row.version++;
        events.push({ key: r.key, type: 'dispatch_intent' });
      });
      if (hooks.beforeSubmit) await hooks.beforeSubmit();
      if (!this.permitted(r)) return this.#reject(r.key);
      let response;
      try { response = this.transport(r, context); }
      catch {
        try { await this.#mark(r.key, 'transport_error'); } catch {}
        return 'unresolved';
      }
      Promise.resolve(response).then(
        value => this.#receive(r.key, value),
        () => this.uncertain(r.key, 'transport_error')
      ).catch(() => { /* committed reservation remains fenced on write failure */ });
      return 'submitted';
    });
  }
  #reject(key) {
    this.store.transaction('reject', (rows, events) => {
      const row = rows.get(key); row.state = 'rejected'; row.fenced = false; row.version++;
      events.push({ key, type: 'rejected_before_dispatch' });
    });
    return 'rejected';
  }
  #mark(key, reason) {
    if (!reasons.has(reason)) throw Error('INVALID_REASON');
    return this.store.transaction(reason, (rows, events) => {
      const row = rows.get(key);
      if (!row) throw Error('MISSING');
      if (!row.fenced) throw Error('TERMINAL');
      if (row.state !== 'abandoned') row.state = 'unresolved';
      row.version++; events.push({ key, type: 'uncertainty', reason }); return row.state;
    });
  }
  uncertain(key, reason = 'timeout') {
    if (!reasons.has(reason)) return Promise.reject(Error('INVALID_REASON'));
    return this.serial(() => this.#mark(key, reason));
  }
  #evidence(row, input, events) {
    if (!row.submissionPossible) throw Error('NO_DISPATCH_INTENT');
    const e = bounded(input);
    const fields = ['kind', 'evidenceId', 'reservationId', 'requestId', 'attempt', 'provider',
      'tool', 'connection', 'receiptId', 'receiptKind', 'outcome', 'result', 'signature'];
    if (!e || Array.isArray(e) || Object.keys(e).length !== fields.length ||
        fields.some(k => !Object.hasOwn(e, k))) throw Error('INVALID_EVIDENCE');
    id(e.evidenceId); id(e.receiptId);
    if (e.receiptKind !== 'synthetic') throw Error('INVALID_EVIDENCE');
    if (e.kind !== 'provider_completion' || !['success', 'provider_error'].includes(e.outcome) ||
        (e.outcome === 'success' ? e.result === null : e.result !== null))
      throw Error('INVALID_EVIDENCE');
    for (const k of Object.keys(row.context))
      if (e[k] !== row.context[k]) throw Error('EVIDENCE_MISMATCH');
    const { signature, ...body } = e;
    if (!this.authority.verify(body, signature)) throw Error('UNTRUSTED_EVIDENCE');
    if (e.outcome === 'success' && row.context.provider === 'python-example' &&
        ((row.context.tool === 'add' && !Number.isSafeInteger(e.result)) ||
         (row.context.tool === 'system_status' && typeof e.result !== 'string')))
      throw Error('INVALID_RESULT');
    const prior = events.find(x => x.evidenceId === e.evidenceId);
    if (prior && (prior.key !== row.key || prior.proof !== signature))
      throw Error('EVIDENCE_CONFLICT');
    if (events.some(x => x.type === 'provider_evidence' && x.receiptId === e.receiptId && x.key !== row.key))
      throw Error('EVIDENCE_CONFLICT');
    if (events.some(x => x.type === 'provider_evidence' && x.key === row.key && x.evidenceId !== e.evidenceId))
      throw Error('EVIDENCE_CONFLICT');
    return { e, prior, proof: signature };
  }
  #apply(key, input, operator, expected) {
    return this.store.transaction(operator ? 'reconciled' : 'completion', (rows, events) => {
      const row = rows.get(key);
      if (!row) throw Error('MISSING');
      if (operator && row.version !== expected) throw Error('VERSION_CONFLICT');
      const { e, prior, proof } = this.#evidence(row, input, events);
      if (!operator && prior) return row.state;
      if (operator && !row.fenced) throw Error('TERMINAL');
      if (!row.fenced && !prior) throw Error('TERMINAL');
      if (!prior) events.push({ key, type: 'provider_evidence', evidenceId: e.evidenceId, receiptId: e.receiptId, proof,
        outcome: e.outcome });
      if (operator) {
        row.state = 'reconciled'; row.fenced = false;
        events.push({ key, type: 'reconciled', evidenceId: e.evidenceId });
      } else if (row.state === 'abandoned') {
        row.lateEvidence = true;
      } else if (row.fenced) {
        row.state = e.outcome; row.fenced = false;
      }
      row.version++; return row.state;
    });
  }
  #receive(key, input) {
    let copy;
    try { copy = bounded(input); }
    catch { return this.uncertain(key, 'invalid_completion'); }
    return this.serial(() => {
      try { return this.#apply(key, copy, false); }
      catch (e) {
        if (e.message === 'STORE_FAILURE') throw e;
        const row = this.store.read(key);
        if (e.message === 'EVIDENCE_CONFLICT' && row) {
          return this.store.transaction('quarantine', (rows, events) => {
            events.push({ key, type: 'scope_quarantined', scope: row.scope });
            return row.state;
          });
        }
        if (row?.fenced) return this.#mark(key, 'invalid_completion');
        throw e;
      }
    });
  }
  abandon(key, expected, actor) {
    if (!this.authorizeOperator(actor)) return Promise.reject(Error('OPERATOR_DENIED'));
    return this.serial(() => {
      if (!this.authorizeOperator(actor)) throw Error('OPERATOR_DENIED');
      return this.store.transaction('abandon', (rows, events) => {
      const row = rows.get(key);
      if (!row) throw Error('MISSING');
      if (row.version !== expected) throw Error('VERSION_CONFLICT');
      if (!row.fenced || row.state === 'abandoned') throw Error('TERMINAL');
      row.state = 'abandoned'; row.version++;
      events.push({ key, type: 'abandon' }); return row.state;
      });
    });
  }
  reconcile(key, expected, evidence, actor) {
    if (!this.authorizeOperator(actor)) return Promise.reject(Error('OPERATOR_DENIED'));
    let copy;
    try { copy = bounded(evidence); } catch (e) { return Promise.reject(e); }
    return this.serial(() => {
      if (!this.authorizeOperator(actor)) throw Error('OPERATOR_DENIED');
      return this.#apply(key, copy, true, expected);
    });
  }
}
module.exports = { Store, Gate, createAuthority };
