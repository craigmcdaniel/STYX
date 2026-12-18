# STYX architecture

STYX extends the Relay workbench with an operational capability layer while retaining the existing interface and deployment options.

## Implemented components

- **Workbench UI:** terminal, job management, monitoring, snapshots, capability catalog and workflow workspace.
- **Reader and registry:** local provider lifecycle, discovery, explicit approval and restricted invocation.
- **Workflow contracts and planner:** versioned workflow definitions, semantic validation, canonical identity and deterministic plans.
- **Coordinator and mapping:** ordered execution, conditions, scalar and structured bindings, cancellation, bounded run state and provenance.
- **Restricted gateway and reservation ledger:** serialized dispatch checks, local durable reservation, fencing and evidence-bound reconciliation. These components remain isolated from globally enabled live orchestration.
- **Analytics:** local DuckDB storage and portable snapshot analysis.
- **Simulation:** deterministic synthetic provider and telemetry data for public, offline and browser acceptance.

## Deployment boundaries

| Distribution | Behavior |
| --- | --- |
| Portable ZIP | Local application files, test sources and synthetic fixtures. A local reader uses the existing authorization policy. |
| Standalone HTML | Offline synthetic workbench and browser DuckDB functionality. No live reader connection. |
| Static simulation | Browser-only synthetic demonstration with live-provider controls disabled. |
| Docker | Existing packaged reader deployment with isolated persistent storage. The package does not automatically grant provider approval. |

## Trust principles

Capability discovery is descriptive. It does not grant invocation authority. Provider enablement, connection state, approval, supported schema, tool allowlist and current policy are checked by the restricted registry path. Orchestration requires an independent authorization decision for every invocation.

Synthetic receipts are labeled as simulation. Actual registry receipts and simulated events are not interchangeable. Uncertain external outcomes require reconciliation. No general exactly-once guarantee is claimed for MCP operations.

## Architectural direction

Providers and execution backends remain modular. Dagu integration, automatic telemetry correlation, external log ingestion, behavioral profiling and skill scaffolding are potential future work. They are not presented as implemented preview features.
