'use strict';

const uuid = n => `00000000-0000-5000-8000-${String(n).padStart(12, '0')}`;

function createCoherentTrace(plan, runStatus, stepStatuses, { skippedCode = 'condition_false' } = {}) {
  const runId = uuid({ succeeded: 1, denied: 2, failed: 3, cancelled: 4 }[runStatus] || 5);
  const run = { kind: 'run', schemaVersion: 1, runId, planId: plan.planId, status: runStatus, cancelRequested: runStatus === 'cancelled', startedAt: '2026-12-17T19:00:00Z', finishedAt: '2026-12-17T19:00:01Z' };
  const records = [plan, run]; const attempts = [];
  for (let i = 0; i < plan.steps.length; i++) {
    const status = stepStatuses[i];
    const attempt = { kind: 'attempt', schemaVersion: 1, attemptId: uuid(10 + i), runId, stepId: plan.steps[i].id, ordinal: 1, status };
    if (!['denied', 'skipped', 'cancelled'].includes(status)) attempt.journalId = uuid(110 + i);
    attempts.push(attempt); records.push(attempt);
    if (['succeeded', 'failed', 'denied'].includes(status)) records.push({ kind: 'authorization', schemaVersion: 1, attemptId: attempt.attemptId, decision: status === 'denied' ? 'denied' : 'allowed', reason: status === 'denied' ? 'unapproved' : 'approved', policyVersion: 'python-v1' });
    const code = status === 'succeeded' ? 'ok' : status === 'denied' ? 'authorization_denied' : status === 'failed' ? 'invalid_result' : status === 'cancelled' ? 'cancel_requested' : skippedCode;
    records.push({ kind: 'result', schemaVersion: 1, attemptId: attempt.attemptId, status, code, ...(status === 'succeeded' ? { value: i === 0 ? 'Online' : 42 } : {}) });
  }
  let sequence = 0;
  const event = (type, status, extra = {}) => {
    sequence++;
    records.push({ kind: 'event', schemaVersion: 1, eventId: uuid(200 + sequence), runId, sequence, type, at: run.startedAt, status, ...extra });
  };
  event('run_started', 'running');
  for (const attempt of attempts) {
    const link = { attemptId: attempt.attemptId, stepId: attempt.stepId };
    if (attempt.status !== 'skipped') event('step_started', 'running', link);
    if (['succeeded', 'failed', 'denied'].includes(attempt.status)) event('authorization', attempt.status === 'denied' ? 'denied' : 'allowed', link);
    if (attempt.status === 'cancelled') event('cancel_requested', 'cancel_requested');
    event('step_finished', attempt.status, { ...link, ...(attempt.journalId ? { journalId: attempt.journalId } : {}) });
  }
  event('run_finished', run.status);
  return records;
}

module.exports = { createCoherentTrace };
