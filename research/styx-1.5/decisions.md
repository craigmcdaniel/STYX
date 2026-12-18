# Decisions and risks

## ADR 001 — Internal coordinator

Accepted for proposal. Embed a coordinator in the local reader and inject a narrow invocation gateway. This preserves the existing authorization boundary and avoids a new service. Separate and hybrid deployments offer independent scaling at the cost of distributed identity and failure handling. Revisit in 1.6.

## ADR 002 — Immutable plans and sequential execution

Accepted for proposal. Pin definition and schema digests, execute in order and recheck current policy. Reject parallel branches and automatic retries in v1. This keeps failure and cancellation understandable. Future parallelism requires explicit dependency and resource semantics.

## ADR 003 — Memory history

Accepted for proposal. Retain bounded metadata in memory and definitions on disk. No durable replay promise. Durable event storage requires retention, access control and recovery design.

## ADR 004 — Separate simulation

Accepted for proposal. Use a deterministic fixture gateway with no network access. Mode is pinned in the plan. Public projections omit live routes and private downloads. Live mode requires the paired local reader.

## Risk register

| Risk | Impact | Mitigation | Residual |
|---|---|---|---|
| Discovery mistaken for authorization | High | Recheck at each dispatch and deny by default | Policy review required |
| Schema changes after planning | High | Compare digest and reject drift | Operator replans |
| Timeout after side effect | High | Mark indeterminate and prohibit automatic retry | Manual reconciliation |
| Cancellation races | High | Serialize state changes; stop future calls; record in-flight outcome | External effects can complete |
| Sensitive result leakage | High | Bounded transient projections; metadata-only events; text rendering | Review result field allowlists |
| Reader restart | Medium | Explicit session lifetime and lost-run status | No durable recovery |
| Duplicate start | Medium | Idempotency key plus digest, bounded retention | Expired keys require new run |
| Public demo escape | High | Static allowlist, no network adapter, CSP and browser tests | Review generated output |

## Unresolved decisions

- Confirm definition storage location and retention limits with the operator. Proposed limits are 100 definitions, 50 completed runs and 500 events per run.
- Confirm how the current registry exposes a completion receipt without changing existing clients.
- Approve result projection rules for each future live provider. Existing Python examples are the only live invocation targets.
- Decide whether a future release needs durable recovery or distributed workers. Both require additional design.
