# STYX product status

## Product intent

STYX is an independent operational workbench that helps people discover capabilities, inspect execution, observe infrastructure and use local analytical data. Its guiding principle is **STYX — Execute. Observe. Understand.**

AI is optional. Deterministic workflows remain human-operable and do not require an LLM.

## Available in Preview 1

The inherited workbench includes the terminal, job management, monitoring, snapshots and DuckDB-backed analysis. MCP features include provider lifecycle management, capability discovery, schema-based controls and constrained invocation. Workflow features include versioned contracts, validation, deterministic planning, scalar and structured mappings, simulation, cancellation, event history and provenance.

Public simulation distributions are isolated from private infrastructure and use synthetic data.

## Boundaries

- Discovery does not authorize execution.
- Local capability invocation requires explicit provider and capability approval.
- The public simulation does not access live infrastructure.
- Live orchestration is not globally enabled.
- No project-wide license has been selected.

## Proposed future direction

External log ingestion, automatic execution-to-telemetry correlation, behavioral profiling, reusable skill scaffolding and deeper orchestration-provider integrations require future design and review. They must not be described as current capabilities.
