'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DuckDBInstance } = require('@duckdb/node-api');
const { convert } = require('../../tools/convert.cjs');
const { demo } = require('../../dist/windows.js');

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styx storage qualification '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const snapshot = () => demo(1800000000000, true, 'all');

test('snapshot conversion survives close and read-only reopen', async (t) => {
  const file = path.join(temporary(t), 'snapshot data.duckdb');
  const data = snapshot();
  await convert(data, file);
  const engine = await DuckDBInstance.create(file, { access_mode: 'READ_ONLY', enable_external_access: 'false' });
  const a = await engine.connect();
  const b = await engine.connect();
  try {
    const reads = await Promise.all([a, b].map(async (db) =>
      (await db.runAndReadAll('SELECT count(*)::INTEGER FROM measurements')).getRows()[0][0]));
    assert.deepEqual(reads, [data.records.length, data.records.length]);
  } finally {
    a.closeSync();
    b.closeSync();
    engine.closeSync();
  }
});

test('existing snapshot cannot be overwritten or replaced by invalid schema', async (t) => {
  const file = path.join(temporary(t), 'existing.duckdb');
  const data = snapshot();
  await convert(data, file);
  const original = fs.readFileSync(file);
  await assert.rejects(convert(data, file), /new .duckdb output path/);
  await assert.rejects(convert({ ...data, format: 'unsupported.version' }, file));
  assert.deepEqual(fs.readFileSync(file), original);
});

test('unsupported snapshot schema creates no database', async (t) => {
  const file = path.join(temporary(t), 'unsupported.duckdb');
  await assert.rejects(convert({ ...snapshot(), format: 'unsupported.version' }, file));
  assert.equal(fs.existsSync(file), false);
});

test('corrupt database is rejected without changing the original', async (t) => {
  const file = path.join(temporary(t), 'corrupt.duckdb');
  const original = Buffer.from('synthetic invalid database');
  fs.writeFileSync(file, original);
  await assert.rejects(DuckDBInstance.create(file, { access_mode: 'READ_ONLY' }));
  assert.deepEqual(fs.readFileSync(file), original);
});
