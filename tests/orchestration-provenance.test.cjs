'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJournal } = require('../bridge/execution-journal.cjs');
const { createRegistry } = require('../bridge/provider-registry.cjs');
const { SequentialCoordinator } = require('../bridge/orchestration/coordinator.cjs');
const { validateRecord, validateTrace } = require('../bridge/orchestration/contracts.cjs');
const { RunEvents, elapsedMs } = require('../bridge/orchestration/events.cjs');
const { plan, gateway, ids, uuid, ManualClock } = require('./fixtures/synthetic-orchestration.cjs');

async function run(hooks = {}, options = {}) {
  const g = gateway(hooks);
  const engine = new SequentialCoordinator({ gateway: g, clock: new ManualClock(), idFactory: ids(), ...options });
  const id = engine.start(plan(), { idempotencyKey: 'example' }).run.runId;
  return { engine, g, snapshot: await engine.wait(id), id };
}
function trace(snapshot) {
  const results = snapshot.results.map((r, i) => r.status === 'succeeded'
    ? { ...r, value: i === 0 ? 'Online' : 42 } : r);
  return [plan(), snapshot.run, ...snapshot.attempts, ...snapshot.authorizations,
    ...results, ...snapshot.receipts, ...snapshot.events];
}

test('correlated simulation has distinct identities and no production journal IDs', async () => {
  const { snapshot: s, g } = await run();
  assert.equal(s.run.status, 'succeeded');
  assert.deepEqual(g.calls.map(c => c.slice(0, 2)), [
    ['authorize', 'status'], ['invoke', 'status'], ['authorize', 'sum'], ['invoke', 'sum']
  ]);
  assert.equal(s.receipts.length, 2);
  const identities = [s.run.runId, ...s.attempts.map(x => x.attemptId),
    ...s.receipts.map(x => x.receiptId), ...s.events.map(x => x.eventId)];
  assert.equal(new Set(identities).size, identities.length);
  for (const [i, receipt] of s.receipts.entries()) {
    assert.equal(receipt.source, 'simulation');
    assert.equal(receipt.evidence, 'observed');
    assert.equal(receipt.runId, s.run.runId);
    assert.equal(receipt.attemptId, s.attempts[i].attemptId);
    assert.equal(receipt.receiptId, s.attempts[i].receiptId);
    assert.ok(!Object.hasOwn(receipt, 'journalId'));
    assert.ok(!Object.hasOwn(receipt, 'value'));
  }
  assert.equal(s.events.filter(e => e.type === 'run_finished').length, 1);
  assert.equal(validateTrace(trace(s)).length, trace(s).length);
});

test('trace rejects missing, mismatched, duplicate and incorrectly sourced receipts', async () => {
  const { snapshot } = await run();
  for (const mutate of [
    a => a.splice(a.findIndex(x => x.kind === 'receipt'), 1),
    a => a.find(x => x.kind === 'receipt').attemptId = uuid(999),
    a => a.find(x => x.kind === 'receipt').runId = uuid(999),
    a => a.find(x => x.kind === 'receipt').capability.toolName = 'add',
    a => a.find(x => x.kind === 'receipt').source = 'registry',
    a => a.find(x => x.kind === 'receipt').journalId = uuid(999),
    a => a.find(x => x.kind === 'receipt').receiptId = a.find(x => x.kind === 'run').runId,
    a => a.find(x => x.kind === 'event' && x.type === 'step_finished').durationMs++,
    a => a.find(x => x.kind === 'event' && x.type === 'step_finished').receiptId = uuid(999),
    a => a.push(structuredClone(a.find(x => x.kind === 'receipt')))
  ]) {
    const records = structuredClone(trace(snapshot));
    mutate(records);
    assert.throws(() => validateTrace(records));
  }
});

test('denied and skipped steps have no invocation receipts', async () => {
  const { snapshot: denied, g } = await run({ authorize: () => ({
    decision: 'denied', reason: 'unapproved', policyVersion: 'v1'
  }) });
  assert.equal(denied.run.status, 'denied');
  assert.deepEqual(denied.attempts.map(a => a.status), ['denied', 'skipped']);
  assert.deepEqual(denied.receipts, []);
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 0);
  validateTrace(trace(denied));
  const { snapshot: failed } = await run({ invoke: () => 'Offline' });
  assert.equal(failed.run.status, 'failed');
  assert.equal(failed.receipts[0].outcome, 'success');
  assert.equal(failed.results[0].code, 'invalid_result');
  assert.equal(failed.receipts.length, 1);
  validateTrace(trace(failed));
});

test('duration uses monotonic time when wall clock moves backwards', async () => {
  const clock = new ManualClock(); let mono = 0;
  clock.monotonic = () => mono;
  const { snapshot: s } = await run({ invoke: r => {
    mono += 42; clock.time -= 60000;
    return r.stepId === 'status' ? 'Online' : 42;
  } }, { clock });
  assert.equal(s.run.status, 'succeeded');
  assert.deepEqual(s.receipts.map(r => r.durationMs), [42, 42]);
  assert.ok(Date.parse(s.receipts[0].finishedAt) < Date.parse(s.receipts[0].startedAt));
  assert.equal(s.events.at(-1).durationMs, 84);
  validateTrace(trace(s));
  assert.throws(() => elapsedMs(10, 9));
});

test('timeout is inferred and no automatic retry occurs', async () => {
  let resolve;
  const pending = new Promise(yes => { resolve = yes; });
  const clock = new ManualClock(); clock.monotonic = () => clock.time;
  const g = gateway({ invoke: () => pending });
  const engine = new SequentialCoordinator({ gateway: g, clock, idFactory: ids(), timeoutMs: 10 });
  const id = engine.start(plan(), { idempotencyKey: 'timeout' }).run.runId;
  for (let i = 0; i < 100 && !g.calls.some(c => c[0] === 'invoke'); i++) await new Promise(yes => setImmediate(yes));
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 1);
  clock.advance(10);
  const s = await engine.wait(id);
  assert.equal(s.results[0].code, 'indeterminate');
  assert.equal(s.receipts[0].outcome, 'indeterminate');
  assert.equal(s.receipts[0].evidence, 'inferred');
  validateTrace(trace(s));
  resolve('Online');
  assert.equal(g.calls.filter(c => c[0] === 'invoke').length, 1);
  assert.deepEqual(engine.get(id), s);
});

test('event windows report gaps and return detached metadata', async () => {
  const { engine, snapshot: s, id } = await run({}, { eventLimit: 3 });
  assert.equal(s.events.length, 3);
  const page = engine.getEvents(id, 0);
  assert.deepEqual(page.gap, { from: 1, to: page.firstAvailableSequence - 1 });
  assert.equal(page.events.at(-1).type, 'run_finished');
  assert.equal(page.latestSequence, page.events.at(-1).sequence);
  assert.deepEqual(engine.getEvents(id, page.latestSequence).events, []);
  assert.equal(engine.getEvents(id, page.firstAvailableSequence - 1).gap, null);
  assert.throws(() => engine.getEvents(id, page.latestSequence + 1));
  page.events[0].status = 'tampered'; s.receipts[0].source = 'registry';
  assert.notEqual(engine.getEvents(id).events[0].status, 'tampered');
  assert.equal(engine.get(id).receipts[0].source, 'simulation');
});

test('event history closes after exactly one terminal event', () => {
  const history = new RunEvents(1);
  history.append({ type: 'run_started' });
  history.append({ type: 'run_finished' });
  assert.throws(() => history.append({ type: 'run_finished' }));
  assert.deepEqual(history.page().gap, { from: 1, to: 1 });
});

test('concurrent journal completion records once and returns detached receipts', async () => {
  let wall = 100000, mono = 5;
  const journal = createJournal(2, { now: () => wall, monotonic: () => mono, idFactory: () => uuid(50) });
  const finish = journal.begin('python-example', 'add');
  wall -= 5000; mono += 20;
  const [a, b] = await Promise.all([
    Promise.resolve().then(() => finish('allowed', 'success')),
    Promise.resolve().then(() => finish('denied', 'denied'))
  ]);
  assert.deepEqual(a, b);
  assert.equal(a.journalId, journal.list()[0].id);
  assert.equal(a.durationMs, 20);
  assert.equal(journal.list().length, 1);
  a.outcome = 'modified';
  assert.equal(finish('allowed', 'failed').outcome, 'success');
  assert.equal(journal.list()[0].outcome, 'success');
  assert.deepEqual(Object.keys(journal.list()[0]).sort(),
    ['id', 'provider', 'tool', 'startedAt', 'finishedAt', 'durationMs', 'decision', 'outcome'].sort());
});

test('real authorized Python MCP receipts preserve legacy responses and denial behavior',
  { skip: !process.env.STYX_PYTHON_EXAMPLE }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styx-receipts-'));
    const registry = createRegistry({ file: path.join(dir, 'registry.json') });
    t.after(() => { registry.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    await registry.act('add', { id: 'python-example', name: 'Python', transport: 'stdio',
      enabled: true, approvedTools: ['add', 'system_status'] });
    await registry.act('connect', { id: 'python-example' });
    const input = { id: 'python-example', name: 'add', arguments: { a: 19, b: 23 } };
    const success = await registry.invokeWithReceipt(input);
    assert.equal(success.ok, true);
    assert.equal(success.receipt.source, 'registry');
    assert.equal(success.receipt.journalId, registry.history()[0].id);
    assert.equal(success.receipt.outcome, 'success');
    assert.ok(!JSON.stringify(success.receipt).includes('"arguments"'));
    assert.ok(!Object.hasOwn(success.receipt, 'result'));
    const legacy = await registry.act('invoke', input);
    assert.deepEqual(Object.keys(legacy), ['result']);
    const failed = await registry.invokeWithReceipt({ ...input, arguments: { a: 'private-marker', b: 23 } });
    assert.equal(failed.ok, false);
    assert.equal(failed.receipt.outcome, 'failed');
    const denied = await registry.invokeWithReceipt({ ...input, name: 'private-marker' });
    assert.equal(denied.ok, false);
    assert.equal(denied.receipt.decision, 'denied');
    assert.equal(denied.receipt.journalId, registry.history()[0].id);
    assert.ok(!JSON.stringify([failed.receipt, denied.receipt, registry.history()]).includes('private-marker'));
    assert.equal(registry.history().length, 4);
    await assert.rejects(registry.act('invoke', { ...input, name: 'private-marker' }), /not approved/);
  });

test('registry receipts preserve tool errors and transport failures without exposing errors', async t => {
  const client = require('../bridge/styx-client.cjs');
  const registryModule = require.resolve('../bridge/provider-registry.cjs');
  const previousModule = require.cache[registryModule];
  const original = client.connectStdio;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styx-receipt-errors-'));
  let registry, mode = 'tool';
  try {
    client.connectStdio = async () => ({
      tools: [], connected: () => true, close() {},
      async call() {
        if (mode === 'tool') return { isError: true, content: [{ type: 'text', text: 'private-marker' }] };
        throw Error('private-marker');
      }
    });
    delete require.cache[registryModule];
    const { createRegistry: fresh } = require(registryModule);
    registry = fresh({ file: path.join(dir, 'registry.json'), python: process.execPath });
    await registry.act('add', { id: 'python-example', name: 'Python', transport: 'stdio', enabled: true, approvedTools: ['add'] });
    await registry.act('connect', { id: 'python-example' });
    const input = { id: 'python-example', name: 'add', arguments: { a: 19, b: 23 } };
    const tool = await registry.invokeWithReceipt(input);
    assert.equal(tool.receipt.outcome, 'tool-error');
    assert.equal(tool.ok, false);
    assert.ok(!Object.hasOwn(tool, 'response'));
    assert.equal((await registry.act('invoke', input)).result.isError, true);
    mode = 'transport';
    const failed = await registry.invokeWithReceipt(input);
    assert.equal(failed.ok, false);
    assert.equal(failed.receipt.outcome, 'failed');
    assert.ok(!JSON.stringify(failed).includes('private-marker'));
    await assert.rejects(registry.act('invoke', input), /private-marker/);
    assert.equal(registry.history().length, 4);
    assert.ok(!JSON.stringify(registry.history()).includes('private-marker'));
  } finally {
    registry?.close();
    client.connectStdio = original;
    require.cache[registryModule] = previousModule;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('registry source requires a distinct journal ID and a live plan', async () => {
  const { snapshot } = await run();
  const records = trace(snapshot);
  const livePlan = require('./fixtures/synthetic-orchestration.cjs').plan(undefined, 'live');
  records[0] = livePlan;
  records.find(x => x.kind === 'run').planId = livePlan.planId;
  for (const [i, receipt] of records.filter(x => x.kind === 'receipt').entries()) {
    receipt.source = 'registry';
    receipt.journalId = uuid(800 + i);
  }
  validateTrace(records);
  const wrong = structuredClone(records);
  wrong.filter(x => x.kind === 'receipt')[1].journalId = uuid(800);
  assert.throws(() => validateTrace(wrong));
  const missing = structuredClone(records);
  delete missing.find(x => x.kind === 'receipt').journalId;
  assert.throws(() => validateTrace(missing));
  // These are contract fixtures only. No live coordinator or provider is connected.
});

test('checked-in synthetic examples reproduce and validate', async () => {
  const { buildExamples } = require('./fixtures/provenance-examples.cjs');
  const stored = require('../research/styx-1.5/provenance-examples.json');
  assert.deepEqual(await buildExamples(), stored);
  assert.deepEqual(stored.examples.map(x => x.snapshot.run.status), ['succeeded', 'denied', 'failed', 'cancelled']);
  for (const example of stored.examples) {
    const s = example.snapshot;
    const results = s.results.map((r, i) => r.status === 'succeeded' ? { ...r, value: i === 0 ? 'Online' : 42 } : r);
    validateTrace([example.plan, s.run, ...s.attempts, ...s.authorizations, ...results, ...s.receipts, ...s.events]);
    assert.equal(s.events.filter(e => e.type === 'run_finished').length, 1);
  }
});
