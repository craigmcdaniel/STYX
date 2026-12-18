# Engineering decision for STYX 1.5.4-A

## Recommendation

Approve a restricted internal registry adapter and a single-owner durable reservation ledger, subject to the gates below. Prefer SQLite WAL with synchronous FULL for the local transactional store. Keep the existing journal as completion history and preserve the coordinator's provider-independent interface. The ledger owns dispatch uncertainty across process restarts.

The initial allowlist remains python-example/system_status and python-example/add. A shared gate serializes authorization changes, reservation commit and transport handoff. Unresolved operations fence the stable provider and capability across keys and reconnections. Abandonment retains the fence until conclusive evidence is reconciled.

## Alternatives

| Option | Assessment |
| --- | --- |
| In-memory journal alone | Cannot preserve unresolved work across restart. Reject. |
| SQLite ledger and registry adapter | Recommended for one local owner, subject to platform durability tests. |
| DuckDB ledger | Existing analytical use does not establish suitability for dispatch recovery. Defer. |
| External workflow service | Adds deployment and operational dependencies. Defer. |

## Approval gates

1. Review Windows storage durability, exclusive ownership, backup, restore and corruption handling.
2. Approve operator identity, evidence requirements, conflict scope and key retention.
3. Prove that all policy and connection mutations share the dispatch boundary.
4. Pass crash, race, redaction and authorized Python integration tests.
5. Independently approve live enablement. No automatic retry, remote execution or new HTTP route is authorized.

The storage binding, migration policy and availability of trustworthy provider status evidence remain open. Unresolved operations may remain fenced indefinitely. See [architecture](architecture.md) and [acceptance](acceptance.md) for the proposed contracts and tests.

## Durable foundation

The isolated [SQLite ledger](ledger.md) implements the storage and ownership foundation in 1.5.4-B. Live dispatch remains disconnected. Independent review must approve storage assumptions, restore controls, trusted evidence and ownership at handoff before registry integration.
