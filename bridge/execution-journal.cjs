'use strict';
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESERVATION_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING = 1000;

function journalError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
function readMono(monotonic) {
  let value;
  try { value = monotonic(); } catch { throw journalError('JOURNAL_CLOCK', 'Monotonic clock failed'); }
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value))) {
    throw journalError('JOURNAL_CLOCK', 'Monotonic clock returned an invalid reading');
  }
  return value;
}
function readWall(now) {
  let value;
  try { value = now(); } catch { throw journalError('JOURNAL_CLOCK', 'Wall clock failed'); }
  if (!Number.isFinite(value) || !Number.isSafeInteger(value)) throw journalError('JOURNAL_CLOCK', 'Wall clock returned an invalid reading');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw journalError('JOURNAL_CLOCK', 'Wall clock returned an invalid date');
  return date.toISOString();
}

function createJournal(limit = 200, { now = () => Date.now(), monotonic = () => performance.now(), idFactory = randomUUID } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw Error('Invalid journal limit');
  const entries = [];
  const pending = new Map();
  const retained = new Map();

  function expireReservations(at) {
    for (const [id, reservation] of pending) {
      if (at - reservation.createdAt >= RESERVATION_TTL_MS) {
        reservation.expired = true;
        pending.delete(id);
      }
    }
  }

  function begin(provider, tool) {
    const mono = readMono(monotonic);
    expireReservations(mono);
    const startedAt = readWall(now);
    if (pending.size >= MAX_PENDING) throw journalError('JOURNAL_CAPACITY', 'Too many incomplete journal reservations');
    let id;
    try { id = idFactory(); } catch { throw journalError('JOURNAL_ID', 'Journal identifier generation failed'); }
    if (typeof id !== 'string' || !UUID.test(id)) throw journalError('JOURNAL_ID', 'Journal identifiers must be UUIDs');
    id = id.toLowerCase();
    if (pending.has(id) || retained.has(id)) throw journalError('JOURNAL_ID_CONFLICT', 'Journal identifier is already reserved or retained');
    const reservation = { id, provider, tool, startedAt, startedMono: mono, createdAt: mono, expired: false, retained: false };
    pending.set(id, reservation);
    let receipt;
    return (decision, outcome) => {
      if (receipt) {
        if (reservation.retained && retained.get(id) === reservation) return { ...receipt };
        throw journalError('JOURNAL_RESERVATION_EXPIRED', 'Completed journal entry is no longer retained');
      }
      const finishMono = readMono(monotonic);
      expireReservations(finishMono);
      if (reservation.expired || pending.get(id) !== reservation) {
        reservation.expired = true;
        throw journalError('JOURNAL_RESERVATION_EXPIRED', 'Journal completion reservation expired');
      }
      const elapsed = finishMono - reservation.startedMono;
      const duration = Math.round(elapsed);
      if (!Number.isFinite(elapsed) || elapsed < 0 || !Number.isFinite(duration) || duration < 0 || !Number.isSafeInteger(duration)) {
        throw journalError('JOURNAL_CLOCK', 'Journal duration is invalid');
      }
      const finishedAt = readWall(now);
      const event = { id, provider, tool, startedAt, finishedAt, durationMs: duration, decision, outcome };
      const immutableReceipt = {
        source: 'registry', journalId: id, provider, tool, startedAt, finishedAt,
        durationMs: duration, decision, outcome
      };
      receipt = immutableReceipt;
      pending.delete(id);
      reservation.retained = true;
      retained.set(id, reservation);
      entries.unshift(event);
      if (entries.length > limit) {
        const removed = entries.pop();
        const expired = retained.get(removed.id.toLowerCase());
        if (expired) expired.retained = false;
        retained.delete(removed.id.toLowerCase());
      }
      return { ...immutableReceipt };
    };
  }
  return {
    begin,
    list: () => entries.map(({ reservation, ...entry }) => ({ ...entry })),
    retention: Object.freeze({ limit, maxPending: MAX_PENDING, reservationTtlMs: RESERVATION_TTL_MS })
  };
}
module.exports = { createJournal, RESERVATION_TTL_MS, MAX_PENDING };
