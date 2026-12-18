# Contracts and execution semantics

The schema uses JSON Schema 2020-12. Each record carries kind and schemaVersion 1. The root accepts any one record. Examples are an array of independent records; validate each element. Schema validation establishes shape only. The planner and runtime enforce the invariants below. Runtime validation uses Ajv 8.17.1 with ajv-formats 3.0.1, both pinned exactly. Ajv 2020 handles the selected draft, while ajv-formats supplies UUID and date-time format checks. These are runtime dependencies for the private Node reader. Static and offline browser artifacts do not load them.

## Definition and plan

Workflow ID identifies a definition. Revision increases by one on save with compare-and-swap against the current revision. Old revisions are immutable. Revisions and all integer values are bounded by JavaScript's safe integer range. Limit 32 ordered steps, unique IDs, 32 bindings per step. Reject duplicate binding targets, missing required inputs, unknown fields, forward references, cycles and unsupported types. Provider identifiers follow the registry's exact rule `^[a-z0-9][a-z0-9-]{0,63}$`. Resolve exact provider ID and tool name. Digest the canonical input schema and compare at dispatch. Canonicalize JSON using recursively sorted object keys, UTF-8 and ECMAScript JSON number rendering, preserving array order and normalizing negative zero. Pin the algorithm to v1 and use SHA-256. A changed schema requires a new revision and approval review.

Plan definitionDigest is SHA-256 over the canonical complete workflow definition. A plan includes workflowId, workflowName, revision and steps, allowing validation to reconstruct the exact definition and verify its digest before checking planId. Deterministic planId is UUID version 5 using namespace `9f847b90-6504-5a34-9b25-ef8e6137ad20` and canonical identity object `{kind:"plan-identity",schemaVersion:1,definitionDigest,mode}` as its name. Validation recomputes this ID. The plan identity binds source revision and content through definitionDigest and distinguishes simulation from live mode. Replanning the same definition and mode gives the same ID. This is a content address, not an authorization token.

The supported executable input-schema subset is an object with named primitive properties (`string`, `integer`, `number`, `boolean`), an optional unique `required` list, and omitted or false `additionalProperties`. Scalar properties may use `enum`, `const`, numeric inclusive or exclusive bounds, string minimum or maximum length, and title or description annotations. Integer values and integer bounds must be safe integers. Nested objects, arrays, unions, references, patterns, formats, defaults, conditional keywords, `multipleOf`, and unknown keywords are rejected for planning. Discovery remains valid when its input schema falls outside this subset, but no executable plan is produced from a schema the planner cannot faithfully validate. An omitted `additionalProperties` is treated as closed because the current invocation adapter rejects undeclared arguments. String length uses Unicode code points.

Definition validation is structural and semantic. It does not require a currently discovered or connected provider. Plan construction additionally requires an exact discovered provider/tool descriptor, matching schema digest, a supported input schema and valid bindings. Execution eligibility is a separate assessment requiring enabled and connected provider state, explicit per-tool approval, the current read-only annotation restriction, and the existing Python Example-only dispatch policy. Discovery alone never marks a plan executable.

A binding is a literal scalar or a JSON Pointer into a previous successful normalized result. Empty pointer selects the whole normalized value. Decode ~1 and ~0 in JSON Pointer tokens. Resolve object properties by own data descriptors and arrays by canonical zero-based indices. Reject prototype-related tokens, missing paths, accessors, proxies, sparse arrays, coercion and unsupported structures. The source result is first canonicalized as bounded plain JSON with a 256 KiB UTF-8 limit, a 20,000-node limit, a depth limit of 64 and a one-million UTF-16-code-unit text budget. The coordinator retains this normalized value in transient run context only and discards it at finalization.

Structured results require an explicit outputPointer that selects the scalar checked against outputType and assertEquals. This projected scalar is the only result value included in the internal trace passed to validation. Bindings and conditions may select other scalar paths from the transient normalized structure. Scalar results use the empty pointer. Null, objects or arrays selected as input arguments, unsafe integers, and type mismatches fail before dispatch. Mapped values are validated against the exact current capability input schema, including required properties, type, numeric/string bounds, enum and const. A schema digest mismatch, unsupported schema keyword or cancellation request prevents dispatch. No execution result, bound argument or full structured payload is retained in event history, receipts or returned run snapshots.

An optional assertEquals checks the projected scalar with strict type and value equality before a step succeeds. A mismatch fails the step with invalid_result. The assertion value must match outputType.

Conditions resolve the literal JSON Pointer against the complete normalized result. The empty pointer selects the entire value, never the outputPointer projection. A structured source with a nonempty outputPointer cannot use the empty pointer for a scalar condition or binding. The planner rejects these definitions. A nonempty pointer can select the declared projection or another scalar. At runtime the operand must have the same scalar type as equals, with integers restricted to safe integers. Missing paths, null, objects, arrays and incompatible types fail the step with invalid_input before authorization or dispatch. A compatible unequal value skips the step with condition_false. An unavailable or unsuccessful prerequisite also fails with invalid_input. Remaining steps are skipped with upstream_failed. A condition never grants permission.

## Execution

Plan ID binds definition digest, mode and ordered step snapshot. Run ID is a new UUID. Use an idempotency key supplied by the local client, scoped to reader session and plan digest. Store it for the run retention window. Repeated identical starts return the same run; conflicting reuse returns 409. Expiration is visible to the caller.

Run transitions queued → running → succeeded, denied, failed or cancelled. Terminal states are immutable. Each planned step receives one attempt record, including skipped steps. Attempt ordinal is 1 in v1. No automatic retry. A new run is required to retry. A denied attempt terminates the run as denied. Invalid input, invalid output and transport errors terminate as failed. A timeout after dispatch may be indeterminate. Cancellation is a request until the active call settles or its timeout expires. Record its real outcome and skip remaining steps. Final run state is cancelled when cancellation was accepted before finalization.

Authorization decisions are server generated. Reasons include unapproved, disconnected, schema_changed and policy_error. Recheck policy and live connection immediately before dispatch. A denied preflight creates a step event without a legacy invocation journal entry. An actual registry dispatch correlates its journal ID to the attempt. Do not invent a journal entry for skipped or pre-dispatch denied steps.

Events have monotonically increasing per-run sequence numbers. Append before notifying clients. Event ID is unique. Start and finish events share attempt ID. Use wall-clock UTC for display and monotonic time for duration. Persist no arguments, raw results, credentials or free-form errors in provenance. Schema validation alone cannot prove transition legality, event order, digest correspondence or reason/status consistency. Enforce these in the coordinator.

## Proposed local API

Use authenticated same-origin loopback endpoints under /styx/orchestration. POST definitions with expectedRevision, POST plans with definition ID and revision, POST runs with plan ID and idempotency key, POST runs/{id}/cancel, GET runs/{id} and GET runs/{id}/events?after=sequence. GET definitions lists metadata. Require JSON content type, existing bearer and exact Origin on mutations, bounded bodies and response size. Never accept credentials, endpoints, commands or policy grants. Return 400 invalid shape, 401 expired pairing, 403 policy, 404 unknown ID, 409 revision or idempotency conflict, 429 capacity. Use stable error codes and omit raw provider errors. Idempotent cancel returns current state.

## Deterministic first scenario

Compile system_status with no inputs and add with literals a=19 and b=23. Validate Online before independently authorizing add. Normalize and validate 42. Both attempts share run ID and retain distinct attempt and journal IDs. A false condition skips add. Denial, disconnection, invalid result and failed transport stop the run. Replay uses fixture responses and a virtual clock, never calls the registry, and labels all events simulated. Compare normalized events after replacing generated IDs and timestamps with fixture values.

See workflow.schema.json and examples.json for concrete records. Example digests are synthetic placeholders.

See [structured result projection](mapping-note.md) for pointer semantics and examples.

Implementation details and documented baseline discrepancies are in [1.5.0 implementation notes](implementation.md).

## 1.5.0 review corrections

Plan records require `workflowName` and at least one step. Validation reconstructs the complete workflow from the plan's ID, name, revision and steps, checks its SHA-256 definition digest, then verifies the UUIDv5 plan ID. Mode is bound by the plan ID. This detects inconsistent edits, including revision and step changes. A party able to recompute the entire content address can create a different plan. The identity is not a signature or authorization grant. The unreleased v1 example and schema were updated together.

Standalone steps validate their nested binding and condition pointers. The public authorization helper validates the complete versioned record before checking decision/reason consistency. Canonical JSON accepts plain data arrays only and rejects accessors, sparse arrays, extra properties, proxies and non-data descriptors without evaluating getters.

The planner supports boolean and number schemas for planning. Current live eligibility additionally requires the existing Python tool allowlist (`add` and `system_status`) and only integer/string input property types. The compatibility check conservatively rejects any schema containing another property type, even if that property is optional. This assessment does not change registry policy or authorize a call.

## Trace invariants checked in 1.5.0

Trace validation checks the plan identity, unique attempts, result codes and output assertions, journal correlation, per-dispatch authorization, ordered contiguous events, sequential step start/authorization/finish, terminal run event completeness, and cancellation request ordering. Queued and running prefixes are supported. A cancelled run requires an accepted cancellation event. Remaining steps after cancellation must be skipped with the cancellation reason. Failed or denied steps halt subsequent execution.

Trace validation distinguishes an unavailable prerequisite from an unobserved structured path. It verifies conditions against the retained transient scalar projection when the pointer addresses that projection or a scalar root. Other structured paths are deliberately omitted from provenance. For these paths the validator checks prerequisite success and lifecycle ordering, including denied and failed dispatched attempts, while trusting the coordinator's runtime type check and comparison. No independent payload proof is recorded. A skipped step has no authorization or receipt. Pre-dispatch invalid-input failures may lack authorization and have no receipt or dispatch. Dispatched outcomes require allowed authorization and a correlated receipt.

The future coordinator remains responsible for actual authorization at dispatch, live schema rechecking, cancellation races and timeouts, persistence, event append atomicity, clock behavior and resource limits. A validated trace provides internal consistency evidence, not proof of a real invocation.

## 1.5.1 coordinator extension

A started step whose condition references a skipped prerequisite may finish pre-dispatch as failed/invalid_input, without authorization or a receipt. A false condition requires a successful prerequisite. Structured results and mappings are supported only through the synthetic gateway. Projected scalars are validated in the transient trace and omitted from retained metadata. Synthetic receipts never identify production journal entries.

## 1.5.2 provenance contract

New coordinator runs carry provenanceVersion 1. Their attempts reference receiptId, and completed dispatched attempts have exactly one receipt linked to the run, attempt and capability. A simulation receipt has source simulation and cannot contain journalId. A registry receipt requires a distinct journalId. Trace validation checks identity uniqueness, source against plan mode, outcome against the result, and event correlation. Existing traces without provenanceVersion retain their legacy journalId validation. Those legacy identifiers do not establish live provenance and must not be promoted to registry evidence.

A receipt describes the observed gateway outcome. A fulfilled gateway call can still fail output validation or an assertion. A timeout records indeterminate with inferred evidence because the underlying effect is unknown. A rejection records failed with observed gateway-failure evidence. Neither denial nor skipping creates an invocation receipt. Wall timestamps can move backwards. Durations use monotonic elapsed time.

The registry completion receipt references the existing journal entry. Registry denial still creates the legacy journal entry, but it is a policy decision record and cannot be represented as an invoked attempt. Registry failure may include client validation or transport failure. The current client does not provide a trustworthy finer classification. Receipt metadata contains no arguments, results or error text.

## 1.5.2 independent review corrections

RunEvents snapshots canonical plain-data input before sequence assignment and returns a detached record. Caller mutation cannot alter retained history. Coordinator recovery retains the last sequence boundary in its event window while invalidating the cursor and exposing the fault. Earlier polling cursors receive a gap covering discarded events. No synthetic events are inserted during recovery.

The registry journal validates RFC UUIDs and wall and monotonic clock values. It rejects duplicate IDs across pending reservations and retained rows. Pending reservations are capped at 1,000 and expire lazily after five minutes. Completed IDs are held for the configured entry-retention period. Invalid completion metadata is not committed and can be retried while its reservation remains valid. After an invocation, an internal journal failure reports dispatch uncertainty instead of a retry-shaped provider failure. Legacy success response shapes remain unchanged.
