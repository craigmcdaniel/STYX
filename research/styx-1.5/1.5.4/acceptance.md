# Implementation and acceptance plan

## Proposed ledger contract

Use a versioned SQLite schema with an invocation table keyed by an opaque reservation ID and a unique idempotency key. Store run and attempt IDs, stable provider and capability IDs, schema digest, policy revision, connection generation, keyed request fingerprint, state, revision, timestamps and bounded reason codes. A separate append-only evidence table has unique evidence IDs, reservation ID, sequence, actor category and evidence classification. A conflict scope table or equivalent transactional constraint fences unresolved provider and capability pairs. Enforce uniqueness and state transitions in a transaction. The scope is stable across reconnections. No raw arguments, results, tokens or error strings are persisted.

Use an exclusive owner lock and a single dispatch mutex. Perform the final checks and commit the reservation and dispatch intent before transport submission. A partial or ambiguous commit must fail closed. A second process must not acquire dispatch ownership while the first can submit. A lease is diagnostic only. A corrupt store requires operator recovery from a verified backup and investigation of the missing time window. Restoring a stale backup cannot establish that later invocations did not occur.

## Proposed implementation stages

1. Review the storage binding, filesystem, lock ownership and operator identity. Prototype only in isolated temporary directories. Prove SQLite settings and crash recovery on Windows.
2. Implement the ledger and serialized registry gate behind internal interfaces. Add fault injection before and after each commit, submission and response. Verify that every failure preserves the correct dispatch uncertainty.
3. Implement strict Python result normalization and receipt adaptation. Run isolated authorized Python tests for the existing allowlist. Confirm that denied, remote and stale-schema requests never reach transport.
4. Add reconciliation with revision checks, evidence provenance and append-only decisions. Test restart, abandonment, concurrent evidence and distinct-key conflicts. Require explicit operator approval for any manual resolution.
5. Integrate with the coordinator only after independent approval. Repeat all existing regressions and privacy checks. Enablement requires a separate review and explicit authorization.

## Synthetic model

Run `node --test research/styx-1.5/1.5.4/model.test.cjs research/styx-1.5/1.5.4/review.test.cjs` from the repository root. The model uses an in-memory transactional substitute and synthetic transport. It demonstrates policy ordering, fencing and recovery transitions. It is not a database, production adapter, proof of physical durability or a complete implementation of the proposed contracts. Real process termination, OS lock, storage corruption and transport handoff tests remain mandatory.

## Remaining acceptance gates

The storage binding, operator authentication, retention and backup procedure remain open. The future gateway must prove that all policy mutations and submission share the owner boundary. Providers without trustworthy completion evidence may remain fenced indefinitely. The initial scope has no risk override or automatic retry. See [matrices](matrices.md) for the fault cases and [decision](decision.md) for approval conditions.


## Review verification

All four review probes failed before correction at 9ccae9b. The corrected model preserves the original 32 scenarios and passes 60 of 60 synthetic tests in total, with zero failures or skips. Coverage includes mutable requests at asynchronous boundaries, invalid data, evidence identity and correlation, duplicate or conflicting evidence, operator authorization, transition reasons and shared legacy fencing.

The application suite passed 177 of 177 tests with zero failures and zero skips. The run enabled `RELAY_TEST_DB=1` and configured `STYX_PYTHON_EXAMPLE` for the isolated real Python MCP environment. Native DuckDB, Python MCP, static, offline and simulation checks ran.

## Production gates

The research model uses an in-memory store and synthetic HMAC evidence. It cannot prove database durability, trusted provider attestation, actual transport handoff, operator authentication or process ownership. Before live enablement, implement and independently test those boundaries, including legacy invocation coverage and crash recovery. Verify the storage binding, durable key management, Windows locking and backup restoration. Unresolved reservations remain fenced when evidence is unavailable. No production persistence or live orchestration has been implemented.
