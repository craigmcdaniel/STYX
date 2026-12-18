'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { fork } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { openLedger, prepareRequest } = require('../../bridge/reservations/ledger.cjs');
const { request, evidence, options } = require('./fixture.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styx-ledger-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true, maxRetries:10, retryDelay:100 }));
  return root;
}
function child(dir, target) {
  return fork(path.join(__dirname,'worker.cjs'), [dir,target], { stdio:['ignore','ignore','ignore','ipc'] });
}
async function waitFor(fn, p) {
  for (let n=0; n<200; n++) {
    if (fn()) return;
    if (p.exitCode !== null || p.signalCode !== null) throw Error('WORKER_EXITED');
    await sleep(25);
  }
  throw Error('WORKER_TIMEOUT');
}
async function kill(p) {
  if (p.exitCode !== null || p.signalCode !== null) return;
  const done = new Promise(r => p.once('exit', r)); p.kill(); await done;
}
test('immutable validated request and keyed identity', t => {
  const d=temp(t), l=openLedger(d,options());
  try {
    const input=request(), copy=prepareRequest(input); input.args.a=0;
    assert.equal(copy.args.a,19); assert.ok(Object.isFrozen(copy.args));
    const r=l.reserve(copy); assert.equal(r.state,'reserved');
    assert.equal(l.reserve(request()).reservationId,r.reservationId);
    assert.throws(()=>l.reserve(input),/KEY_CONFLICT/);
    let reads=0;
    const bad=request(); Object.defineProperty(bad.args,'a',{enumerable:true,get(){reads++;return 1;}});
    assert.throws(()=>l.reserve(bad),/INVALID_DATA/);
    assert.throws(()=>l.reserve(new Proxy(request(),{})),/INVALID_DATA/); assert.equal(reads,0);
    assert.throws(()=>l.reserve(request({key:'key2'})),/ATTEMPT_CONFLICT/);
    assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2'})),/SCOPE_CONFLICT/);
  } finally { l.close(); }
  assert.throws(()=>l.get('key1'),/LEDGER_CLOSED/);
});
test('evidence correlation, authorization, abandonment and append-only reconciliation', t => {
  const d=temp(t), l=openLedger(d,options());
  try {
    let r=l.reserve(request()); r=l.intent(r.key,r.revision,r.permit);
    const e=evidence(r);
    assert.throws(()=>l.recordCompletion(r.key,r.revision,{...e,outcome:'provider_error'}),/UNTRUSTED_EVIDENCE/);
    assert.throws(()=>l.recordCompletion(r.key,r.revision,evidence(r,{connection:'other'})),/EVIDENCE_MISMATCH/);
    assert.throws(()=>l.abandon(r.key,r.revision,'unknown'),/OPERATOR_DENIED/);
    assert.throws(()=>l.uncertain(r.key,r.revision,'success'),/INVALID_REASON/);
    assert.throws(()=>l.uncertain(r.key,1,'timeout'),/REVISION_CONFLICT/);
    r=l.abandon(r.key,r.revision,'operator'); assert.equal(r.fenced,true);
    r=l.recordCompletion(r.key,r.revision,e); assert.equal(r.state,'abandoned'); assert.equal(r.fenced,true);
    const duplicate=l.recordCompletion(r.key,r.revision,e); assert.equal(duplicate.revision,r.revision);
    assert.throws(()=>l.reconcile(r.key,r.revision,e,'unknown'),/OPERATOR_DENIED/);
    r=l.reconcile(r.key,r.revision,e,'operator'); assert.equal(r.state,'reconciled'); assert.equal(r.fenced,false);
    assert.throws(()=>l.reconcile(r.key,r.revision,e,'operator'),/INVALID_TRANSITION/);
    assert.equal(l.reserve(request()).state,'reconciled');
  } finally { l.close(); }
  const db=new DatabaseSync(path.join(d,'ledger.sqlite'));
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM evidence').get().n,1);
    assert.throws(()=>db.exec("DELETE FROM evidence"),/APPEND_ONLY/);
    assert.throws(()=>db.exec("UPDATE audit SET kind='x'"),/APPEND_ONLY/);
    const dump=JSON.stringify(db.prepare('SELECT * FROM reservations').all());
    assert.doesNotMatch(dump,/"args"|\"a\":19|password/);
  } finally { db.close(); }
});
test('completion requires committed intent and verified evidence', t => {
  const l=openLedger(temp(t),options());
  try {
    let r=l.reserve(request());
    assert.throws(()=>l.recordCompletion(r.key,r.revision,evidence(r)),/NO_DISPATCH_INTENT/);
    r=l.uncertain(r.key,r.revision,'restart');
    assert.throws(()=>l.recordCompletion(r.key,r.revision,evidence(r)),/NO_DISPATCH_INTENT/);
    assert.equal(l.get(r.key).fenced,true);
  } finally { l.close(); }
});
test('failed reservation and completion commits preserve correct state', t => {
  let fault='before_reservation_commit', calls=0;
  const d=temp(t), l=openLedger(d,options({onBoundary:b=>{if(b===fault)throw Error('INJECTED');}}));
  try {
    assert.throws(()=>{const r=l.reserve(request()); calls++; return r;},/INJECTED/);
    assert.equal(calls,0); assert.equal(l.get('key1'),undefined);
    fault=''; let r=l.reserve(request()); r=l.intent(r.key,r.revision,r.permit); calls++;
    fault='before_completion_commit';
    assert.throws(()=>l.recordCompletion(r.key,r.revision,evidence(r)),/INJECTED/);
    assert.equal(l.get(r.key).fenced,true); assert.equal(l.get(r.key).state,'intent');
    assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2'})),/SCOPE_CONFLICT/);
    assert.equal(calls,1);
  } finally { l.close(); }
});
test('busy writer fails closed with no submission', t => {
  const d=temp(t), l=openLedger(d,options()), other=new DatabaseSync(path.join(d,'ledger.sqlite'));
  let calls=0;
  try {
    other.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
    assert.throws(()=>{l.reserve(request()); calls++;},/busy|locked/i);
    assert.equal(calls,0);
    other.exec('ROLLBACK'); assert.equal(l.get('key1'),undefined);
  } finally { try{other.exec('ROLLBACK');}catch{} other.close(); l.close(); }
});
test('unavailable directory, wrong key, corrupt and unsupported schema fail closed', t => {
  const d=temp(t);
  assert.throws(()=>openLedger(path.join(d,'missing'),options()));
  let l=openLedger(d,options()); l.close();
  assert.throws(()=>openLedger(d,options({key:Buffer.alloc(32,1)})),/KEY_MISMATCH/);
  const db=new DatabaseSync(path.join(d,'ledger.sqlite')); db.exec('PRAGMA user_version=99'); db.close();
  assert.throws(()=>openLedger(d,options()),/UNSUPPORTED_SCHEMA/);
  fs.writeFileSync(path.join(d,'ledger.sqlite'),'not a sqlite database');
  assert.throws(()=>openLedger(d,options()));
});
test('backup is consistent and restored database stays quarantined', t => {
  const root=temp(t), live=path.join(root,'live'), restore=path.join(root,'restore');
  fs.mkdirSync(live); fs.mkdirSync(restore);
  let l=openLedger(live,options()); let r=l.reserve(request()); r=l.intent(r.key,r.revision,r.permit);
  const backup=path.join(root,'backup.sqlite'); l.backup(backup);
  l.recordCompletion(r.key,r.revision,evidence(r)); l.close();
  fs.copyFileSync(backup,path.join(restore,'ledger.sqlite'));
  l=openLedger(restore,options({restored:true}));
  try {
    assert.equal(l.get('key1').state,'intent');
    assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2'})),/RECOVERY_HOLD/);
    assert.throws(()=>l.intent('key1',r.revision),/STALE_RESERVATION/);
  } finally { l.close(); }
  l=openLedger(restore,options());
  try { assert.throws(()=>l.reserve(request()),/RECOVERY_HOLD/); } finally { l.close(); }
});
test('exclusive ownership survives directory aliases and releases on process death', async t => {
  const root=temp(t), d=path.join(root,'actual'), alias=path.join(root,'alias'); fs.mkdirSync(d);
  fs.symlinkSync(d,alias,'junction');
  const p=child(d,'hold'); t.after(()=>kill(p));
  let ready=false, error; p.on('message',m=>{if(m.boundary==='hold')ready=true; if(m.error)error=m.error;});
  await waitFor(()=>ready||error,p); assert.equal(error,undefined);
  assert.throws(()=>openLedger(d,options()),/OWNER_BUSY/);
  assert.throws(()=>openLedger(alias,options()),/OWNER_BUSY/);
  await kill(p);
  const l=openLedger(alias,options()); l.close();
});
test('hard-linked database files are rejected', t => {
  const root=temp(t), d=path.join(root,'db'); fs.mkdirSync(d);
  const l=openLedger(d,options()); l.close();
  fs.linkSync(path.join(d,'ledger.sqlite'),path.join(root,'alias.sqlite'));
  assert.throws(()=>openLedger(d,options()),/UNSAFE_DATABASE_PATH/);
});
for (const [boundary,state,count] of [
  ['before_reservation_commit',undefined,0], ['after_reservation_commit','reserved',0],
  ['after_intent_commit','intent',0], ['during_submit','intent',1],
  ['after_response','intent',1], ['before_completion_commit','intent',1]
]) {
  test('process termination at '+boundary, async t => {
    const d=temp(t), p=child(d,boundary); t.after(()=>kill(p));
    await waitFor(()=>fs.existsSync(path.join(d,'boundary')),p);
    await kill(p);
    const log=path.join(d,'submissions.log');
    const submissions=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').length:0;
    assert.equal(submissions,count);
    const l=openLedger(d,options());
    try {
      if (l.recoveryStatus().required) {
        assert.throws(()=>l.reserve(request({key:'other',attempt:'other',tool:'system_status'})),/RECOVERY_REQUIRED/);
        const recovered=l.recover('operator');
        assert.equal(recovered.outcome,boundary.startsWith('before_')?'rolled_back':'committed');
      }
      const r=l.get('key1'); assert.equal(r?.state,state);
      if (r) {
        assert.equal(r.fenced,true); assert.equal(l.reserve(request()).reservationId,r.reservationId);
        assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2'})),/SCOPE_CONFLICT/);
      } else assert.equal(l.reserve(request()).state,'reserved');
    } finally { l.close(); }
  });
}

test('a reservation from a previous owner cannot be resumed or rejected as fresh', t => {
  const d=temp(t); let l=openLedger(d,options()); const r=l.reserve(request()); l.close();
  l=openLedger(d,options());
  try {
    assert.equal(l.reserve(request()).reservationId,r.reservationId);
    assert.throws(()=>l.intent(r.key,r.revision,r.permit),/STALE_RESERVATION/);
    assert.throws(()=>l.rejectBeforeIntent(r.key,r.revision),/STALE_RESERVATION/);
    assert.equal(l.get(r.key).fenced,true);
  } finally { l.close(); }
});

test('replayed reservations do not receive a dispatch permit', t => {
  const l=openLedger(temp(t),options());
  try {
    const first=l.reserve(request()), replay=l.reserve(request());
    assert.ok(first.permit); assert.equal(replay.permit,undefined);
    assert.throws(()=>l.intent(replay.key,replay.revision,{}),/STALE_RESERVATION/);
    assert.equal(l.intent(first.key,first.revision,first.permit).state,'intent');
    assert.throws(()=>l.intent(first.key,first.revision,first.permit),/STALE_RESERVATION/);
  } finally { l.close(); }
});

test('missing or emptied ledger never silently initializes a replacement', t => {
  const d=temp(t); let l=openLedger(d,options()); l.reserve(request()); l.close();
  const file=path.join(d,'ledger.sqlite'); fs.renameSync(file,file+'.saved');
  assert.throws(()=>openLedger(d,options()),/LEDGER_MISSING/);
  fs.writeFileSync(file,'');
  assert.throws(()=>openLedger(d,options()),/CORRUPT_LEDGER/);
});

test('conflicting verified evidence persists a recovery hold', t => {
  const d=temp(t); let l=openLedger(d,options());
  try {
    let r=l.reserve(request()); r=l.intent(r.key,r.revision,r.permit);
    r=l.abandon(r.key,r.revision,'operator');
    r=l.recordCompletion(r.key,r.revision,evidence(r));
    assert.throws(()=>l.reconcile(r.key,r.revision,evidence(r),'operator'),/EVIDENCE_CONFLICT/);
    assert.equal(l.get(r.key).fenced,true);
    assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2'})),/RECOVERY_HOLD/);
  } finally { l.close(); }
  l=openLedger(d,options());
  try { assert.throws(()=>l.reserve(request()),/RECOVERY_HOLD/); } finally { l.close(); }
});
