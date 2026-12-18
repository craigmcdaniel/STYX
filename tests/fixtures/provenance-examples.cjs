'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SequentialCoordinator } = require('../../bridge/orchestration/coordinator.cjs');
const { plan, gateway, uuid, ManualClock } = require('./synthetic-orchestration.cjs');

async function buildExamples() {
  const examples = [];
  const cases = ['success', 'denied', 'invalid_result', 'cancelled'];
  for (const [index, name] of cases.entries()) {
    const clock = new ManualClock();
    clock.monotonic = () => clock.time;
    let engine, n = index * 1000;
    const g = gateway({
      authorize(request) {
        return name === 'denied' && request.stepId === 'sum'
          ? { decision: 'denied', reason: 'unapproved', policyVersion: 'synthetic-v1' }
          : { decision: 'allowed', reason: 'approved', policyVersion: 'synthetic-v1' };
      },
      invoke(request) {
        clock.time += 5;
        if (name === 'cancelled' && request.stepId === 'status') engine.cancel(request.runId);
        if (request.stepId === 'status') return name === 'invalid_result' ? 'Offline' : 'Online';
        return request.args.a + request.args.b;
      }
    });
    engine = new SequentialCoordinator({ gateway: g, clock, idFactory: () => uuid(++n) });
    const p = plan();
    const id = engine.start(p, { idempotencyKey: name }).run.runId;
    examples.push({ name, plan: p, snapshot: await engine.wait(id) });
  }
  return { description: 'Synthetic simulation only. Receipts describe gateway observations, not live journal entries.', examples };
}

if (require.main === module) {
  buildExamples().then(data => {
    const json = JSON.stringify(data, null, 2) + '\n';
    if (process.argv.includes('--write')) {
      fs.writeFileSync(path.resolve(__dirname, '../../research/styx-1.5/provenance-examples.json'), json);
    } else process.stdout.write(json);
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { buildExamples };
