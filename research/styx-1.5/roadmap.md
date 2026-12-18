# Implementation roadmap

All paths below are proposed. Existing bridge and UI behavior remains compatible. Each increment requires the full Node regression suite with RELAY_TEST_DB and STYX_PYTHON_EXAMPLE enabled, static and offline Edge checks, public synthetic isolation checks, and focused new tests. Live pairing remains operator controlled.

## 1.5.0 Contracts and validation

- [x] Add bridge/orchestration/contracts.cjs and planner.cjs. Load schema version 1, validate shape with a pinned validator, then enforce semantic constraints. Keep validation pure.
- [x] Add tests/orchestration-contracts.test.cjs with the synthetic examples and negative fixtures. Reject unknown fields, duplicate IDs, invalid bindings and forward references.
- [x] Pin canonicalization and digest vectors across platforms. Record schema and definition digest algorithm in the contract.
- Completion requires deterministic plans from identical input and explicit errors for unsupported schemas. No invocation route is exposed.

Implementation is committed locally. See [1.5.0 engineering acceptance](1.5.0-acceptance.md) for the source checkpoint and actual validation results.

## 1.5.1 Sequential execution

- [ ] Add bridge/orchestration/coordinator.cjs with a dependency-injected gateway and clock. Implement one active run, idempotent start, ordered steps and cooperative cancellation.
- [ ] Add bridge/orchestration/memory-store.cjs for bounded run state and revisioned definitions. Persist definitions only through an atomic repository outside the static tree.
- [ ] Add orchestration-engine tests with a fake gateway. Cover cancellation races, duplicate start and timeout ambiguity.
- Completion requires passing the status then sum fixture without network access. No live API until authorization integration is reviewed.

## 1.5.2 Correlation and provenance

- [ ] Extend the journal with an internal completion receipt carrying the existing UUID. Keep legacy response shapes compatible.
- [ ] Add bridge/orchestration/events.cjs for ordered bounded event buffers and correlation. Emit attempt IDs before dispatch and link actual journal IDs after completion.
- [ ] Test concurrent completion, retention gaps and exactly-once terminal events. Never fabricate journal entries for preflight rejection.
- Completion requires metadata-only events and parent run correlation through success, denial and failure.

## 1.5.3 Structured parameter mapping

- [ ] Add bridge/orchestration/bindings.cjs for strict scalar literals and JSON Pointer access to prior normalized results.
- [ ] Validate required fields, safe integer bounds, enum values and unknown arguments against the current schema. Reject prototype keys and coercion.
- [ ] Add tests for escaped pointer tokens, missing values, type mismatch and schema drift.
- Completion requires deterministic binding and zero dispatch for invalid inputs.

## 1.5.4 Restricted cross-provider orchestration

- [ ] Add bridge/orchestration/gateway.cjs as the sole coordinator adapter to registry.act. Recheck identity, connection, schema digest and policy per attempt.
- [ ] Add authenticated routes in bridge/server.cjs only after policy review. Follow existing host, origin, size and bearer checks.
- [ ] Test two synthetic providers with separate decisions. Live execution remains limited to approved Python tools. Live cross-provider expansion requires a separately approved policy and tests.
- Completion requires denial of Relay and HTTP live calls even when a plan was previously eligible.

## 1.5.5 Workflow management and acceptance

- [ ] Add dist/orchestration/workspace.js and styles using existing typography and green accents. Place workflow controls under Advanced.
- [ ] Add deterministic fixture transport, revision selection, run inspection and cancellation. Regenerate provider panel and public projection from source.
- [ ] Add browser tests for keyboard navigation, stale revisions, mode labels, disabled controls and refresh.
- Completion requires the acceptance matrix, reproducible package and human review. Record live paired results separately from simulation.

## 1.6 boundary

Dagu lifecycle, schedules, external workers and durable recovery require a separate design and authorization review. No automatic scheduling of live MCP calls in 1.5.
