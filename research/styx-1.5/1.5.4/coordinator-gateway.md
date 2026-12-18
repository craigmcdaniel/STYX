# STYX 1.5.4-D restricted coordinator

## Scope

The internal coordinator accepts either the existing simulation gateway with a simulation plan or a branded restricted registry adapter with a live plan. A live adapter requires the actual restricted registry and its own ledger. The registry must use the standard Python stdio connector. No reader configuration, HTTP route, UI, provider approval or deployment is changed.

```mermaid
flowchart TD
  C[Sequential coordinator] --> B[Validated bindings]
  C --> A[Restricted adapter]
  A --> R[Registry dispatch gate]
  R --> L[SQLite reservation ledger]
  R --> P[Approved Python MCP]
  P --> J[Registry journal receipt]
  J --> R
  R --> A
```

The adapter exposes the current approved catalog for planning. Each step is independently authorized against current registry metadata. The planner's input-schema digest is checked before mapping. The gateway separately validates the complete input/output schema digest, connection generation, policy revision, mapped arguments and current authorization at the serialized handoff. Discovery and planning confer no authority.

## Identity and replay

The live run ID is derived from a ledger-keyed digest of the caller's idempotency key and a fixed UUID namespace. Each step attempt has a deterministic ID derived from the run ID and its ordinal. The registry request key combines the run and attempt IDs. The durable reservation binds those IDs, capability, schema, policy, connection and a keyed fingerprint of the arguments.

A retained in-memory run returns its existing snapshot for the same plan. If a new coordinator sees any durable reservation for the run, it rejects the start with `DURABLE_RUN_REPLAY`. It cannot reconstruct transient results or resume the workflow. Concurrent coordinators using the same key share the first step's reservation identity; a replay or conflicting fingerprint stops progression. A different key is a new explicit request and still encounters unresolved capability fences. No automatic retries occur.

The ledger does not store complete workflow definitions or final workflow snapshots. A run that never reached a reservation has no durable claim. Key rotation and ledger restoration must preserve the identity and fencing guarantees before production use.

## Outcomes

Confirmed registry success and provider error produce separate workflow receipt records with the actual journal ID. The coordinator records bounded reservation metadata alongside the event history, including the reservation and request IDs. It retains no raw arguments or provider payloads. The successful scalar projection exists only while needed for subsequent steps and assertions.

A failed workflow assertion leaves the provider's confirmed success intact. An uncertain invocation produces an `indeterminate` step result without a fabricated registry receipt. The gateway retains its durable fence and observes any late response. Cancellation stops subsequent steps and signals the gateway. A late completion may update the ledger but never resumes the completed workflow. A missing acknowledgment can leave a committed outcome requiring recovery even though the workflow reports uncertainty.

The simulation path continues to use simulation receipts and cannot run a live plan. Live provider-error receipts require confirmed registry evidence. Trace validation permits an unreceipted live indeterminate result only with an allowed authorization. Ledger recovery and operator reconciliation remain separate actions.

## Verification and limits

The isolated demonstration runs `system_status`, checks `Online`, then runs `add(19,23)` and checks 42. Separate fixtures map a previous add result into another add and vary the earlier inputs. Tests inspect journal IDs, run/attempt IDs and SQLite reservation identities. No actual capability outside the two approved Python tools is enabled.

The coordinator's run history remains bounded in memory. A restart can detect durable invocation records but cannot restore workflow values or prove the disposition of a workflow that never reserved an invocation. A confirmed provider result is an internal registry observation. MCP does not provide universal exactly-once execution.

Production gates remain open for protected keys and rotation, authenticated operators, independent rollback detection and controlled restore, target runtime compatibility, directory ownership and physical storage durability. The production reader must route all legacy calls through the same gate before any live enablement. Independent review is required.
