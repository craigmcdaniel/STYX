# STYX 1.5 capability orchestration

Research and engineering specification, 17 December 2026. Baseline 6278cfb37c2a4929ad1ac351f26f3ab5e43a40a, with documentation checkpoint 8e0a6c3 supplied in the handoff. All new interfaces are proposed contracts.

## Reading order

1. [Architecture](architecture.md) covers the implementation assessment, design, lifecycle and safety boundaries.
2. [Contracts](contracts.md) defines validation and state transitions.
3. [Interface](interface.md) contains annotated wireframes.
4. [Roadmap](roadmap.md) assigns proposed files and completion criteria.
5. [Decisions and risks](decisions.md) records tradeoffs and unresolved choices.
6. [Acceptance](acceptance.md) gives the test matrix.
7. [Research](research.md) compares primary documentation.
8. [Schema](workflow.schema.json) and [examples](examples.json) are machine-readable.

The 1.5.0 implementation adds pure contracts and deterministic planning only. The proposed 1.5.1 sequential coordinator would use the existing reader and approved Python example. Dagu lifecycle integration belongs to 1.6. Live cross-provider execution requires a separately reviewed authorization policy. Current policy permits only the two Python tools.

[Structured result projection](mapping-note.md) · [Readiness](readiness.md)

The 1.5.0 implementation details, pinned validator decision and baseline discrepancies are documented in [implementation.md](implementation.md).

See the [1.5.0 engineering acceptance report](1.5.0-acceptance.md) for test results and review boundaries.
