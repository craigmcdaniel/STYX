'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { profile } = require('../bridge/collector.cjs'),
  { groupEvents, validate } = require('../dist/observations.js');
const end = Math.floor(Date.now() / 60000) * 60000;
const policy = {
  metrics: [['meter', 'watts', 'Outlet', 'W', 'sensor']],
  streams: [
    ['test', 'Activity', 'log', 10],
    ['chat', 'Messages', 'automation', 2],
  ],
};
const prom = async (path, args) =>
  path.endsWith('targets')
    ? { activeTargets: [{ labels: { job: 'meter' }, health: 'up', scrapeInterval: '15s' }] }
    : {
        resultType: 'matrix',
        result: [
          {
            metric: { job: 'meter', __name__: 'watts', device: 'private-device' },
            values: [0, 15, 30, 45].map((i) => [Number(args.time) + 0.001 - 60 + i, '15']),
          },
        ],
      };
const loki = async (path, args) => {
  if (args.query.startsWith('sum('))
    return { resultType: 'matrix', result: [{ values: [[Number(args.start) / 1e9, '99']] }] };
  assert.ok(args.query.endsWith('| line_format "event"'));
  const job = args.query.match(/job="([^"]+)"/)[1];
  return {
    resultType: 'streams',
    result: ['a', 'b'].map((x) => ({
      stream: { job, node: 'private-node-' + x },
      values: [[String(BigInt(args.start) + 123n), 'masked-body']],
    })),
  };
};
test('minute preserves same-nanosecond occurrences, separates jobs, masks labels and marks cap', async () => {
  const d = await profile({ policy, prom, loki }).capture({ end });
  assert.equal(d.records.length, 8);
  assert.equal(d.sources[2].state, 'Truncated');
  const groups = groupEvents(d);
  assert.deepEqual(
    groups.map((g) => g.members.length),
    [2, 2],
  );
  assert.notEqual(groups[0].members[0][5], groups[0].members[1][5]);
  assert.equal(groups[0].members[0][6], String(BigInt(end - 60000) * 1000000n + 123n));
  assert.doesNotMatch(JSON.stringify(d), /private-|masked-body/);
  d.records[0][6] = '0';
  assert.throws(() => validate(d));
});
test('day counts retain an explicit aggregate label and are never raw events', async () => {
  const p = profile({ policy, prom, loki });
  const date = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  for (const day of ['last24', date]) {
    const d = await p.capture({ day, group: 'events' });
    assert.equal(d.records[0][4], 'aggregate');
    assert.equal(d.records[0][3], 99);
    assert.equal(groupEvents(d, 3600000, d.start, d.end, true).length, 2);
    assert.equal(d.records[0][0], d.start);
    assert.equal(groupEvents(d).length, 0);
  }
  await assert.rejects(p.capture({ day: '2099-01-01' }));
});
test('partial read keeps good samples, quiet preset excludes chatter', async () => {
  const d = await profile({
    policy,
    prom,
    loki: async () => {
      throw Error('fixture outage');
    },
  }).capture({ end, group: 'quiet' });
  assert.equal(d.status, 'Partial');
  assert.equal(d.sources.length, 2);
  assert.equal(d.sources[1].state, 'Offline');
  assert.equal(d.records.length, 4);
});

const Windows = require('../dist/windows.js'),
  Snap = require('../dist/snapshot.js');
test('minute/day planning, import and source isolation', () => {
  const p = Windows.plan('ago', '', 8, 'quiet', end);
  assert.equal(p.end, end - 480000);
  assert.match(p.path, /^minute\?group=quiet&end=/);
  assert.throws(() => Windows.plan('ago', '', 1440, 'all', end));
  for (const group of ['all', 'metrics', 'events', 'quiet']) {
    const d = Snap.validate(JSON.parse(JSON.stringify(Windows.demo(end, true, group))));
    assert.equal(d.end - d.start, 86400000);
    assert.equal(
      groupEvents(d, 3600000).reduce((t, g) => t + g.members.length, 0),
      d.records.filter((r) => r[5]).length,
    );
    assert.equal(
      d.sources.some((s) => s.id === 'message-broker'),
      group === 'events' || group === 'all',
    );
  }
});
test('browser reader route accepts only authorized bounded reads', async () => {
  const { server, key } = require('../bridge/server.cjs').createServer(profile({ policy, prom, loki }));
  function request(url, opts = {}) {
    return new Promise((resolve) => {
      const res = new (require('node:events').EventEmitter)();
      res.setHeader = () => {};
      res.writeHead = (status) => (res.status = status);
      res.end = (b) => resolve([res.status, b ? JSON.parse(b) : null]);
      server.emit(
        'request',
        {
          method: opts.method || 'GET',
          url,
          headers: { host: '127.0.0.1:8787', authorization: 'Bearer ' + key, ...opts.headers },
        },
        res,
      );
    });
  }
  assert.equal((await request('/relay/status', { headers: { authorization: '' } }))[0], 401);
  assert.equal((await request('/relay/status', { headers: { origin: 'https://other.invalid' } }))[0], 403);
  assert.equal((await request('/relay/status', { method: 'POST' }))[0], 405);
  assert.equal((await request('/relay/minute?query=anything'))[0], 400);
  assert.equal((await request('/relay/minute?day=last24'))[0], 400);
  assert.equal((await request('/relay/status'))[0], 200);
  for (const path of ['/relay/minute?group=all', '/relay/day?day=last24&group=events']) {
    const [status, d] = await request(path);
    assert.equal(status, 200);
    Snap.validate(d);
    assert.ok(d.records.length);
  }
});
test('MCP session lists two read-only tools and restricts inputs and response', async () => {
  const call = require('../bridge/mcp.cjs').session(profile({ policy, prom, loki }));
  const run = (method, params) => call({ id: 1, jsonrpc: '2.0', method, params });
  await run('initialize');
  assert.deepEqual(
    (await run('tools/list')).result.tools.map((t) => t.name),
    ['relay_sources', 'relay_minute'],
  );
  assert.ok((await run('tools/call', { name: 'relay_minute', arguments: { day: 'last24' } })).error);
  const summary = JSON.parse(
    (await run('tools/call', { name: 'relay_minute', arguments: { end } })).result.content[0].text,
  );
  assert.equal(summary.sources.length, 3);
  assert.equal(summary.records, undefined);
});
test(
  'DuckDB roundtrip preserves aliases, time precision, counts and aggregates',
  { skip: !process.env.RELAY_TEST_DB },
  async () => {
    const { DuckDBInstance } = require('@duckdb/node-api'),
      { convert } = require('../tools/convert.cjs');
    const fs = require('node:fs'),
      os = require('node:os'),
      path = require('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaytest-'));
    try {
      for (const day of ['', 'last24']) {
        const d = await profile({ policy, prom, loki }).capture({ end, day });
        const file = path.join(dir, 'out' + day + '.duckdb');
        await convert(d, file);
        const db = await DuckDBInstance.create(file, { access_mode: 'READ_ONLY' }),
          con = await db.connect();
        const value = async (sql) => (await con.runAndReadAll(sql)).getRows()[0][0];
        assert.equal(await value('SELECT synthetic FROM snapshot'), false);
        assert.equal(
          Number(await value('SELECT coalesce(sum(event_count),0) FROM event_groups_5s')),
          day ? 0 : 4,
        );
        assert.equal(Number(await value('SELECT count(*) FROM minute_totals')), day ? 2 : 0);
        if (!day)
          assert.equal(
            String(await value("SELECT min(timestamp_ns) FROM measurements WHERE backend='Loki'")),
            String(BigInt(end - 60000) * 1000000n + 123n),
          );
        con.closeSync();
        db.closeSync();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
