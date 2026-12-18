# STYX 1.5.4-C restricted registry gateway

## Status

The internal gateway is implemented and exercised with isolated registry instances. It is opt-in through the registry constructor. The production reader does not configure it, and no workflow coordinator, HTTP route or deployment enables it. The existing production legacy path retains its previous behavior. Enabling live workflows requires migrating every legacy invocation through the same configured gateway and independently approving the cutover.

## Dispatch boundary

Both gated legacy invocation methods and the internal reserved invocation method use one serialized gate. Registry mutations, connect, disconnect, OAuth completion and close enter that boundary. A mutation request invalidates pending dispatch preparation immediately, including while a schema refresh awaits the provider. After refresh the gate checks the current policy, connection generation, approval, local Python allowlist, read-only annotation, exact supported input and output schemas, schema digest and mapped arguments.

The gate snapshots the complete request before queueing. The ledger derives its fingerprint from that snapshot. Reservation and dispatch intent must commit successfully before submission. The final ownership, policy and generation checks and transport submission occur synchronously within the gate. A requested policy change before handoff invalidates preparation. A change after handoff cannot undo the request. Transport submission begins when the MCP client writes the request to the session. A successful write does not prove provider receipt or exactly-once effects.

The client refreshes the tool list before a new dispatch. MCP offers no atomic schema-and-call operation. A provider can change independently after listing. A disconnected or changed session is rejected where detectable, and transport uncertainty stays fenced.

## Results and reconciliation

The adapter accepts the observed Python envelopes with one text block, a boolean error flag and, on success, one structured result. The text and structured scalar must agree. Add requires safe integers and status requires a string. Unknown schema constraints and ambiguous envelopes are rejected. A provider-reported error with a valid receipt is a confirmed error. Transport loss, missing journal receipt, invalid response and failed completion persistence remain uncertain. Workflow assertion validation is a separate pure check and never changes a confirmed provider outcome.

A STYX registry authority signs metadata after observing the correlated response and journal receipt. The signature binds the reservation, request, attempt, provider, tool, connection, outcome and journal ID. This is an internal attestation of the registry observation. MCP provides no provider-signed receipt. Synthetic evidence has a different kind and cannot satisfy the registry verifier. No raw arguments, results, credentials or provider errors enter the ledger.

After timeout or cancellation the original promise remains observed. A late completion may settle the ledger, but an abandoned workflow remains abandoned. An authorized operator may reconcile using the stored verified metadata. The authority reconstructs the original attestation and the ledger verifies it against the stored proof. No external invocation is retried. A replay returns disposition metadata and cannot reconstruct a result or submit again. Legacy successful responses preserve the existing result shape. Legacy calls receive server-generated keys and share the same capability fence.

## Remaining production gates

- Provision separate protected ledger and attestation keys from OS secret storage. Define rotation, backup and revocation. The test keys are synthetic only.
- Implement authenticated operator identity and authorization. A callback is a trust boundary, not an identity system.
- Require an independent high-water witness and controlled restoration. An older valid database substituted in place cannot be detected from that database alone.
- Restrict local directory ACLs, prohibit untrusted writers and network filesystems, and retain exclusive ownership through handoff and observer drain.
- Validate Node 22.13+ and other target runtimes. Tests used Windows Node 24.22.0.
- Verify storage flush and physical power-loss behavior on target hardware. Process termination tests cannot establish physical durability.
- Review connection/schema race limits, provider behavior, journal loss and shutdown procedures. The reader's legacy path must be explicitly configured for the shared gate before live enablement.
- Obtain independent approval before coordinator integration or production enablement.

Isolated tests with an injected Python session use synthetic mode and a test-only synthetic authority. The live-mode registry authority accepts only registry completion evidence. The two evidence kinds cannot satisfy each other's verifier. An actual Python integration test uses the standard stdio connector and the registry authority.

## Inspection and pending mutations

Registry inspection returns detached copies of approval lists and nested tool metadata. Policy mutation payloads are validated and copied as plain data before they enter the queue. Accessors, proxies and unsupported data are rejected without evaluating them. Caller changes after submission cannot change a queued update. Connection and policy identifiers exposed by the dispatch descriptor are scalar values.

A valid mutation or closure request advances the preparation epoch immediately, even when its serialized operation is still queued. The gateway checks that epoch after schema refresh, after reservation, and at the final synchronous handoff alongside ownership, current authorization, connection generation, schema and cancellation. A change before intent rejects the reservation without dispatch. A change after durable intent prevents submission and leaves the reservation unresolved and fenced with the bounded reason `handoff_prevented`. That state supplies no evidence of an external invocation. Resolve it through the approved reconciliation process. No automatic retry occurs.

The same boundary covers gated legacy calls and reserved calls. A request made after transport handoff cannot revoke the submitted operation. These guarantees apply to a registry configured with the gateway. Production cutover still requires independent approval and protection of every legacy execution path.
