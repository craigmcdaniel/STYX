'use strict';

const { ContractError, canonicalJson } = require('./contracts.cjs');
const { performance } = require('node:perf_hooks');

function elapsedMs(start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start ||
      !Number.isSafeInteger(Math.round(end - start))) {
    throw new ContractError('INVALID_MONOTONIC_CLOCK', 'Monotonic clock must advance safely');
  }
  return Math.round(end - start);
}

// Full transient history is bounded by 32 steps. Pollers receive a detached window.
class RunEvents {
  #events = [];
  #limit;
  #finished = false;

  constructor(limit = 256) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256) throw new RangeError('Invalid event retention limit');
    this.#limit = limit;
  }

  append(input) {
    if (this.#finished || this.#events.length >= 128) throw new ContractError('EVENT_CLOSED', 'Event history is closed or full');
    // Canonical JSON validates plain data without invoking accessors and snapshots
    // nested metadata before it enters the history.
    const record = JSON.parse(canonicalJson(input));
    record.sequence = this.#events.length + 1;
    this.#events.push(record);
    if (record.type === 'run_finished') this.#finished = true;
    return structuredClone(record);
  }

  all() { return structuredClone(this.#events); }
  page(after = 0) { return eventPage(this.#events.slice(-this.#limit), this.#events.length, after); }
}

function eventPage(retained, latestSequence, after = 0) {
  if (!Number.isSafeInteger(after) || after < 0 || after > latestSequence) {
    throw new ContractError('INVALID_CURSOR', 'Event cursor must be within the published sequence');
  }
  const firstAvailableSequence = retained[0]?.sequence ?? null;
  const gap = firstAvailableSequence !== null && after < firstAvailableSequence - 1
    ? { from: after + 1, to: firstAvailableSequence - 1 } : null;
  return {
    events: structuredClone(retained.filter(event => event.sequence > after)),
    firstAvailableSequence, latestSequence, gap
  };
}

module.exports = { RunEvents, eventPage, elapsedMs, monotonicNow: () => performance.now() };
