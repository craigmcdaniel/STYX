'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { openLedger } = require('../../bridge/reservations/ledger.cjs');
const { request, evidence, options } = require('./fixture.cjs');
const [dir, target] = process.argv.slice(2);
function stopAt(boundary) {
  if (boundary !== target) return;
  fs.writeFileSync(path.join(dir, 'boundary'), boundary);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
try {
  const ledger = openLedger(dir, options({ onBoundary:stopAt }));
  if (target === 'hold') {
    process.send({ boundary:'hold' }); setInterval(() => {}, 1000);
  } else {
    let r = ledger.reserve(request());
    r = ledger.intent(r.key, r.revision, r.permit);
    fs.appendFileSync(path.join(dir, 'submissions.log'), 'submit\n');
    stopAt('during_submit');
    const e = evidence(r);
    stopAt('after_response');
    ledger.recordCompletion(r.key, r.revision, e);
    ledger.close(); process.exit(0);
  }
} catch (e) {
  if (process.send) process.send({ error:e.message });
  process.exit(1);
}
