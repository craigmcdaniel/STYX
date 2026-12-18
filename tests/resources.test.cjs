'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { profile } = require('../bridge/collector.cjs');
const { createServer } = require('../bridge/server.cjs');
const Model = require('../dist/resources.js'),
  Snap = require('../dist/snapshot.js');
const Windows = require('../dist/windows.js');
function fixture({ reset = false, missing = false, multi = false, down = false, one = false } = {}) {
  const t = Date.now() - 2500,
    prior = t - 45000;
  const rows = [];
  const add = (name, labels, a, b, job = 'demo-a') =>
    rows.push({
      metric: { __name__: name, job, instance: 'sensitive-label', ...labels },
      values: one
        ? [[t / 1000, String(b)]]
        : [
            [prior / 1000, String(a)],
            [t / 1000, String(b)],
          ],
    });
  for (let core = 0; core < 32; core++) add('windows_cpu_time_total', { core, mode: 'idle' }, 900, 933.75);
  add('windows_cpu_time_total', { core: 0, mode: 'user' }, 100, 450);
  add('windows_memory_physical_total_bytes', {}, 32e9, 32e9);
  if (!missing) add('windows_memory_available_bytes', {}, 14e9, 13.5e9);
  add('windows_net_bytes_total', { nic: 'private-adapter1' }, 1000, reset ? 0 : 450001000);
  add('windows_net_bytes_total', { nic: 'private-adapter2' }, 3000, 3000);
  add('accelerator_usage_percent', {}, 31, 43, 'demo-a-gpu');
  const target = {
    labels: { job: 'demo-a' },
    health: 'up',
    scrapeInterval: '45s',
    lastScrape: new Date(t).toISOString(),
  };
  const activeTargets = [
    target,
    { ...target, labels: { job: 'demo-a-gpu' }, health: down ? 'down' : 'up', scrapeInterval: '15s' },
  ];
  if (multi) activeTargets.push(target);
  const calls = [];
  const reader = profile({
    prom: async (path, q) => {
      calls.push([path, q]);
      if (path.endsWith('targets')) return { activeTargets };
      return { resultType: 'matrix', result: rows };
    },
    loki: async () => {
      calls.push(['unexpected']);
      throw Error('No Loki reads on Monitor');
    },
  });
  return { t, reader, calls };
}
test('fixed resource read, exact calculations, masked provenance, v2 roundtrip', async () => {
  const { reader, calls, t } = fixture();
  const data = Snap.validate(JSON.parse(JSON.stringify(await reader.resources())));
  assert.doesNotMatch(JSON.stringify(data), /sensitive-label|private-adapter/);
  assert.equal(calls.length, 2);
  assert.match(calls[1][1].query, /mode=~"idle\|"/);
  assert.doesNotMatch(calls[1][1].query, /sensitive-label|private-adapter/);
  assert.equal(data.end, t + 1000);
  assert.equal(data.end - data.start, 60000);
  const rows = Model.calculate(data).map((x) => Model.status(x, 'Live', t + 3000));
  assert.deepEqual(
    rows.map((x) => x.value),
    [25, 18.5, 43, 80],
  );
  assert.equal(rows[0].at, t);
  assert.equal(rows[0].age, 3000);
  assert.ok(rows.every((x) => x.status === 'Live'));
  assert.ok(rows.every((x) => Model.status(x, 'Live', t + 91000).status === 'Unavailable'));
  assert.equal(Model.status(rows[0], 'Historical', data.end).status, 'Historical');
});
test('counter resets, missing gauges and failed GPU stay individually unavailable', async () => {
  const { reader, t } = fixture({ reset: true, down: true, missing: true });
  const data = await reader.resources();
  const values = Model.calculate(data).map((x) => Model.status(x, 'Live', t));
  assert.deepEqual(
    values.map((x) => x.value),
    [25, null, null, null],
  );
  assert.match(values[3].reason, /reset/);
  assert.match(values[2].reason, /down/);
  assert.equal(data.status, 'Partial');
});
test('ambiguous targets and insufficient counter samples never display zero', async () => {
  for (const opts of [{ multi: true }, { one: true }]) {
    const d = await fixture(opts).reader.resources();
    const x = Model.calculate(d).map((r) => Model.status(r, 'Live', d.end));
    assert.equal(x[0].value, null);
    assert.equal(x[3].value, null);
    assert.equal(x[2].value, 43);
  }
});
test('pinned sample excludes later readings, synthetic history respects host and group', async () => {
  const { reader, t } = fixture();
  const early = Model.calculate(await reader.resources(), t);
  assert.equal(early[0].points.length, 0);
  assert.equal(early[1].points.at(-1)[1], 18);
  const d = Windows.demo(Math.floor(t / 60000) * 60000);
  assert.ok(Model.calculate(d).every((x) => Model.status(x, 'Simulated', d.end).status === 'Simulated'));
  assert.equal(
    Model.calculate({ ...d, sources: d.sources.filter((x) => x.host !== 'DEMO-A') }).some(
      (x) => x.points.length,
    ),
    false,
  );
});
test('resource API requires session authorization and accepts no caller query or destination', async () => {
  const { reader, calls } = fixture();
  const { server, key } = createServer(reader);
  const request = (suffix, valid = true) =>
    new Promise((resolve) => {
      const res = new (require('node:events').EventEmitter)();
      res.setHeader = () => {};
      res.writeHead = (status) => (res.status = status);
      res.end = (b) => resolve([res.status, JSON.parse(b)]);
      server.emit(
        'request',
        {
          method: 'GET',
          url: '/relay/resources' + suffix,
          headers: { host: '127.0.0.1:8787', authorization: valid ? 'Bearer ' + key : '' },
        },
        res,
      );
    });
  assert.equal((await request('', false))[0], 401);
  assert.equal((await request('?query=all'))[0], 400);
  assert.equal((await request('?host=elsewhere'))[0], 400);
  assert.equal(calls.length, 0);
  const [code, d] = await request('');
  assert.equal(code, 200);
  assert.equal(Snap.validate(d).alignment, 'scrape');
});
