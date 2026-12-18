'use strict';
// Isolated reservation storage. This module has no transport or registry dependency.
const { DatabaseSync } = require('node:sqlite');
const { createHmac, timingSafeEqual, randomUUID } = require('node:crypto');
const { types } = require('node:util');
const fs = require('node:fs');
const { acquireOwnership } = require('./ownership.cjs');
const SCHEMA = 2;
const reasons = new Set(['timeout','lease_expired','transport_error','receipt_missing',
  'cancel_requested','invalid_completion','restart','handoff_prevented']);
const forbidden = new Set(['__proto__','prototype','constructor']);
function fail(code) { throw Error(code); }
function identifier(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(v)) fail('INVALID_ID');
  return v;
}
function plain(v, depth = 0, budget = { n: 0 }) {
  if (++budget.n > 1024 || depth > 8) fail('INVALID_DATA');
  if (v === null || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 4096)) return v;
  if (typeof v === 'number' && Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v))) return v;
  if (!v || typeof v !== 'object' || types.isProxy(v)) fail('INVALID_DATA');
  const arr = Array.isArray(v), proto = Object.getPrototypeOf(v);
  if (arr ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) fail('INVALID_DATA');
  const keys = Reflect.ownKeys(v), out = arr ? [] : Object.create(null);
  if (arr && keys.length !== v.length + 1) fail('INVALID_DATA');
  for (const k of keys) {
    if (arr && k === 'length') continue;
    const d = Object.getOwnPropertyDescriptor(v, k);
    if (typeof k !== 'string' || k.length > 128 || forbidden.has(k) || !d ||
        !d.enumerable || !Object.hasOwn(d, 'value') ||
        (arr && (!/^(0|[1-9]\d*)$/.test(k) || Number(k) >= v.length))) fail('INVALID_DATA');
    Object.defineProperty(out, k, { value: plain(d.value, depth + 1, budget),
      enumerable: true, writable: false, configurable: false });
  }
  return Object.freeze(out);
}
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort()
    .map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
function bounded(v) {
  const copy = plain(v);
  if (Buffer.byteLength(canonical(copy)) > 65536) fail('INVALID_DATA');
  return copy;
}
function fields(v, names) {
  if (!v || typeof v !== 'object' || Array.isArray(v) ||
      Object.keys(v).length !== names.length || names.some(k => !Object.hasOwn(v, k))) fail('INVALID_FIELDS');
}
function prepareRequest(input) {
  const r = bounded(input);
  fields(r, ['key','run','attempt','provider','tool','schema','policy','connection','mode','args']);
  for (const k of ['key','run','attempt','provider','tool','schema','policy','connection']) identifier(r[k]);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(r.provider) ||
      !/^[A-Za-z0-9_.-]{1,64}$/.test(r.tool) || !['synthetic','live'].includes(r.mode)) fail('INVALID_REQUEST');
  if (!r.args || typeof r.args !== 'object' || Array.isArray(r.args) ||
      Object.values(r.args).some(v => v === null || typeof v === 'object')) fail('INVALID_ARGUMENTS');
  return r;
}
function openLedger(directory, options) {
  const { key, keyId, verifyCompletion = () => false, authorizeOperator = () => false,
    restored = false, onBoundary = () => {} } = options || {};
  if (!Buffer.isBuffer(key) || key.length < 32) fail('INVALID_KEY');
  identifier(keyId);
  const secret = Buffer.from(key);
  const digest = data => createHmac('sha256', secret).update(canonical(data)).digest('hex');
  const owner = acquireOwnership(directory);
  let db, closed = false, blocked = false, pendingFile;
  const fresh = new Map();
  const check = () => { if (closed) fail('LEDGER_CLOSED'); owner.assertOwned(); };
  const quarantine = () => { blocked = true; fresh.clear(); };
  const clearPending = () => {
    try { fs.unlinkSync(pendingFile); }
    catch { quarantine(); fail('RECOVERY_REQUIRED'); }
  };
  const tx = (label, fn) => {
    check();
    if (blocked) fail('RECOVERY_REQUIRED');
    const operationId = randomUUID();
    let fd;
    try {
      fd = fs.openSync(pendingFile,'wx',0o600);
      const body = { operationId, label };
      fs.writeFileSync(fd, JSON.stringify({ ...body, proof:digest(body) }));
      fs.fsyncSync(fd);
    } catch {
      quarantine(); fail('RECOVERY_REQUIRED');
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { quarantine(); fail('RECOVERY_REQUIRED'); }
      }
    }
    let begun = false, committing = false, commitReturned = false, value;
    try {
      db.exec('BEGIN IMMEDIATE'); begun = true;
      value = fn();
      db.prepare('INSERT INTO transaction_log(id,label) VALUES(?,?)').run(operationId,label);
      onBoundary('before_' + label + '_commit');
      committing = true;
      db.exec('COMMIT');
      begun = false; commitReturned = true;
      onBoundary('after_' + label + '_commit');
    } catch (e) {
      let rolledBack = !begun;
      if (begun) {
        try { db.exec('ROLLBACK'); rolledBack = true; } catch {}
      }
      if (rolledBack && (!committing || (begun && !commitReturned))) {
        clearPending(); throw e;
      }
      quarantine(); fail('COMMIT_OUTCOME_UNKNOWN');
    }
    clearPending();
    return value;
  };
  const installTransactionLog = () => {
    db.exec(
      "CREATE TABLE transaction_log(id TEXT PRIMARY KEY, label TEXT NOT NULL);" +
      "CREATE TABLE transaction_recovery(id TEXT PRIMARY KEY, outcome TEXT NOT NULL);" +
      "CREATE TRIGGER transaction_log_no_update BEFORE UPDATE ON transaction_log BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;" +
      "CREATE TRIGGER transaction_log_no_delete BEFORE DELETE ON transaction_log BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;"
    );
  };
  const get = key => { check(); return db.prepare('SELECT * FROM reservations WHERE idem_key=?').get(identifier(key)); };
  const view = r => r && Object.freeze({ reservationId: r.id, requestId: r.request_id,
    key: r.idem_key, run: r.run_id, attempt: r.attempt_id, provider: r.provider,
    tool: r.tool, schema: r.schema_digest, policy: r.policy_revision, connection: r.connection_id,
    mode: r.mode, state: r.state, revision: r.revision, fenced: Boolean(r.fenced) });
  const audit = (id, type, reason = null, actor = null) =>
    db.prepare('INSERT INTO audit(reservation_id,kind,reason,actor) VALUES(?,?,?,?)').run(id, type, reason, actor);
  const requireRow = (key, revision) => {
    const r = get(key);
    if (!r) fail('NOT_FOUND');
    if (!Number.isSafeInteger(revision) || r.revision !== revision) fail('REVISION_CONFLICT');
    return r;
  };
  try {
    pendingFile = owner.file('transaction.pending');
    blocked = fs.existsSync(pendingFile);
    const stateFile = owner.file('ledger.state'), databaseFile = owner.file('ledger.sqlite');
    const state = fs.existsSync(stateFile) ? fs.readFileSync(stateFile,'utf8') : null;
    if (state !== null && state !== 'ready' && !restored) fail('PROVISIONING_HOLD');
    if (state === 'ready' && !fs.existsSync(databaseFile)) fail('LEDGER_MISSING');
    if (state === null && fs.existsSync(databaseFile) && !restored) fail('RESTORE_REQUIRES_HOLD');
    if (state === null) {
      const fd = fs.openSync(stateFile,'wx',0o600);
      try { fs.writeFileSync(fd, restored ? 'restore_pending' : 'initializing'); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
    }
    db = new DatabaseSync(databaseFile);
    db.exec('PRAGMA busy_timeout=0');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') fail('CORRUPT_LEDGER');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (state === 'ready' && version === 0) fail('CORRUPT_LEDGER');
    if (version !== 0 && version !== 1 && version !== SCHEMA) fail('UNSUPPORTED_SCHEMA');
    if (version === 0 && db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n)
      fail('UNSUPPORTED_SCHEMA');
    if (db.prepare('PRAGMA journal_mode=WAL').get().journal_mode !== 'wal') fail('WAL_UNAVAILABLE');
    db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON');
    if (db.prepare('PRAGMA synchronous').get().synchronous !== 2 ||
        db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) fail('UNSAFE_PRAGMA');
    if (!version) tx('schema', () => {
      db.exec(
        "CREATE TABLE meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1), ledger_id TEXT NOT NULL, key_id TEXT NOT NULL, key_check TEXT NOT NULL, recovery_hold INTEGER NOT NULL CHECK(recovery_hold IN(0,1)));" +
        "CREATE TABLE reservations(id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, idem_key TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, run_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE, provider TEXT NOT NULL, tool TEXT NOT NULL, schema_digest TEXT NOT NULL, policy_revision TEXT NOT NULL, connection_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN('synthetic','live')), state TEXT NOT NULL CHECK(state IN('reserved','intent','unresolved','abandoned','confirmed_success','confirmed_error','rejected','reconciled')), revision INTEGER NOT NULL CHECK(revision>0), fenced INTEGER NOT NULL CHECK(fenced IN(0,1)), intent_committed INTEGER NOT NULL DEFAULT 0 CHECK(intent_committed IN(0,1)));" +
        "CREATE UNIQUE INDEX active_scope ON reservations(provider,tool) WHERE fenced=1;" +
        "CREATE TABLE evidence(id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL UNIQUE, reservation_id TEXT NOT NULL UNIQUE REFERENCES reservations(id), proof TEXT NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN('success','provider_error')));" +
        "CREATE TABLE audit(seq INTEGER PRIMARY KEY AUTOINCREMENT, reservation_id TEXT REFERENCES reservations(id), kind TEXT NOT NULL, reason TEXT, actor TEXT, recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));" +
        "CREATE TRIGGER evidence_no_update BEFORE UPDATE ON evidence BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;" +
        "CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;" +
        "CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;" +
        "CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;" +
        "PRAGMA user_version=2");
      installTransactionLog();
      db.prepare('INSERT INTO meta VALUES(1,?,?,?,0)').run(randomUUID(), keyId, digest('styx-ledger-key-check-v1'));
    });
    const meta = db.prepare('SELECT * FROM meta WHERE singleton=1').get();
    if (!meta || meta.key_id !== keyId) fail('KEY_MISMATCH');
    const expected = Buffer.from(digest('styx-ledger-key-check-v1'), 'hex');
    const actual = Buffer.from(meta.key_check, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail('KEY_MISMATCH');
    if (version === 1 && !blocked) tx('migration', () => {
      installTransactionLog();
      db.exec('PRAGMA user_version=2');
      audit(null, 'schema_migrated');
    });
    if (restored) tx('restore_hold', () => {
      db.exec('UPDATE meta SET recovery_hold=1 WHERE singleton=1'); audit(null, 'restore_hold');
    });
    if (state !== 'ready') {
      const fd = fs.openSync(stateFile,'r+');
      try { fs.ftruncateSync(fd,0); fs.writeFileSync(fd,'ready'); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
    }
  } catch (e) {
    try { db?.close(); } finally { owner.close(); secret.fill(0); }
    throw e;
  }
  return Object.freeze({
    reserve(input) {
      const r = prepareRequest(input), fp = digest(r);
      let created = false;
      const result = tx('reservation', () => {
        if (db.prepare('SELECT recovery_hold FROM meta').get().recovery_hold) fail('RECOVERY_HOLD');
        const old = get(r.key);
        if (old) { if (old.fingerprint !== fp) fail('KEY_CONFLICT'); return view(old); }
        if (db.prepare('SELECT 1 FROM reservations WHERE attempt_id=?').get(r.attempt)) fail('ATTEMPT_CONFLICT');
        if (db.prepare('SELECT 1 FROM reservations WHERE provider=? AND tool=? AND fenced=1').get(r.provider,r.tool))
          fail('SCOPE_CONFLICT');
        const id = randomUUID(), requestId = randomUUID();
        db.prepare("INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'reserved',1,1,0)")
          .run(id,requestId,r.key,fp,r.run,r.attempt,r.provider,r.tool,r.schema,r.policy,r.connection,r.mode);
        audit(id,'reserved'); created = true; return view(get(r.key));
      });
      if (!created) return result;
      const permit = Object.freeze({});
      fresh.set(result.reservationId, permit);
      return Object.freeze(Object.defineProperty({ ...result }, 'permit', { value: permit }));
    },
    assertOwnership() {
      check(); if (blocked) fail('RECOVERY_REQUIRED');
      if (db.prepare('SELECT recovery_hold FROM meta').get().recovery_hold) fail('RECOVERY_HOLD');
    },
    recoveryStatus() { check(); return Object.freeze({ required: blocked }); },
    recover(actor) {
      identifier(actor); if (authorizeOperator(actor,'recover') !== true) fail('OPERATOR_DENIED');
      check(); if (!blocked) fail('NO_RECOVERY_REQUIRED');
      let pending;
      try {
        if (fs.statSync(pendingFile).size > 1024) fail('INVALID_RECOVERY_MARKER');
        pending = bounded(JSON.parse(fs.readFileSync(pendingFile,'utf8')));
      }
      catch { fail('INVALID_RECOVERY_MARKER'); }
      fields(pending,['operationId','label','proof']);
      const expectedProof = digest({ operationId:pending.operationId, label:pending.label });
      if (typeof pending.proof !== 'string' || !/^[a-f0-9]{64}$/.test(pending.proof) ||
          !timingSafeEqual(Buffer.from(pending.proof,'hex'),Buffer.from(expectedProof,'hex')))
        fail('INVALID_RECOVERY_MARKER');
      if (typeof pending.operationId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(pending.operationId) ||
          !['schema','migration','restore_hold','reservation','intent','reject','uncertain',
            'abandon','completion','reconcile'].includes(pending.label)) fail('INVALID_RECOVERY_MARKER');
      if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') fail('CORRUPT_LEDGER');
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version !== 2 && !(version === 1 && pending.label === 'migration')) fail('RECOVERY_SCHEMA_UNAVAILABLE');
      const logged = version === 2 ? db.prepare('SELECT label FROM transaction_log WHERE id=?').get(pending.operationId) : undefined;
      if (logged && logged.label !== pending.label) fail('INVALID_RECOVERY_MARKER');
      const outcome = logged ? 'committed' : 'rolled_back';
      db.exec('BEGIN IMMEDIATE');
      try {
        if (version === 1) { installTransactionLog(); db.exec('PRAGMA user_version=2'); }
        const prior = db.prepare('SELECT outcome FROM transaction_recovery WHERE id=?').get(pending.operationId);
        if (prior && prior.outcome !== outcome) fail('INVALID_RECOVERY_MARKER');
        if (!prior) {
          db.prepare('INSERT INTO transaction_recovery VALUES(?,?)').run(pending.operationId,outcome);
          audit(null,'transaction_recovered',outcome,actor);
        }
        onBoundary('before_recovery_commit');
        db.exec('COMMIT');
        onBoundary('after_recovery_commit');
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
      clearPending(); blocked = false; fresh.clear();
      return Object.freeze({ operationId:pending.operationId, label:pending.label, outcome });
    },
    // Stable, ledger-keyed workflow identity. No caller key is stored in plaintext.
    workflowIdentity(key) {
      if(typeof key!=='string'||!/^[\x21-\x7e]{1,128}$/.test(key))fail('INVALID_WORKFLOW_KEY');
      check(); if(blocked || db.prepare('SELECT recovery_hold FROM meta').get().recovery_hold) fail('RECOVERY_REQUIRED');
      return digest({kind:'workflow-run-v1',key});
    },
    hasWorkflowRun(run) {
      identifier(run); check(); if(blocked || db.prepare('SELECT recovery_hold FROM meta').get().recovery_hold) fail('RECOVERY_REQUIRED');
      return !!db.prepare('SELECT 1 FROM reservations WHERE run_id=? LIMIT 1').get(run);
    },
    get(key) { return view(get(key)); },
    evidenceMetadata(key) {
      const r=get(key); if(!r)return undefined;
      const e=db.prepare('SELECT id,receipt_id,outcome FROM evidence WHERE reservation_id=?').get(r.id);
      return e && Object.freeze({evidenceId:e.id,receiptId:e.receipt_id,outcome:e.outcome});
    },
    intent(key, revision, permit) {
      const current = get(key);
      if (!current || !permit || fresh.get(current.id) !== permit) fail('STALE_RESERVATION');
      const result = tx('intent', () => {
        if (db.prepare('SELECT recovery_hold FROM meta').get().recovery_hold) fail('RECOVERY_HOLD');
        const r = requireRow(key,revision); if (r.state !== 'reserved') fail('INVALID_TRANSITION');
        db.prepare("UPDATE reservations SET state='intent',intent_committed=1,revision=revision+1 WHERE id=?").run(r.id);
        audit(r.id,'intent'); return view(get(key));
      });
      fresh.delete(current.id); return result;
    },
    rejectBeforeIntent(key, revision, permit) {
      const current = get(key);
      if (!current || !permit || fresh.get(current.id) !== permit) fail('STALE_RESERVATION');
      const result = tx('reject', () => {
        const r = requireRow(key,revision); if (r.state !== 'reserved') fail('INVALID_TRANSITION');
        db.prepare("UPDATE reservations SET state='rejected',fenced=0,revision=revision+1 WHERE id=?").run(r.id);
        audit(r.id,'rejected'); return view(get(key));
      });
      fresh.delete(current.id); return result;
    },
    uncertain(key, revision, reason) {
      if (!reasons.has(reason)) fail('INVALID_REASON');
      const current = get(key);
      const result = tx('uncertain', () => {
        const r = requireRow(key,revision);
        if (!['reserved','intent','unresolved','abandoned'].includes(r.state)) fail('INVALID_TRANSITION');
        const state = r.state === 'abandoned' ? 'abandoned' : 'unresolved';
        db.prepare('UPDATE reservations SET state=?,revision=revision+1 WHERE id=?').run(state,r.id);
        audit(r.id,'uncertainty',reason); return view(get(key));
      });
      if (current) fresh.delete(current.id); return result;
    },
    abandon(key, revision, actor) {
      identifier(actor); if (authorizeOperator(actor,'abandon') !== true) fail('OPERATOR_DENIED');
      const current = get(key);
      const result = tx('abandon', () => {
        const r = requireRow(key,revision);
        if (!['reserved','intent','unresolved'].includes(r.state)) fail('INVALID_TRANSITION');
        db.prepare("UPDATE reservations SET state='abandoned',revision=revision+1 WHERE id=?").run(r.id);
        audit(r.id,'abandoned',null,actor); return view(get(key));
      });
      if (current) fresh.delete(current.id); return result;
    },
    recordCompletion(key, revision, evidence) {
      return applyEvidence(key,revision,evidence,null);
    },
    reconcile(key, revision, evidence, actor) {
      identifier(actor); if (authorizeOperator(actor,'reconcile') !== true) fail('OPERATOR_DENIED');
      return applyEvidence(key,revision,evidence,actor);
    },
    backup(destination) {
      check();
      if (typeof destination !== 'string' || !require('node:path').isAbsolute(destination) ||
          require('node:fs').existsSync(destination)) fail('INVALID_BACKUP_PATH');
      const fs = require('node:fs'), path = require('node:path');
      const parent = fs.realpathSync.native(path.dirname(destination));
      const app = fs.realpathSync.native(path.resolve(__dirname, '../..'));
      const rel = path.relative(app, parent);
      if (!rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)))
        fail('INVALID_BACKUP_PATH');
      db.prepare('VACUUM INTO ?').run(path.join(parent, path.basename(destination)));
    },
    close() {
      if (closed) return;
      closed = true; fresh.clear();
      try { db.close(); } finally { owner.close(); secret.fill(0); }
    }
  });
  function applyEvidence(key, revision, input, actor) {
    const e = bounded(input);
    fields(e,['kind','evidenceId','receiptId','reservationId','requestId','attempt','provider','tool',
      'connection','outcome','proof']);
    for (const k of ['evidenceId','receiptId','reservationId','requestId','attempt','provider','tool','connection']) identifier(e[k]);
    if (!['success','provider_error'].includes(e.outcome) || typeof e.proof !== 'string' || !/^[a-f0-9]{64}$/.test(e.proof) ||
        !['synthetic_completion','registry_completion'].includes(e.kind)) fail('INVALID_EVIDENCE');
    if (verifyCompletion(e) !== true) fail('UNTRUSTED_EVIDENCE');
    check(); if (blocked) fail('RECOVERY_REQUIRED');
    // A verified, byte-equivalent completion replay is a read-only acknowledgment.
    // Operator reconciliation and all new evidence still require the current revision.
    if (actor === null) {
      const row = get(key);
      const prior = db.prepare('SELECT * FROM evidence WHERE id=?').get(e.evidenceId);
      if (row && prior && prior.reservation_id === row.id && prior.receipt_id === e.receiptId &&
          prior.proof === digest(e) && Number.isSafeInteger(revision) && revision > 0 && revision <= row.revision)
        return view(row);
    }
    const result = tx(actor ? 'reconcile' : 'completion', () => {
      const r = requireRow(key,revision);
      if (db.prepare('SELECT recovery_hold FROM meta').get().recovery_hold) fail('RECOVERY_HOLD');
      if (!r.intent_committed) fail('NO_DISPATCH_INTENT');
      if (e.kind !== (r.mode === 'synthetic' ? 'synthetic_completion' : 'registry_completion') ||
          e.reservationId !== r.id || e.requestId !== r.request_id || e.attempt !== r.attempt_id ||
          e.provider !== r.provider || e.tool !== r.tool || e.connection !== r.connection_id)
        fail('EVIDENCE_MISMATCH');
      const proof = digest(e);
      const prior = db.prepare('SELECT * FROM evidence WHERE reservation_id=? OR id=? OR receipt_id=?').all(r.id,e.evidenceId,e.receiptId);
      if (prior.length && (prior.length !== 1 || prior[0].id !== e.evidenceId ||
          prior[0].reservation_id !== r.id || prior[0].receipt_id !== e.receiptId || prior[0].proof !== proof)) {
        db.exec('UPDATE meta SET recovery_hold=1 WHERE singleton=1');
        audit(r.id,'evidence_conflict');
        return { conflict:true };
      }
      if (prior.length && actor === null) return view(r);
      if (!r.fenced || !['intent','unresolved','abandoned'].includes(r.state)) fail('INVALID_TRANSITION');
      if (!prior.length) db.prepare('INSERT INTO evidence VALUES(?,?,?,?,?)').run(e.evidenceId,e.receiptId,r.id,proof,e.outcome);
      if (actor && r.state !== 'abandoned' && r.state !== 'unresolved' && r.state !== 'intent') fail('INVALID_TRANSITION');
      const release = actor || r.state !== 'abandoned';
      const state = actor ? 'reconciled' : r.state === 'abandoned' ? 'abandoned' :
        e.outcome === 'success' ? 'confirmed_success' : 'confirmed_error';
      db.prepare('UPDATE reservations SET state=?,fenced=?,revision=revision+1 WHERE id=?')
        .run(state, release ? 0 : 1, r.id);
      audit(r.id,actor ? 'reconciled' : r.state === 'abandoned' ? 'late_evidence' : 'confirmed',null,actor);
      return view(get(key));
    });
    if (result.conflict) fail('EVIDENCE_CONFLICT');
    return result;
  }
}
module.exports = { openLedger, prepareRequest, snapshotData: bounded, canonicalJSON: canonical };
