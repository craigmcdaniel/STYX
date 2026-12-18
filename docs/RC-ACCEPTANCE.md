# STYX 1.4.5-rc.1 acceptance record

17 December 2026 | Integration branch only | Hold final release

Source commit 86926a9b6aabdd99c1e78e0c1d348d636fd5ae00. This record is external to the package to avoid a circular digest. See [the matrix](../RC.md), [input comparison](../COMPARISON.md), [regression output](rc-results.tap), [offline evidence](rc-offline.png) and [staged Site evidence](rc-static.png). Both screenshots show synthetic history.

| Artifact | SHA-256 |
|---|---|
| STYX-Workbench-1.4.5-rc.1.zip | 0b35c080679cee59f40ed531f260d6d574fe8e7d059661821997126696664f71 |
| STYX-Workbench-1.4.5-rc.1.html | 8c2ca7801ffd526915403ab0433b2e2dac1aa6631d1ca106f893bb1a893b8734 |

Verified in a clean clone on the same Windows toolchain. The static download and embedded ZIP matched. All 42 automated tests passed with zero failures and skips. Edge browser acceptance passed for the staged Site and offline file. Native DuckDB reopened both browser exports with 750 observations each.

## Live reader after operator-approved restart

The process on loopback port 8787 served the RC header. The unpaired registry GET returned 401. The operator paired in a fresh Edge session. The isolated registry had no completed attempts. Desktop Commander was disabled with no invocation control. A new local Python example profile was explicitly enabled with add and system_status approved. The browser discovered two capabilities. The live stdio example returned 42 for the test sum and Online for parameterless status. Refresh history showed two allowed successes with distinct UUIDs, ordered start and end timestamps, nonnegative durations and only the expected metadata keys. A full browser reload required manual re-pairing and returned identical events. No pairing material, event identifiers or raw payloads appear in this record.

The RC reader remains running with the isolated registry. Previous credentials and connections were invalidated by restart. No live OAuth flow, connected remote catalog or remote disconnect was tested in this run. Remote actions remain disallowed. The old authenticated session was never inspected. The exact behavior of its journal remains unknown.

## Decision

Source, automation, portable and local Python gates pass. The existing hosted dev Site passed the listed baseline checks, but it still serves dev. Hold final release until an authorized private RC deployment has passed hosted acceptance and the operator has reviewed the remaining remote OAuth and tablet checks. No merge, release tag, portfolio change or Site replacement.
