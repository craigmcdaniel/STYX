'use strict';

// Session-local metadata only. Completed entries and their keys are evicted together.
class MemoryRunStore {
  #runs = new Map();
  #keys = new Map();
  #revisions = new Map();
  #identifiers = new Set();
  #completed = [];
  #limit;

  constructor({ completedLimit = 50 } = {}) {
    if (!Number.isSafeInteger(completedLimit) || completedLimit < 1 || completedLimit > 50) {
      throw new RangeError('completedLimit must be between 1 and 50');
    }
    this.#limit = completedLimit;
  }

  lookupKey(key) {
    const entry = this.#keys.get(key);
    return entry ? { ...entry } : null;
  }

  hasIdentifier(id) { return this.#identifiers.has(id); }

  lookupRevision(workflowId, revision) {
    return this.#revisions.get(workflowId + ':' + revision)?.digest || null;
  }

  create(key, planId, snapshot, definition = null, identifiers = []) {
    const id = snapshot.run.runId;
    if (this.#keys.has(key) || this.#runs.has(id)) throw new Error('Duplicate run or key');
    if (new Set(identifiers).size !== identifiers.length || identifiers.some(value => this.#identifiers.has(value))) throw new Error('Duplicate identifier');
    const revisionKey = definition ? definition.workflowId + ':' + definition.revision : null;
    if (revisionKey) {
      const prior = this.#revisions.get(revisionKey);
      if (prior && prior.digest !== definition.digest) throw new Error('Conflicting definition revision');
      this.#revisions.set(revisionKey, { digest: definition.digest, refs: (prior?.refs || 0) + 1 });
    }
    this.#keys.set(key, { runId: id, planId });
    for (const identifier of identifiers) this.#identifiers.add(identifier);
    this.#runs.set(id, { key, revisionKey, identifiers: [...identifiers], snapshot: structuredClone(snapshot), terminal: false });
  }

  update(snapshot) {
    const entry = this.#runs.get(snapshot.run.runId);
    if (!entry || entry.terminal) throw new Error('Run is missing or terminal');
    entry.snapshot = structuredClone(snapshot);
  }

  finish(snapshot) {
    const id = snapshot.run.runId;
    const entry = this.#runs.get(id);
    if (!entry || entry.terminal) throw new Error('Run already finalized or missing');
    if (!['succeeded', 'denied', 'failed', 'cancelled'].includes(snapshot.run.status)) {
      throw new Error('Cannot finalize a nonterminal run');
    }
    entry.snapshot = structuredClone(snapshot);
    entry.terminal = true;
    this.#completed.push(id);
    while (this.#completed.length > this.#limit) {
      const oldest = this.#completed.shift();
      const evicted = this.#runs.get(oldest);
      this.#keys.delete(evicted.key);
      for (const identifier of evicted.identifiers) this.#identifiers.delete(identifier);
      if (evicted.revisionKey) {
        const revision = this.#revisions.get(evicted.revisionKey);
        if (--revision.refs === 0) this.#revisions.delete(evicted.revisionKey);
      }
      this.#runs.delete(oldest);
    }
  }

  get(id) {
    const entry = this.#runs.get(id);
    return entry ? structuredClone(entry.snapshot) : null;
  }

  get size() { return this.#runs.size; }
}

module.exports = { MemoryRunStore };
