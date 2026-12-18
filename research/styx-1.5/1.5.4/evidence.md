# Implementation assessment and evidence

## Verified at the baseline

| Component | Current behavior and limits |
| --- | --- |
| SequentialCoordinator | Synthetic gateway only. Sequential attempts, independent authorization, cancellation checks, bounded in-memory state, redacted events and recovery quarantine. A timed-out synthetic call can remain unresolved while another explicit run starts. No durable fence exists. |
| Parameter bindings | Strict scalar bindings and JSON Pointer handling over bounded normalized data. Planned schema digests and runtime validation support drift detection. Raw values are transient. |
| Provider registry | Explicit enablement, connection and approval checks. Actual invocation is restricted to the Python example allowlist. Existing receipt path returns redacted journal metadata. Remote discovery cannot execute. |
| MCP client | Local stdio JSON-RPC session with pinned 2025-06-18 protocol. Request timeouts can close the client and reject pending calls. The client cannot prove server-side cessation or recover a lost response. |
| Journal | Bounded in-memory metadata and completion receipts. A journal failure after dispatch carries dispatch uncertainty. No durable restart reconciliation or cross-session idempotency. |
| HTTP reader | Loopback binding, host checks, bearer session protection and local origin checks on provider mutations. No orchestration endpoint exists. Remote discovery uses its existing restricted path. |

The registry's current schema checks cover its supported scalar inputs. A future gate must verify the complete supported schema and current policy under the same serialization boundary as submission. Read-only hints do not prove that execution is side-effect free.

## Observed Python envelopes

An isolated approved Python MCP process was queried using the pinned wire version. The status response contained `structuredContent.result = "Online"`, one text block containing `Online`, and `isError = false`. The add response contained `structuredContent.result = 42`, one text block containing `42`, and `isError = false`. No running reader was restarted. The Python SDK's default negotiation can select a newer version, so the wire probe explicitly used the baseline version.

## Proposed normalization

Apply an input size limit of 64 KiB and bounded depth and node count before parsing or traversing. These are proposed limits requiring review. Accept only plain JSON data. Reject malformed envelopes, unsupported blocks, excess size, non-finite numbers and contradictory representations. Process `isError` first and retain only a bounded error category. Do not copy provider error text into history.

For the two approved tools, prefer a single structured `result` of the declared scalar type. If the corresponding text block is also present, require exact agreement using the tool-specific canonical representation. A legacy fallback to one text block is allowed only under an explicit tool-specific contract, with strict integer syntax and safe bounds for add. Reject multiple or conflicting blocks and unsupported structures. Validate the output against the pinned contract. A valid provider response with an invalid workflow assertion is a confirmed provider completion and a failed workflow outcome.

## Protocol and persistence sources

- [MCP 2025-06-18 tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) describes tool results and errors.
- [MCP cancellation](https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/cancellation) describes cancellation notifications and races.
- [MCP transports](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) describes session transport behavior.
- [SQLite atomic commit](https://sqlite.org/atomiccommit.html), [WAL](https://sqlite.org/wal.html) and [synchronous settings](https://sqlite.org/pragma.html#pragma_synchronous) describe transaction and flush assumptions.
- [DuckDB concurrency](https://duckdb.org/docs/stable/connect/concurrency) describes writer process and transaction constraints.
- [PostgreSQL WAL settings](https://www.postgresql.org/docs/current/runtime-config-wal.html) describe durability tradeoffs.
- [Temporal activity execution](https://docs.temporal.io/activity-execution) illustrates the separation of activity execution and workflow state. STYX does not inherit Temporal guarantees.

Protocol correlation is session-scoped. Durable idempotency, conflict fencing, operator decisions and audit integrity require STYX-owned state. No source establishes universal exactly-once MCP effects.

## Review correction evidence

The four original probes failed against checkpoint 9ccae9b. The revised model snapshots the request before queuing, computes its own keyed fingerprint, and submits only the frozen snapshot. The synthetic authority signs a bounded completion record containing the reservation, request, attempt, provider, tool and connection identities. Missing, malformed, mismatched, unsigned or contradictory records leave the fence in place. A valid provider result can still fail a workflow assertion.

The model distinguishes provider completion from an operator assertion. An operator needs authorization, the current revision and verified provider evidence to reconcile. Evidence IDs are unique and repeated evidence cannot create a second completion. Conflicting evidence requires scope quarantine. The model uses an in-memory HMAC authority for test purposes. MCP does not supply these signatures or durable receipts. Production trust, key management and evidence recovery remain unimplemented.

The existing registry has a common internal invocation function for legacy and receipt callers. The proposed shared gate belongs immediately before its transport submission. Verify every caller and enforce exclusive ownership before enabling live workflows. The synthetic legacy facade test only demonstrates policy sharing.

The signed model record also requires a unique synthetic receipt identity and an explicit synthetic receipt kind. Missing receipts and attempts to substitute live receipts are rejected. In a production adapter the journal receipt and session correlation must be verified independently before attestation. The model does not generate production journal entries.
