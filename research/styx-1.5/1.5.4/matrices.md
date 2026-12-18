# Failure and acceptance matrices

The cases below are mandatory for a future live adapter. The adjacent executable model exercises policy transitions with synthetic transport and a transactional memory substitute. It cannot establish actual database or OS durability.

| Boundary or scenario | Required disposition | Transport calls |
| --- | --- | --- |
| Invalid approval, allowlist, schema or arguments | Reject before dispatch | 0 |
| Reservation commit fails or store is locked, unavailable or corrupt | Fail closed, recover ambiguous commit before new work | 0 |
| Crash after reservation before submission | Quarantine on restart | 0 before crash |
| Crash after submission before completion write | Unresolved and fenced | 1 |
| Successful response, completion write fails | Unresolved, preserve reservation and recover evidence | 1 |
| Transport disconnect or timeout | Unresolved until conclusive evidence | 1 |
| Cancellation during invocation | Request cancellation where supported, retain actual outcome or uncertainty | 1 |
| Same key and same fingerprint | Return existing disposition | No additional calls |
| Same key and different fingerprint | Reject conflict | 0 additional |
| Distinct keys, same fenced capability | Reject conflict | 0 additional |
| Expired lease | Keep unresolved fence | 0 additional |
| Revocation before gate | Reject | 0 |
| Revocation during reservation and handoff | Serialize mutation with gate; before handoff deny if recheck detects change | 0 if denied |
| Changed schema or connection generation | Reject stale plan | 0 |
| Late completion after timeout | Append evidence, reconcile without redispatch | 1 total |
| Late completion after abandonment | Append evidence, keep workflow abandoned | 1 total |
| Concurrent operator decision and completion | Compare revisions, append both facts, resolve by permitted transition | No additional |
| Missing journal receipt after dispatch | Unresolved, preserve reservation | 1 |
| Simulated receipt | Mark simulation, no production journal identifier | 0 real |
| Audit inspection | Identifiers and bounded reason codes only | No raw payload |

## Release gates

| Gate | Evidence required |
| --- | --- |
| Persistence | Real SQLite crash, disk-full, lock, corruption, backup and restore tests on target Windows filesystem |
| Concurrency | Revocation, generation replacement and dispatch serialized through one owner; competing process denied |
| Protocol | Synthetic transport fault injection at each handoff boundary and real approved Python envelope tests |
| Recovery | Restart, unresolved fences, idempotency tombstones, late completion and abandonment tested |
| Privacy | Redaction tests for database, logs, receipts, error paths and exports |
| Compatibility | Existing 177 tests plus native DuckDB and real Python MCP integration |
| Approval | Independent architecture approval and separate implementation authorization before live enablement |

No automatic retries, production persistence or live workflow routes are authorized by this design.

## Review boundaries

| Probe | Required result |
| --- | --- |
| Mutate caller request after queueing or reservation | Dispatch uses the original immutable snapshot |
| Supply a chosen fingerprint | Reject the request |
| Return no or invalid completion | Keep the reservation fenced |
| Wrong reservation, request, attempt or session | Reject evidence and retain the fence |
| Duplicate or conflicting evidence | Deduplicate identical proof; reject conflicting proof and quarantine scope |
| Operator assertion or stale revision | No fence release |
| Diagnostic reason used as command | Reject before state mutation |
| Legacy call during workflow uncertainty | Shared capability fence rejects submission |
