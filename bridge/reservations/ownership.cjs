'use strict';
// Local cooperating-process ownership. The containing directory must be ACL protected.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
function checkedFile(dir, name) {
  const file = path.join(dir, name);
  try {
    const s = fs.lstatSync(file);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1) throw Error('UNSAFE_DATABASE_PATH');
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return file;
}
function acquireOwnership(directory) {
  const dir = fs.realpathSync.native(directory);
  if (!fs.statSync(dir).isDirectory()) throw Error('INVALID_DIRECTORY');
  const app = fs.realpathSync.native(path.resolve(__dirname, '../..'));
  const relative = path.relative(app, dir);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)))
    throw Error('LEDGER_INSIDE_APPLICATION');
  const ownerFile = checkedFile(dir, 'owner.sqlite');
  let db;
  try {
    db = new DatabaseSync(ownerFile);
    db.exec('PRAGMA busy_timeout=0');
    if (db.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') throw Error('OWNER_JOURNAL_MODE');
    db.exec('BEGIN EXCLUSIVE');
    checkedFile(dir, 'owner.sqlite');
  } catch (e) {
    try { db?.close(); } catch {}
    if (/busy|locked/i.test(e.message)) throw Error('OWNER_BUSY');
    throw e;
  }
  let active = true;
  return Object.freeze({
    directory: dir,
    assertOwned() { if (!active) throw Error('OWNER_CLOSED'); },
    file(name) {
      if (!active) throw Error('OWNER_CLOSED');
      if (!['ledger.sqlite','ledger.state','transaction.pending'].includes(name)) throw Error('INVALID_DATABASE_NAME');
      return checkedFile(dir, name);
    },
    close() {
      if (!active) return;
      active = false;
      try { db.exec('ROLLBACK'); } finally { db.close(); }
    }
  });
}
module.exports = { acquireOwnership };
