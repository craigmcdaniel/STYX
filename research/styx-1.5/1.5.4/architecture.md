# Live orchestration architecture

All components below are proposed. No live coordinator, database or dispatch route is introduced by this design.

## Trust boundaries

```mermaid
flowchart TD
  W["Workflow coordinator"] --> G["Serialized dispatch gate"]
  G --> P["Registry policy and connection owner"]
  G --> L["Durable reservation ledger"]
  G --> T["Existing MCP transport"]
  T --> S["Approved Python provider"]
```

The coordinator supplies a validated plan, attempt identity, mapped arguments and idempotency key. The gate owns final authorization and transport submission. The registry owns provider policy and connection generations. The ledger stores redacted metadata and reconciliation events. The provider is outside the trust boundary and can perform effects even if its response is lost. The existing HTTP reader remains loopback and authenticated, with origin and host checks. Its existing remote discovery path remains non-executable. No HTTP execution route is proposed.

## Internal interface

Proposed only. `submit({runId, attemptId, idempotencyKey, providerId, toolName, schemaDigest, policyRevision, connectionGeneration, args, signal})` returns a disposition and correlation identifiers. A confirmed response may carry a bounded transient normalized value to the authorized coordinator. Dispositions are rejected_before_dispatch, confirmed_success, confirmed_provider_error, or unresolved with a reason. Replays return the recorded disposition and never submit again. An unresolved result can be observed through an internal reconciliation interface with versioned evidence and operator identity. Never expose arguments, credentials, provider error text or raw results in ledger metadata.

The existing registry receipt API alone is insufficient for workflow output mapping. A future narrowly scoped internal adapter must return transient results and redacted receipts while reusing existing authorization and journal behavior. A missing journal receipt after submission leaves the reservation unresolved. Existing invocation response shapes and policies remain unchanged.

## Authorization matrix

| Check | Authoritative source | Failure |
| --- | --- | --- |
| Explicit provider enablement | Registry | Reject before dispatch |
| Connected identity and generation | Owned live session | Reject stale plan |
| Capability approval | Current registry policy | Reject revoked approval |
| Python example allowlist | Existing registry restrictions | Reject all other tools |
| Read-only hint | Current discovered tool | Reject absent or false |
| Schema digest and mapped arguments | Current tool schema and strict validator | Reject drift or invalid data |
| Remote execution prohibition | Existing registry | Reject remote providers |
| Reservation and conflict checks | Durable ledger | Fail closed |

Initially restrict actual execution to the existing approved Python example tools. Read-only annotations are provider claims and do not prove absence of effects. Discovery, authentication and planning never grant execution permission.

## Serialized dispatch boundary

One process owns the registry and gate using an exclusive OS lock. Every policy mutation, connection replacement, disconnect handling and dispatch submission must pass through the same asynchronous mutex. Hold it while checking current enablement, approval, allowlist, annotation, schema, arguments and connection generation, checking conflicts, committing the durable reservation, rechecking expiry and generation, and handing the request to the transport. Release it after submission has been initiated, without waiting for a provider response.

A revocation serialized before the gate prevents submission. A revocation serialized after handoff cannot undo it. The gate must control every mutation path; a separate process or direct registry mutation would invalidate this guarantee. Connection loss can occur independently of the mutex. Transport submission is the conservative dispatch boundary, not proof of provider receipt. If the transport API cannot distinguish a synchronous rejection from a partial write, classify a throw after submission starts as uncertain. A reservation and network write cannot be atomic together. Recovery therefore blocks unresolved reservations, including a crash between commit and submission.

## Persistence decision

| Candidate | Assessment |
| --- | --- |
| SQLite WAL | Preferred for a single local owner. Transactions, unique constraints and crash recovery suit a small mutable ledger. Require local disk, verified WAL mode and synchronous FULL, explicit transactions and bounded busy handling. |
| SQLite rollback journal | Viable fallback with simpler operational files and different reader/writer contention. Validate durability and crash recovery separately before selection. |
| DuckDB | Existing analytics integration is useful for queries. Its documented concurrency model favors a single writer process and analytical workloads. Evaluate transaction conflicts and recovery independently; existing deployment is not a durability argument. |
| PostgreSQL | Strong transactional option for multiple owners, with service, credential and operational costs beyond this local scope. |
| Custom append-only file | Requires correct locking, checksums, torn-write recovery, fsync and compaction. Avoid implementing a database protocol. |

Use an ACL-restricted directory outside the static tree. Verify effective SQLite settings, filesystem locking and flush behavior at startup. Treat unavailable, locked beyond the deadline, corrupt or unsupported stores as unavailable for dispatch. Back up using a consistent SQLite backup procedure including WAL state as appropriate. Exercise restore and power-loss assumptions on the target filesystem. SQLite durability depends on OS and storage honoring flushes. No production persistence is implemented here.

## Reservation identity and privacy

A unique idempotency key binds a canonical request fingerprint to run, attempt, provider, tool, schema digest, policy revision and connection generation. Store a keyed HMAC of canonical arguments when needed for equality, with a protected key and explicit rotation policy. Never log the raw key material or arguments. Store only bounded status codes, timestamps, identifiers and evidence references. HMACs and identifiers remain sensitive operational metadata. Keep unresolved rows and key tombstones until an approved retention policy permits removal. Expiry must never silently permit redispatch.

Initially block conflicting unresolved work at stable provider identity plus capability name across keys and connection generations. This deliberately over-blocks independent arguments and prevents equivalent operations bypassing a key-only fence. Provider identity must survive reconnection. Consider a provider-wide fence if capability effects overlap or identity is uncertain. Operator abandonment stops waiting and retains the fence. Release only on documented conclusive evidence and a serialized reconciliation decision. No automatic retry or continuation.

## Provider-independent adaptation

A future adapter implements the same submit contract for each approved provider. For example, a synthetic inventory adapter can return a bounded scalar inventory count and a synthetic pricing adapter can accept that count after a separate authorization decision. Each uses its own stable identity, schema digest, policy revision, connection generation and receipt. A schema or policy change on either adapter affects only its own dispatch. These examples confer no actual provider approval. The first live adapter remains restricted to the Python example.

A confirmed response must match the reservation and attempt identifiers. A response from a superseded connection can be recorded as late evidence only after its original session and request are correlated. A response without trustworthy correlation remains unresolved. The protocol request ID is one part of this local correlation and is never the durable idempotency key.

## Review correction — immutable dispatch identity

Snapshot and validate plain request data before queuing the gate. Reject proxies, accessors, unknown fields, unsafe identifiers and unsupported argument types without evaluating them. Freeze the snapshot recursively. Derive the fingerprint, reservation, conflict scope, authorization checks and submitted arguments from that one snapshot. Never reread the caller's object after an await. The model computes a keyed fingerprint over the canonical snapshot and rejects caller-supplied fingerprints. Production needs a protected stable key and rotation policy.

## Legacy invocation coverage

The current registry funnels both `act('invoke')` and `invokeWithReceipt` into the same internal invocation function. The future gate must sit below both entry points and immediately above the sole transport submission. Route workflow and legacy requests through that gate, including any internal callers. Do not expose the underlying client as a bypass. Existing HTTP routes, permission checks, and legacy response shapes stay unchanged.

Legacy calls without a caller idempotency key receive a server-generated key and attempt identity. A repeat call with a new key still encounters the same stable provider and capability fence. A confirmed legacy call preserves its existing response shape. A denied or fenced call uses the existing failure convention without submitting. The gate must preserve one journal completion per invocation and attach its receipt to the existing reservation. Never call the old invocation path after reserving if that path can submit outside the gate.

Before enablement, enumerate and test every path to `s.call` and the transport. Prove that a legacy call cannot bypass a workflow fence, a workflow cannot bypass a legacy fence, and another process or older reader cannot concurrently own the same provider session. External calls made outside STYX remain outside its control. A migration or rollback with unresolved reservations requires exclusive ownership and review.
