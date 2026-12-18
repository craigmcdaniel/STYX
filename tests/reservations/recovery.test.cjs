'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { openLedger } = require('../../bridge/reservations/ledger.cjs');
const { request, evidence, options } = require('./fixture.cjs');
function temp(t) {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'styx-recovery-'));
  t.after(()=>fs.rmSync(d,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  return d;
}
test('rejected revision checks preserve a valid permit', t => {
  const l=openLedger(temp(t),options());
  try {
    const r=l.reserve(request());
    assert.throws(()=>l.uncertain(r.key,99,'timeout'),/REVISION_CONFLICT/);
    assert.throws(()=>l.abandon(r.key,99,'operator'),/REVISION_CONFLICT/);
    assert.throws(()=>l.intent(r.key,99,r.permit),/REVISION_CONFLICT/);
    assert.throws(()=>l.rejectBeforeIntent(r.key,99,r.permit),/REVISION_CONFLICT/);
    assert.equal(l.intent(r.key,r.revision,r.permit).state,'intent');
  } finally { l.close(); }
});
for (const operation of ['reservation','intent','completion']) {
  test('lost '+operation+' acknowledgment blocks new work through restart', t => {
    const d=temp(t); let fault='';
    let l=openLedger(d,options({onBoundary:b=>{if(b===fault)throw Error('LOST_ACK');}}));
    let r;
    try {
      if(operation!=='reservation') r=l.reserve(request());
      if(operation==='completion') r=l.intent(r.key,r.revision,r.permit);
      fault='after_'+operation+'_commit';
      assert.throws(()=>{
        if(operation==='reservation') l.reserve(request());
        else if(operation==='intent') l.intent(r.key,r.revision,r.permit);
        else l.recordCompletion(r.key,r.revision,evidence(r));
      });
      assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2',tool:'system_status'})),/RECOVERY_REQUIRED/);
    } finally { l.close(); }
    l=openLedger(d,options());
    try {
      assert.throws(()=>l.reserve(request({key:'key2',attempt:'attempt2',tool:'system_status'})),/RECOVERY_REQUIRED/);
      assert.throws(()=>l.recover('unknown'),/OPERATOR_DENIED/);
      assert.equal(l.recover('operator').outcome,'committed');
      assert.equal(l.get('key1').state,operation==='reservation'?'reserved':operation==='intent'?'intent':'confirmed_success');
    } finally { l.close(); }
  });
}
test('exact authenticated completion replay tolerates the original revision after restart', t => {
  const d=temp(t); let l=openLedger(d,options());
  const first=l.reserve(request()), r=l.intent(first.key,first.revision,first.permit), e=evidence(r);
  const done=l.recordCompletion(r.key,r.revision,e); l.close();
  l=openLedger(d,options());
  try {
    assert.deepEqual(l.recordCompletion(r.key,r.revision,e),done);
    assert.throws(()=>l.recordCompletion(r.key,r.revision,evidence(r)),/REVISION_CONFLICT/);
    assert.throws(()=>l.recordCompletion(r.key,r.revision,{...e,outcome:'provider_error'}),/UNTRUSTED_EVIDENCE/);
    assert.throws(()=>l.reconcile(r.key,r.revision,e,'operator'),/REVISION_CONFLICT/);
  } finally { l.close(); }
});

test('known rollbacks preserve permits and leave no recovery boundary', t => {
  let fault='';
  const l=openLedger(temp(t),options({onBoundary:b=>{if(b===fault)throw Error('INJECTED');}}));
  try {
    const r=l.reserve(request());
    for (const [boundary,fn] of [
      ['before_intent_commit',()=>l.intent(r.key,r.revision,r.permit)],
      ['before_reject_commit',()=>l.rejectBeforeIntent(r.key,r.revision,r.permit)],
      ['before_uncertain_commit',()=>l.uncertain(r.key,r.revision,'timeout')],
      ['before_abandon_commit',()=>l.abandon(r.key,r.revision,'operator')]
    ]) {
      fault=boundary; assert.throws(fn,/INJECTED/);
      assert.equal(l.recoveryStatus().required,false);
      assert.equal(l.get(r.key).state,'reserved');
    }
    fault=''; assert.equal(l.intent(r.key,r.revision,r.permit).state,'intent');
  } finally { l.close(); }
});
test('a recovery acknowledgment can itself be lost without duplicating audit', t => {
  const { DatabaseSync }=require('node:sqlite');
  const d=temp(t); let fault='after_reservation_commit';
  let l=openLedger(d,options({onBoundary:b=>{if(b===fault)throw Error('LOST_ACK');}}));
  assert.throws(()=>l.reserve(request()),/COMMIT_OUTCOME_UNKNOWN/);
  fault='after_recovery_commit';
  assert.throws(()=>l.recover('operator'),/LOST_ACK/);
  assert.equal(l.recoveryStatus().required,true); l.close();
  l=openLedger(d,options());
  assert.equal(l.recover('operator').outcome,'committed'); l.close();
  const db=new DatabaseSync(path.join(d,'ledger.sqlite'));
  try { assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE kind='transaction_recovered'").get().n,1); }
  finally { db.close(); }
});
test('lost completion acknowledgment recovers then replays without another write', t => {
  const { DatabaseSync }=require('node:sqlite');
  const d=temp(t); let fault='';
  let l=openLedger(d,options({onBoundary:b=>{if(b===fault)throw Error('LOST_ACK');}}));
  const first=l.reserve(request()), r=l.intent(first.key,first.revision,first.permit), e=evidence(r);
  fault='after_completion_commit';
  assert.throws(()=>l.recordCompletion(r.key,r.revision,e),/COMMIT_OUTCOME_UNKNOWN/);
  assert.throws(()=>l.recordCompletion(r.key,r.revision,e),/RECOVERY_REQUIRED/); l.close();
  l=openLedger(d,options());
  try {
    l.recover('operator');
    const before=l.get(r.key);
    assert.deepEqual(l.recordCompletion(r.key,r.revision,e),before);
    assert.throws(()=>l.recordCompletion(r.key,r.revision,evidence(r)),/REVISION_CONFLICT/);
    assert.throws(()=>l.reconcile(r.key,r.revision,e,'operator'),/REVISION_CONFLICT/);
    assert.deepEqual(l.get(r.key),before);
  } finally { l.close(); }
  const db=new DatabaseSync(path.join(d,'ledger.sqlite'));
  try {
    assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE kind='confirmed'").get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM evidence').get().n,1);
  } finally { db.close(); }
});
test('schema version 1 migrates without losing reservations or fences', t => {
  const { DatabaseSync }=require('node:sqlite');
  const d=temp(t); let l=openLedger(d,options()); const r=l.reserve(request()); l.close();
  const db=new DatabaseSync(path.join(d,'ledger.sqlite'));
  db.exec('DROP TABLE transaction_recovery; DROP TABLE transaction_log; PRAGMA user_version=1'); db.close();
  l=openLedger(d,options());
  try {
    assert.equal(l.get(r.key).reservationId,r.reservationId);
    assert.throws(()=>l.reserve(request({key:'other',attempt:'other'})),/SCOPE_CONFLICT/);
    assert.throws(()=>l.intent(r.key,r.revision,r.permit),/STALE_RESERVATION/);
  } finally { l.close(); }
  const check=new DatabaseSync(path.join(d,'ledger.sqlite'));
  try { assert.equal(check.prepare('PRAGMA user_version').get().user_version,2); } finally { check.close(); }
});

test('tampered recovery marker cannot clear the boundary', t => {
  const d=temp(t); let l=openLedger(d,options({onBoundary:b=>{if(b==='after_reservation_commit')throw Error('LOST_ACK');}}));
  assert.throws(()=>l.reserve(request()),/COMMIT_OUTCOME_UNKNOWN/); l.close();
  const marker=path.join(d,'transaction.pending'), original=fs.readFileSync(marker,'utf8');
  const changed=JSON.parse(original); changed.label='intent'; fs.writeFileSync(marker,JSON.stringify(changed));
  l=openLedger(d,options());
  try {
    assert.throws(()=>l.recover('operator'),/INVALID_RECOVERY_MARKER/);
    assert.throws(()=>l.reserve(request({key:'other',attempt:'other'})),/RECOVERY_REQUIRED/);
    fs.writeFileSync(marker,original);
    assert.equal(l.recover('operator').outcome,'committed');
  } finally { l.close(); }
});
test('duplicate receipt across reservations persists a hold', t => {
  const l=openLedger(temp(t),options());
  try {
    let a=l.reserve(request()); a=l.intent(a.key,a.revision,a.permit);
    const ea=evidence(a); l.recordCompletion(a.key,a.revision,ea);
    let b=l.reserve(request({key:'other',attempt:'other',tool:'system_status'}));
    b=l.intent(b.key,b.revision,b.permit);
    assert.throws(()=>l.recordCompletion(b.key,b.revision,evidence(b,{receiptId:ea.receiptId})),/EVIDENCE_CONFLICT/);
    assert.equal(l.get(b.key).fenced,true);
    assert.throws(()=>l.assertOwnership(),/RECOVERY_HOLD/);
    assert.throws(()=>l.reserve(request({key:'third',attempt:'third',tool:'third'})),/RECOVERY_HOLD/);
  } finally { l.close(); }
});

for (const boundary of ['before_migration_commit','after_migration_commit']) {
  test('process termination at '+boundary+' recovers the schema boundary', async t => {
    const { DatabaseSync }=require('node:sqlite');
    const { fork }=require('node:child_process');
    const d=temp(t); let l=openLedger(d,options()); const r=l.reserve(request()); l.close();
    const db=new DatabaseSync(path.join(d,'ledger.sqlite'));
    db.exec('DROP TABLE transaction_recovery; DROP TABLE transaction_log; PRAGMA user_version=1'); db.close();
    const p=fork(path.join(__dirname,'worker.cjs'),[d,boundary],{stdio:['ignore','ignore','ignore','ipc']});
    const stop=async()=>{
      if(p.exitCode!==null||p.signalCode!==null)return;
      const exited=new Promise(resolve=>p.once('exit',resolve)); p.kill(); await exited;
    };
    t.after(stop);
    for(let i=0;i<200&&!fs.existsSync(path.join(d,'boundary'));i++) {
      if(p.exitCode!==null||p.signalCode!==null)throw Error('WORKER_EXITED');
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.ok(fs.existsSync(path.join(d,'boundary'))); await stop();
    l=openLedger(d,options());
    try {
      assert.equal(l.recoveryStatus().required,true);
      assert.equal(l.recover('operator').outcome,boundary.startsWith('before_')?'rolled_back':'committed');
      assert.equal(l.get(r.key).reservationId,r.reservationId);
      assert.throws(()=>l.reserve(request({key:'other',attempt:'other'})),/SCOPE_CONFLICT/);
    } finally { l.close(); }
    const check=new DatabaseSync(path.join(d,'ledger.sqlite'));
    try { assert.equal(check.prepare('PRAGMA user_version').get().user_version,2); }
    finally { check.close(); }
  });
}

test('SQLite commit failure followed by a successful rollback is definitive', t => {
  const { DatabaseSync }=require('node:sqlite');
  const d=temp(t), l=openLedger(d,options());
  const db=new DatabaseSync(path.join(d,'ledger.sqlite'));
  try {
    db.exec("CREATE TABLE test_parent(id INTEGER PRIMARY KEY);" +
      "CREATE TABLE test_child(id INTEGER REFERENCES test_parent(id) DEFERRABLE INITIALLY DEFERRED);" +
      "CREATE TRIGGER test_intent AFTER UPDATE OF state ON reservations WHEN NEW.state='intent' " +
      "BEGIN INSERT INTO test_child VALUES(123); END");
    const r=l.reserve(request());
    assert.throws(()=>l.intent(r.key,r.revision,r.permit),/FOREIGN KEY/i);
    assert.equal(l.recoveryStatus().required,false);
    assert.equal(l.get(r.key).state,'reserved');
    db.exec('DROP TRIGGER test_intent');
    assert.equal(l.intent(r.key,r.revision,r.permit).state,'intent');
  } finally { db.close(); l.close(); }
});
