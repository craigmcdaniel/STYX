# STYX 1.4.5-rc.2 parity plan

Baseline established before UI changes. Relay Site b405dc4 and its embedded 1.3.0 ZIP are the reference. GitHub development/styx-1.4 at b406e99 is the implementation source. The original Site remains separate.

| Area | Required behavior | Hosted / local boundary |
| --- | --- | --- |
| Workspace | Terminal, palette, shortcuts, parameters and jobs | Simulated in both |
| Operations | Start, schedule, stop, history, log expansion, webhook preview | No infrastructure dispatch |
| Monitor | Compact strip, full display, freeze, historical review | Live telemetry requires explicit reader pairing |
| Explorer | Minute/day, follow, overlays, event groups, partial data, JSON and CSV | Only synthetic data ships |
| Analytics | Local DuckDB queries and database export | Browser engine, native fallback in kit |
| Portability | Deployment ZIP, standalone HTML, Docker, local reader | Static hosting alone cannot run the reader |
| Providers | Register, edit, connect, inspect and disconnect | In-tab simulation or local reader registry |
| MCP | Discovery, filters, schema forms and approval checks | Sample tools hosted. Local invocation restricted to approved Python examples |
| Journal | Inspect completed attempts, UTC, UUID and outcomes | Demo memory vs authenticated local backend memory |
| Design | Retain Relay layout and navigation, use green brand accent | Verify desktop and tablet independently |

Testing limitations and results are recorded in VALIDATION.md. A simulated check cannot establish live provider acceptance.
