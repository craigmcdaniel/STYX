# Acceptance matrix

All cases are proposed. Run synthetic tests first. A live Python test requires an explicitly configured paired reader and operator participation. Record evidence by commit, environment, mode and test ID.

| ID | Scenario | Expected result | Level |
|---|---|---|---|
| C01 | Valid v1 definition | Stable digest and ordered plan | Unit |
| C02 | Unknown version or field | Reject before save | Unit |
| C03 | Duplicate step or binding | Reject with field path | Unit |
| C04 | Forward reference or cycle | Reject | Unit |
| C05 | Unsupported schema | Inspection only | Unit |
| C06 | Literal unsafe integer | Reject | Unit |
| C07 | Missing pointer or prototype key | Reject without dispatch | Unit |
| C08 | Schema changes after plan | Denied schema_changed | Integration |
| A01 | Approved Python status and sum | Online then 42; two correlated attempts | Fixture and paired |
| A02 | Status returns unexpected value | Failed, sum skipped | Fixture |
| A03 | Sum authorization revoked | Denied, no sum call | Integration |
| A04 | Provider disconnects between steps | Denied disconnected | Integration |
| A05 | Tool reports error | Failed; remaining skipped | Fixture |
| A06 | Timeout after dispatch | Indeterminate failure; no retry | Integration |
| A07 | Condition false | Step skipped with no journal ID | Unit |
| A08 | Cancel before start | Cancelled; zero dispatch | Unit |
| A09 | Cancel during call | Record actual attempt, skip later steps | Integration |
| A10 | Cancel after terminal | Return terminal state unchanged | Unit |
| A11 | Duplicate matching start | Same run ID | Integration |
| A12 | Conflicting idempotency key | 409 conflict | Integration |
| A13 | Concurrent different run | Capacity rejection | Integration |
| A14 | Legacy invocation | Existing result shape preserved | Regression |
| A15 | Event ordering and IDs | Unique IDs, increasing sequence, one terminal event | Integration |
| A16 | Journal privacy | No arguments, tokens or raw results | Integration |
| A17 | Reader restart | Session loss visible, no implicit resume | Integration |
| A18 | Cross-provider simulation | Each fixture independently authorized | Fixture |
| A19 | Live HTTP or Relay invoke | Denied by existing policy | Integration |
| A20 | Unpaired or wrong origin | 401 or 403; zero dispatch | Security |
| A21 | Oversized body | Reject before parsing | Security |
| A22 | Stale revision | 409; original revision preserved | Integration |
| U01 | Approved catalog controls | Visible and usable | Browser |
| U02 | Advanced workspace | Primary Providers remains accessible | Browser |
| U03 | Simulated mode | Persistent label, no network calls | Browser |
| U04 | Keyboard and status | Focus and accessible status updates | Browser |
| U05 | Reload run | Read existing state, no duplicate start | Browser |
| U06 | Schema and journal disclosures | Collapsed by default | Browser |
| P01 | Portable and static build | Existing features and DuckDB export work | Regression |
| P02 | Public projection | No reader, private ZIP or live transport | Security |
| P03 | Original job scheduling and logs | Existing tests pass unchanged | Regression |
| P04 | Full Node suite | Zero failures and skips with optional dependencies | Regression |
| P05 | Rebuild same commit and toolchain | ZIP checksum matches | Release |

For every failure case assert the number of gateway calls, terminal status and event sequence. Browser simulation cannot establish live authorization. Gate release on paired Python acceptance and explicit human approval.
