# STYX 1.5.0 implementation notes

The contract modules are intentionally isolated under `bridge/orchestration`. This milestone does not add registry calls, HTTP routes, provider execution, UI or storage. `validateDefinition` is independent from provider availability. `createPlan` requires an explicit discovery snapshot and validates the complete executable input-schema subset. `assessExecutability` adds connected, enabled, approved, read-only and current-policy checks. None of these functions invokes a capability.

The contract module exports `validateRecord`, `validateDefinition`, `validateAuthorization`, `validateTrace`, `validateCapabilityReference`, `validateInputSchema`, `validateInputArguments`, `canonicalJson` and the identity helpers. Validation returns the checked record or throws `ContractError` with a stable `code` and optional shape-error details. `createPlan(workflow, {capabilities, mode})` returns `{plan, diagnostics}`. A descriptor has exact `providerId`, `toolName`, `inputSchema`, `enabled`, `connected`, `approved` and `readOnlyHint` fields. The plan is schema-versioned, UUIDv5-addressed, deeply frozen and contains the workflow step snapshot. `assessExecutability` returns `validDefinition`, `executable` and reason-coded issues. It is an assessment only, not an authorization grant.

## Input schema subset

Supported root keywords are `type: object`, `properties`, `required`, `additionalProperties: false` or omitted, `title` and `description`. Supported scalar types are string, integer, number and boolean. Scalar constraints are `enum`, `const`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minLength`, `maxLength`, `title` and `description`. Unknown constraints are rejected. Nested schemas, arrays, `$ref`, unions, `pattern`, `format`, defaults, `multipleOf` and conditional constraints are unsupported. The restricted adapter currently accepts only declared arguments, so an omitted additionalProperties is treated as closed. Plan-time literals are checked against all supported constraints. Dynamic bindings must have compatible declared scalar types. A nonempty structured-result pointer or a dynamic value with enum/const constraints is retained in a structurally valid plan with a diagnostic, while `assessExecutability` reports it as non-executable until a later mapping milestone can prove it.

## Determinism and immutability

Canonical JSON recursively sorts object keys by JavaScript UTF-16 ordering, preserves array order, uses `JSON.stringify` string and finite number rendering, emits `-0` as `0`, and rejects unsafe integers, invalid surrogate sequences, non-JSON values, cycles, prototype-related keys, more than 20,000 nodes, depth above 64, and string/key text above 1,000,000 UTF-16 code units. Definition and input-schema digests use SHA-256 over UTF-8 canonical JSON. Plan IDs use UUIDv5 with fixed namespace `9f847b90-6504-5a34-9b25-ef8e6137ad20` and the canonical identity object documented in `contracts.md`. Contract validation recomputes and verifies the plan ID. The frozen plan contains a canonical deep copy of the definition steps.

## Discrepancies found and resolved

- The first research schema allowed dots and underscores in provider IDs and accepted lengths up to 128. The existing provider registry allows only lowercase letters, digits and hyphens, up to 64 characters. The capability-reference schema now matches the registry.
- Revision, event sequence and assertion integer bounds were incomplete in the research JSON Schema. The schema now has safe-integer bounds, with matching semantic checks.
- The research examples use placeholder capability schema digests. The example plan now includes workflowName and its actual definition digest and UUIDv5 identity.
- The existing MCP client rejects undeclared arguments, even when a discovered input schema omits `additionalProperties`. Planning follows this stricter existing behavior and does not infer permission from the schema's default-open behavior.
- The existing registry list response exposes approval but omits the provider tool's `readOnlyHint`. Executability assessment requires the caller to supply that annotation from the same discovery snapshot. The 1.5.0 code does not alter registry responses.
- Current registry policy allows only enabled, connected, explicitly approved Python Example tools, and the MCP client requires `readOnlyHint: true`. The planner preserves this gate in its eligibility assessment while allowing a deterministic plan to be built from discovered metadata without treating it as permission.

## Dependency decision

Ajv 8.17.1 and ajv-formats 3.0.1 are exact runtime dependencies. Ajv's Draft 2020-12 implementation and strict keyword validation were selected to validate the existing machine-readable contract without implementing a second JSON Schema engine. `strictRequired` is disabled because the source schema's conditional binding branches use `required` under `if`/`then` against properties declared in the parent object; other strict validation remains enabled. ajv-formats provides the UUID and date-time formats used by current contracts. There is no runtime code generation or third-party validator added to the browser bundle. `npm ci` resolves the exact lockfile tree. Both packages become part of Node installations for the private reader, with modest install-size and supply-chain update obligations. The existing static, standalone and public browser outputs do not import this backend module.

## Verification boundaries

The 17 example records are independently shape and semantic validated. A separate test fixture constructs complete coherent traces linking plans, runs, attempts, authorization decisions, results and ordered events. The planning acceptance builds the Python `system_status` then `add(19, 23)` plan using synthetic discovery metadata only. It never starts the provider or calls the registry.

## Independent review corrections

The review reproduced nine defects on `0c8e9d7`. The fixes enforce the registry's explicit Python tool allowlist for eligibility, use strict scalar matching for integer conditions, verify complete plan content and revision, require nonempty plans, validate nested pointers and complete authorization records, distinguish planning types from live transport types, and reject array accessors and proxies without evaluating them.

The v1 plan schema now includes required `workflowName`. This permits recomputing the original workflow digest from the complete immutable snapshot. Previously generated v1 plans without that field must be regenerated from their original workflow. The sample records were updated. Trace validation now checks ordered lifecycle events, per-invocation authorization, cancellation, and scalar condition outcomes. Future coordinator responsibilities are listed in [contracts.md](contracts.md).

## 1.5.1 implementation

SequentialCoordinator.start(plan, { idempotencyKey }) returns a detached queued snapshot. get, wait and cancel operate on run IDs. All snapshots contain run, attempts, authorizations, redacted results and ordered events. wait resolves after finalization. Keys are scoped to one coordinator instance. An identical retained key and plan returns the existing run; a different plan conflicts. A distinct start while active is rejected. Completed runs are evicted in completion order after 50 by default, with their keys and revision references. After eviction or process restart a key is new and can dispatch again. Retained workflow ID and revision pairs cannot be reused with different content. There is no durable definition repository or cross-session revision guarantee.

Cancellation is cooperative. A queued cancellation is recorded immediately after run_started. Cancellation during authorization prevents dispatch. Cancellation during invocation waits for the actual outcome or timeout, records that outcome and skips later steps. It does not undo effects. Invocation timeout produces failed/indeterminate with a synthetic receipt and is never retried automatically. An unresolved invocation may settle after the run finishes. A new explicit start after timeout can dispatch again, so callers must reconcile ambiguous outcomes before requesting another run. Authorization timeout or malformed decisions fail closed with policy_error. A missing descriptor or changed schema fails before dispatch. Missing scalar condition prerequisites fail with invalid_input. False conditions skip without authorization.

The timeout and ID factory and clock are injectable. Memory is bounded by retained runs and the contract limit of 32 steps per plan. No raw results or arguments are retained in run metadata. Transient values are cleared at completion. Synthetic trace validation checks lifecycle consistency; the redacted polling view is not itself a complete validation trace. No persistent storage, API routes, UI, transport integration or production journal changes were introduced.

## Coordinator review corrections

The coordinator reserves a bounded set of validated UUIDs before exposing a run. ID conflicts are checked against active and retained reservations. The factory remains responsible for uniqueness beyond the retention window.

Gateway authorization data passes plain JSON validation before any field is read. Native promises are handled through the intrinsic promise method. Arbitrary thenables are never assimilated. Cancellation is checked again before authorization is recorded and before invocation.

A terminal event stays private until the full trace validates. Unexpected coordinator faults produce a failed recovery envelope with an incomplete-trace flag and conservative dispatch uncertainty. The envelope discards partial trace data and follows normal retention and idempotency rules. It cannot serve as a complete audit trace.

Before accepting a live gateway in 1.5.4, define and test reconciliation of indeterminate invocations and the policy for blocking or explicitly authorizing subsequent runs. Synthetic timeout completion does not establish that the underlying call stopped.
