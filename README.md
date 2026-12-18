# STYX - Execute. Observe. Understand.

STYX 1.5.5 Preview 1 is an independent operational workbench for capability discovery, workflow orchestration, execution logging, infrastructure observability and portable analytics.

STYX aims to make opaque software interactions discoverable, inspectable, repeatable and understandable. AI is an optional participant. Deterministic planning and operation do not require an LLM.

## Included functionality

- The existing workbench with terminal, jobs, monitoring, snapshots and local DuckDB analysis.
- MCP provider registration, connection lifecycle, capability discovery and schema-based controls.
- Restricted invocation through existing provider authorization and execution boundaries.
- Versioned workflow contracts, deterministic planning, structured parameter mapping, simulation, execution history and provenance.
- Portable, offline, static-simulation and Docker distribution models.

## Boundaries

Public simulation uses synthetic data and has no live provider transport. Live orchestration is not globally enabled. Local capability invocation remains limited by explicit provider enablement, capability approval, schema validation and existing registry restrictions. Discovery does not grant execution permission.

External log ingestion, automatic execution-to-telemetry correlation, behavioral profiling and reusable skill scaffolding remain proposed work. They are not release capabilities.

The guided onboarding walkthrough is a separate companion deliverable. It is not part of the STYX runtime, portable package or public simulation.

No project-level license has been selected. Third-party notices are preserved in dist/vendor/NOTICES.txt. Do not infer a project-wide reuse license from bundled dependency licenses.

## Regression tests

Use Node.js 22.13 or later, npm, Python 3.12, native Node SQLite and the pinned DuckDB Node package.

Create the example-provider environment with Python 3.12 and install examples/requirements.txt. Then install JavaScript dependencies with npm ci, set RELAY_TEST_DB=1, set STYX_PYTHON_EXAMPLE to the environment's Python executable, and run npm run test:all.

The complete qualification harness additionally uses tools/qualification/requirements.txt and an installed Microsoft Edge browser. See VALIDATION.md.

## Build artifacts

The portable package builder creates a portable ZIP, standalone offline HTML and static-site tree.

- python tools/package.py release/candidate
- python tools/public-demo.py release/candidate/public-demo
- python tools/public-source.py release/candidate

The source archive omits Git metadata, local state, dependency directories and build output. Each package is checksum-verified. These commands do not publish or deploy artifacts.

## Documentation

- Getting started: docs/STYX-Getting-Started.md
- Architecture: ARCHITECTURE.md
- Workflow guide: docs/STYX-Workflows.md
- Release information: RC.md
- Validation and qualification: VALIDATION.md
- Product status and boundaries: STYX.md

This source snapshot was derived from a private development checkout. The release manager should import the reviewed sanitized source tree into a separately prepared public repository. Do not publish the private Git history.
