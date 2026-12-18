# How the original Relay workbench fit together

This sanitized historical note describes the earlier workbench lineage that STYX continues to extend. It is retained for context and does not define every current implementation detail.

## Workbench

The original application combined a browser interface with a local reader. The interface presented operational views, while the reader handled local tasks and data access under its configured boundaries.

## Observation and analysis

Synthetic and imported observations could be presented in charts, snapshots and local analytical queries. DuckDB enabled portable analysis without requiring a hosted analytics service.

## Extension model

The STYX work continues the same modular approach. Providers expose capabilities, the registry manages local connection and authorization, and the workbench presents discovery and execution history. Workflow planning adds repeatable deterministic sequencing while preserving per-invocation authorization.

For current behavior, see [the STYX architecture](../ARCHITECTURE.md) and [getting started](STYX-Getting-Started.md).
