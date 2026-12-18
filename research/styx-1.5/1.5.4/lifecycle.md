# Reservation and reconciliation lifecycle

## State and evidence

```mermaid
stateDiagram-v2
  [*] --> Reserved
  Reserved --> Rejected
  Reserved --> Intent
  Intent --> Rejected
  Intent --> Confirmed
  Intent --> Unresolved
  Unresolved --> Confirmed
  Unresolved --> Abandoned
  Abandoned --> Reconciled
  Unresolved --> Reconciled
```

Reserved means a committed reservation exists. Intent means durable dispatch intent exists and submission may have begun. Rejected requires proof that submission did not begin. Confirmed requires a positively validated correlated provider completion and a committed outcome record. Unresolved retains the fence. Abandoned records a decision to stop waiting and retains the fence. Reconciled requires an authorized, version-checked decision backed by verified evidence. A confirmed provider error does not establish absence of effects. A workflow assertion failure remains separate from provider completion.

## Invocation ordering

```mermaid
sequenceDiagram
  participant W as Coordinator
  participant G as Dispatch gate
  participant D as Ledger
  participant T as Transport
  W->>G: Submit immutable snapshot
  G->>G: Lock and authorize current state
  G->>D: Commit reservation and intent
  D-->>G: Durable commit confirmed
  G->>G: Recheck generation and expiry
  G->>T: Initiate submission under lock
  G->>G: Release lock
  T-->>G: Response or uncertainty
  G->>D: Commit verified outcome or retain fence
  G-->>W: Correlated disposition
```

A failed or ambiguous reservation commit prevents submission. Recover the ledger before accepting new work. A crash after reservation or intent leaves a fenced record on restart. If the post-commit check fails before submission starts, record rejection while holding the gate. A failure to record rejection leaves the reservation fenced. A failed completion write leaves the original reservation recoverable. A local timeout, cancellation or disconnect never proves that the provider stopped.

## Reconciliation ordering

```mermaid
sequenceDiagram
  participant O as Operator
  participant R as Reconciler
  participant D as Ledger
  participant P as Late response
  O->>R: Abandon with expected revision
  R->>D: Append decision and compare revision
  P->>R: Supply correlated completion evidence
  R->>D: Append evidence and compare revision
  D-->>R: Commit or revision conflict
  R->>D: Reread before a permitted transition
```

A late response after abandonment is recorded as evidence without resuming the workflow or releasing its fence. An authorized reconciliation can reference the same verified evidence. Compare revisions atomically and append evidence once. Repeated identical evidence is idempotent. Conflicting evidence or a second distinct completion for the same reservation requires investigation and scope quarantine. Never retry an invocation as part of reconciliation.

## Evidence contract

A provider completion record identifies its classification, unique evidence ID, receipt ID and kind, reservation ID, original request ID, attempt, provider, tool, connection generation and confirmed outcome. A trusted adapter must validate the provider response and associated journal receipt, then attest the record through an authenticated internal channel. Bind the attestation to the exact original session and request. Validate all fields, the result contract and the attestation before using it. Store only redacted metadata and an integrity reference. The model uses a private HMAC authority to simulate this boundary. MCP itself does not provide this attestation.

An operator assertion or manual investigation is separate evidence with actor identity, time, reason and references. It cannot establish provider completion by itself. The initial design permits release only with verified provider completion evidence and an authorized operator decision after abandonment. Unavailable evidence leaves the fence in place. Any alternative manual release policy requires separate approval. Enforce operator authorization and compare the expected ledger revision inside the serialized transaction.

## Closed transitions

The gate accepts separate commands for start, mark uncertainty, abandon and reconcile. Provider completion is accepted only through the trusted adapter. Uncertainty reasons are limited to timeout, lease_expired, transport_error, receipt_missing, cancel_requested and invalid_completion. A reason is never a command. Reject unsupported commands, reasons, stale revisions, duplicate identities with different content and conflicting terminal transitions before mutation.

## Protocol limits

MCP request IDs correlate responses within a session. They do not provide durable cross-session idempotency. Cancellation notifications request cancellation and can race with completion. Transport closure or killing a local client does not establish rollback. STYX owns its reservation, conflict and reconciliation policy. It cannot promise exactly-once external effects.

Primary references are [MCP cancellation](https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/cancellation), [MCP transports](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports), and [MCP tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools).
