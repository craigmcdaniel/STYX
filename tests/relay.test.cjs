'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const Relay = require('../dist/engine.js'),
  Snap = require('../dist/snapshot.js'),
  config = require('../dist/config.js');
const T = Date.UTC(2026, 11, 17, 10, 30, 0),
  snap = Relay.find('snapshot'),
  book = Relay.find('bookkeeper');
function make(options = {}) {
  const sim = Relay.createSimulator(T);
  Object.assign(sim.parameters.snapshot, options);
  const r = sim.dispatch(snap, 'start', 'Manual', T).run;
  return { sim, r, c: r.capture };
}
test('default synchronized 60 s and nine visible phase boundaries', () => {
  const { sim, r, c } = make();
  assert.equal(c.stop - c.start, 60000);
  assert.equal(c.sources.length, 12);
  c.dates.forEach((t, i) => {
    sim.tick(t);
    assert.equal(Snap.progress(c, t).index, i);
    assert.equal(r.status, i === 0 ? 'Queued' : i === 8 ? 'Success' : 'Running');
  });
  const d = sim.archive[0];
  assert.equal(d.id, r.dataset);
  assert.equal(d.status, 'Complete');
  assert.ok(d.records.every((row) => row[0] >= d.start && row[0] < d.end));
  assert.ok(d.sources.every((s) => s.count === s.expected && !s.error));
  assert.equal(d.records.filter((r) => r[1] === 'appliance-1' && r[2] === 'power').length, 30);
  assert.ok(sim.logs(r).some((l) => l.line.includes(c.id)));
});
test('10Ã— speed preserves the full synthetic window and sampling interval', () => {
  const { sim, r, c } = make({ speed: 10, include: ['appliance-1', 'prom'] });
  sim.tick(T + 10800);
  assert.equal(r.status, 'Success');
  assert.equal(c.stop - c.start, 60000);
  assert.equal(sim.archive[0].sources.length, 2);
  assert.equal(sim.archive[0].records.length, 252);
});
test('failure leaves 21 expected observations missing and never pads the gap', () => {
  const { sim, r, c } = make({ failure: 'appliance-1' });
  sim.tick(c.dates.at(-1));
  const d = sim.archive[0],
    s = d.sources.find((x) => x.id === 'appliance-1');
  assert.equal(r.status, 'Partial');
  assert.equal(s.state, 'Dropped');
  assert.equal(s.expected - s.count, 21);
  assert.ok(d.records.filter((row) => row[1] === 'appliance-1').every((row) => row[0] < c.start + 30000));
  assert.ok(sim.logs(r).some((l) => l.kind === 'WARN'));
});
test('offline single-source capture is failed with zero rows', () => {
  const { sim, r, c } = make({ include: ['message-broker'], failure: 'message-broker', fault: 'offline' });
  sim.tick(c.dates[8]);
  assert.equal(r.status, 'Failed');
  assert.equal(sim.archive[0].records.length, 0);
});
test('stop at every lifecycle stage including before discovery', () => {
  for (let i = 0; i < 8; i++) {
    const { sim, r, c } = make(),
      at = c.dates[i] + 140;
    sim.tick(at);
    assert.equal(sim.dispatch(snap, 'stop', 'Terminal', at, r.id).ok, true);
    assert.equal(r.status, 'Stopping');
    sim.tick(at + 1200);
    assert.equal(r.status, 'Stopped');
    if (i < 3) assert.equal(r.dataset, undefined);
    else {
      assert.equal(sim.archive[0].status, 'Cancelled');
      assert.ok(sim.archive[0].records.every((row) => row[0] < at));
    }
  }
});
test('terminal, manual and webhook paths share a state machine and prevent duplicate starts and stale stops', () => {
  const sim = Relay.createSimulator(T);
  assert.equal(sim.request(book, 'start').operation, 'read_instructions');
  assert.equal(sim.dispatch(book, 'info', 'Terminal', T).ok, true);
  const r = sim.dispatch(book, 'start', 'Terminal', T).run;
  assert.equal(sim.dispatch(book, 'start', 'Manual', T).ok, false);
  sim.tick(T + 2000);
  assert.equal(r.status, 'Running');
  assert.equal(sim.dispatch(book, 'stop', 'Webhook', T + 2001, r.id - 1).ok, false);
  assert.equal(sim.dispatch(book, 'stop', 'Webhook', T + 2002, r.id).ok, true);
  sim.tick(T + 3300);
  assert.equal(sim.last(book).status, 'Stopped');
  assert.equal(sim.getRuns(book)[0].trigger, 'Terminal');
  assert.throws(() => sim.dispatch(book, 'exec', 'Terminal', T));
  assert.equal(Relay.find('unknown'), undefined);
});
test('hourly schedule, skipped slots and concurrent continuous jobs', () => {
  const sim = Relay.createSimulator(T),
    at = sim.next.get(book.id);
  sim.tick(at);
  assert.equal(sim.last(book).trigger, 'Schedule');
  assert.equal(sim.last(book).start, at);
  sim.tick(at + 13000);
  assert.equal(sim.last(book).status, 'Success');
  assert.equal(sim.last(Relay.find('mqtt')).status, 'Running');
  sim.setSchedules(false);
  sim.tick(at + 3600000);
  assert.equal(sim.last(book).start, at);
});
test('additional sources and fields are discovered without UI changes', () => {
  config.inventory.push([
    'sample',
    'Added plug',
    'ROOM-A',
    'appliance',
    [['watts', 'Power', 'W', 2500, 5, 1]],
  ]);
  try {
    const { sim, c } = make();
    sim.tick(c.dates.at(-1));
    assert.equal(sim.archive[0].records.filter((r) => r[1] === 'sample').length, 24);
  } finally {
    config.inventory.pop();
  }
});
test('roundtrip, reject invalid imports, exclude unlabeled data', () => {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, '../samples/full.json'), 'utf8'));
  Snap.validate(d);
  assert.deepEqual(Snap.validate(JSON.parse(JSON.stringify(d))), d);
  for (const edit of [
    (x) => (x.synthetic = false),
    (x) => (x.records[1][0] = x.end),
    (x) => (x.sources[1].id = x.sources[0].id),
    (x) => (x.records[0][1] = 'ghost'),
    (x) => (x.records[0][3] = 1 / 0),
    (x) => x.sources[0].count++,
    (x) => (x.schema = []),
  ]) {
    const bad = structuredClone(d);
    edit(bad);
    assert.throws(() => Snap.validate(bad));
  }
  const sim = Relay.createSimulator(T);
  sim.remember(d);
  const length = sim.archive.length;
  sim.remember(d);
  assert.equal(sim.archive.length, length);
});
test('invalid durations, policies and unknown failures are rejected', () => {
  for (const bad of [
    { duration: 0 },
    { duration: 999 },
    { speed: 22 },
    { include: [] },
    { failure: 'no-source' },
  ])
    assert.throws(() => Snap.setup(bad, T, 1));
});
test('bounded catalog and execution history', () => {
  const sim = Relay.createSimulator(T);
  sim.parameters.snapshot = { ...Snap.defaults(), duration: 5, include: ['message-broker'] };
  for (let i = 0; i < 90; i++) {
    const t = T + i * 11000;
    sim.dispatch(snap, 'start', 'Manual', t);
    sim.tick(t + 10500);
  }
  assert.equal(sim.getRuns(snap).length, 80);
  assert.equal(sim.archive.length, config.keep);
});
test('relative assets, isolated simulated command layer and static hosting', () => {
  const root = path.join(__dirname, '../dist'),
    html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const [, asset] of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g))
    assert.ok(fs.existsSync(path.join(root, asset)));
  assert.equal(config.mode, 'simulation');
  assert.match(html, /connect-src blob:/);
  for (const filename of fs.readdirSync(root).filter((f) => f.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(root, filename), 'utf8');
    if (filename === 'sources.js') {
      assert.equal((source.match(/\bfetch\(/g) || []).length, 1);
      assert.match(source, /fetch\(reader\s*\+\s*['"]\/relay\//);
      assert.match(source, /const reader\s*=\s*'http:\/\/127\.0\.0\.1:8787'/);
      assert.doesNotMatch(source, /localStorage|sessionStorage|sendBeacon/);
      continue;
    }
    assert.doesNotMatch(
      source,
      /\b(fetch|XMLHttpRequest|WebSocket|eval|sendBeacon|EventSource|Function)\s*\(|child_process|https?:\/\/|192\.168\./,
    );
  }
  assert.ok(fs.statSync(path.join(root, 'vendor/engine.js')).size > 1000000);
  assert.deepEqual(
    fs.readdirSync(root).filter((x) => x.endsWith('.html')),
    ['index.html'],
  );
});
