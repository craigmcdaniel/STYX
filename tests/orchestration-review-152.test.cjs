'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RunEvents } = require('../bridge/orchestration/events.cjs');
const { createJournal } = require('../bridge/execution-journal.cjs');
const { SequentialCoordinator } = require('../bridge/orchestration/coordinator.cjs');
const { plan, gateway, ids, ManualClock } = require('./fixtures/synthetic-orchestration.cjs');

test('event insertion and return values cannot mutate retained history', () => {
  const history = new RunEvents();
  const input = { type: 'run_started', status: 'running', metadata: { nested: 'original' } };
  const returned = history.append(input);
  returned.sequence = 99;
  returned.metadata.nested = 'returned mutation';
  input.metadata.nested = 'input mutation';
  const page = history.page();
  assert.equal(page.firstAvailableSequence, 1);
  assert.equal(page.latestSequence, 1);
  assert.equal(page.gap, null);
  assert.deepEqual(page.events[0], {
    type: 'run_started', status: 'running', metadata: { nested: 'original' }, sequence: 1
  });
});

test('journal rejects invalid and duplicate UUIDs and invalid monotonic readings', () => {
  const invalidId = createJournal(2, { idFactory: () => 'duplicate', monotonic: () => 0 });
  assert.throws(() => invalidId.begin('python-example', 'add'), e => e.code === 'JOURNAL_ID');
  assert.equal(invalidId.list().length, 0);
  let mono = NaN;
  const badClock = createJournal(2, { idFactory: () => '00000000-0000-5000-8000-000000000001', monotonic: () => mono });
  assert.throws(() => badClock.begin('python-example', 'add'), e => e.code === 'JOURNAL_CLOCK');
  assert.equal(badClock.list().length, 0);
  mono = 1;
  const valid = createJournal(2, { idFactory: () => '00000000-0000-5000-8000-000000000002', monotonic: () => mono });
  const finish = valid.begin('python-example', 'add');
  assert.throws(() => valid.begin('python-example', 'add'), e => e.code === 'JOURNAL_ID_CONFLICT');
  mono = NaN;
  assert.throws(() => finish('allowed', 'success'), e => e.code === 'JOURNAL_CLOCK');
  assert.equal(valid.list().length, 0);
  mono = 2;
  assert.equal(finish('allowed', 'success').durationMs, 1);
  assert.equal(finish('denied', 'denied').outcome, 'success');
  assert.equal(valid.list().length, 1);
});

test('coordinator recovery preserves the last published event cursor', async () => {
  let resolve;
  const pending = new Promise(yes => { resolve = yes; });
  const clock = new ManualClock();
  clock.monotonic = () => clock.time;
  const g = gateway({ invoke: () => pending });
  const engine = new SequentialCoordinator({ gateway: g, clock, idFactory: ids(), timeoutMs: 100 });
  const id = engine.start(plan(), { idempotencyKey: 'cursor' }).run.runId;
  for (let i = 0; i < 100 && !g.calls.some(c => c[0] === 'invoke'); i++) await new Promise(yes => setImmediate(yes));
  assert.equal(engine.getEvents(id).latestSequence, 3);
  clock.now = () => NaN;
  resolve('Online');
  const result = await engine.wait(id);
  assert.equal(result.fault.code, 'COORDINATOR_FAILURE');
  assert.equal(result.fault.dispatchMayHaveOccurred, true);
  assert.doesNotThrow(() => engine.getEvents(id, 3));
  assert.equal(engine.getEvents(id, 3).latestSequence, 3);
  assert.equal(engine.getEvents(id, 3).events.length, 0);
  assert.equal(engine.getEvents(id, 3).cursorInvalidated, true);
  assert.equal(engine.getEvents(id, 3).gap, null);
  assert.deepEqual(engine.getEvents(id, 2).gap, { from: 3, to: 3 });
  assert.equal(engine.get(id).eventWindow.latestSequence, 3);
  assert.equal(engine.get(id).eventWindow.cursorInvalidated, true);
  assert.deepEqual(engine.start(plan(), { idempotencyKey: 'cursor' }), result);
});

test('journal reservations expire, respect retention, and reject unsafe durations', () => {
  const { RESERVATION_TTL_MS } = require('../bridge/execution-journal.cjs');
  let mono = 0, idIndex = 0;
  const ids = [
    '00000000-0000-5000-8000-000000000011',
    '00000000-0000-5000-8000-000000000012',
    '00000000-0000-5000-8000-000000000013'
  ];
  const j = createJournal(1, { now: () => 1000, monotonic: () => mono, idFactory: () => ids[idIndex++] });
  const oldFinish = j.begin('python-example', 'add');
  oldFinish('allowed', 'success');
  const evict = j.begin('python-example', 'add');
  evict('allowed', 'success');
  idIndex = 0;
  assert.throws(() => oldFinish('allowed', 'success'), e => e.code === 'JOURNAL_RESERVATION_EXPIRED');
  // The first identity can be reused after its completed entry leaves retention.
  const reused = j.begin('python-example', 'add');
  reused('allowed', 'success');
  assert.equal(j.list().length, 1);

  mono += 1;
  const pending = j.begin('python-example', 'add');
  mono += RESERVATION_TTL_MS;
  assert.throws(() => pending('allowed', 'success'), e => e.code === 'JOURNAL_RESERVATION_EXPIRED');
  assert.equal(j.list().length, 1);

  const unsafe = createJournal(1, { now: () => 1000, monotonic: () => mono, idFactory: () => ids[2] });
  const finish = unsafe.begin('python-example', 'add');
  mono += Number.MAX_SAFE_INTEGER + 100;
  assert.throws(() => finish('allowed', 'success'), e => e.code === 'JOURNAL_CLOCK');
  assert.equal(unsafe.list().length, 0);
});

test('registry journal failure after provider call reports dispatch uncertainty and preserves legacy result', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const journalModule = require('../bridge/execution-journal.cjs');
  const client = require('../bridge/styx-client.cjs');
  const registryPath = require.resolve('../bridge/provider-registry.cjs');
  const priorRegistry = require.cache[registryPath];
  const originalCreateJournal = journalModule.createJournal;
  const originalConnect = client.connectStdio;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styx-journal-failure-'));
  let calls = 0, registry;
  try {
    journalModule.createJournal = () => ({
      begin: () => () => { throw Object.assign(Error('private journal failure'), { code: 'JOURNAL_CLOCK' }); },
      list: () => []
    });
    client.connectStdio = async () => ({
      tools: [], connected: () => true, close() {},
      async call() { calls++; return { structuredContent: { result: 42 } }; }
    });
    delete require.cache[registryPath];
    const { createRegistry } = require(registryPath);
    registry = createRegistry({ file: path.join(dir, 'registry.json'), python: process.execPath });
    await registry.act('add', { id: 'python-example', name: 'Python', transport: 'stdio', enabled: true, approvedTools: ['add'] });
    await registry.act('connect', { id: 'python-example' });
    const input = { id: 'python-example', name: 'add', arguments: { a: 19, b: 23 } };
    const receiptFailure = await registry.invokeWithReceipt(input);
    assert.deepEqual(receiptFailure, {
      ok: false, journalFailure: { code: 'JOURNAL_COMPLETION_FAILED', dispatchMayHaveOccurred: true }
    });
    assert.equal(calls, 1);
    const legacy = await registry.act('invoke', input);
    assert.equal(legacy.result.structuredContent.result, 42);
    assert.equal(calls, 2);
  } finally {
    registry?.close();
    journalModule.createJournal = originalCreateJournal;
    client.connectStdio = originalConnect;
    require.cache[registryPath] = priorRegistry;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
