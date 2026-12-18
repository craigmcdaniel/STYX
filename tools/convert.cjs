'use strict';
// Optional CLI fallback. It operates on one user-selected Relay JSON export.
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { DuckDBInstance } = require('@duckdb/node-api');
const { validate } = require('../dist/snapshot.js');
const { statements } = require('../dist/database.js');
async function convert(data, destination) {
  validate(data);
  if (!destination.endsWith('.duckdb') || fs.existsSync(destination))
    throw Error('Choose a new .duckdb output path.');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-'));
  const stage = path.join(temp, 'snapshot.duckdb');
  let engine, db;
  try {
    engine = await DuckDBInstance.create(stage, { enable_external_access: 'false' });
    db = await engine.connect();
    for (const text of statements(data)) await db.run(text);
    await db.run('CHECKPOINT');
    db.closeSync();
    db = null;
    engine.closeSync();
    engine = null;
    engine = await DuckDBInstance.create(stage, { access_mode: 'READ_ONLY', enable_external_access: 'false' });
    db = await engine.connect();
    const test = await db.runAndReadAll('SELECT count(*)::INTEGER FROM measurements');
    if (test.getRows()[0][0] !== data.records.length) throw Error('Read-back failed');
    fs.copyFileSync(stage, destination, fs.constants.COPYFILE_EXCL);
    console.log('Verified', data.records.length, 'observations in', destination);
  } finally {
    db?.closeSync();
    engine?.closeSync();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
if (require.main === module) {
  const [, , input, output] = process.argv;
  if (!input || !output) throw Error('Usage: node tools/convert.cjs input.json output.duckdb');
  if (fs.statSync(input).size > 24000000) throw Error('Input exceeds 24 MB');
  convert(JSON.parse(fs.readFileSync(input, 'utf8')), output).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
module.exports = { convert };
