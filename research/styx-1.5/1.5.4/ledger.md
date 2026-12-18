# Durable reservation ledger

## Scope

The isolated modules in `bridge/reservations/` provide storage and ownership only. No registry, coordinator, HTTP route or reader imports them. No module submits a provider request. A future dispatch gate must serialize policy changes, ownership checks, reservation, intent and transport handoff. It must hold ownership through synchronous submission and prevent close racing handoff. The caller must submit the exact immutable snapshot used to reserve. A returned permit is process-local, identity-checked and single-use. Replays and reopened reservations receive no permit.

## Runtime and storage

The implementation uses Node's built-in `node:sqlite` DatabaseSync. SQLite was added in Node 22.5 and the flag requirement was removed in 22.13. The existing application supports Node 22+, while this isolated module requires 22.13+ without flags. The verified runtime was Node 24.22.0 on Windows. Node 22 and other platforms still require acceptance testing. SQLite versions follow the Node distribution. No npm dependency or native addon was added.

A native third-party binding would add ABI and packaging maintenance. DuckDB remains the analytical store. SQLite is selected for small transactional state and OS locking. The ledger verifies WAL, synchronous FULL and foreign keys, checks integrity on open, and fails closed on contention or unsupported schema versions. See [Node SQLite](https://nodejs.org/api/sqlite.html), [SQLite WAL](https://sqlite.org/wal.html), [synchronous settings](https://sqlite.org/pragma.html#pragma_synchronous), [locking](https://sqlite.org/lockingv3.html) and [VACUUM INTO](https://sqlite.org/lang_vacuum.html#vacuuminto).

Use an existing private directory on a local filesystem outside the application tree. Restrict Windows ACLs or Unix ownership and permissions to the reader identity and authorized operators. Protect the whole directory, including owner.sqlite, ledger.sqlite, WAL, shared-memory files and ledger.state. Network filesystems, shared folders and untrusted directory writers are unsupported. SQLite durability depends on filesystem locking and OS and storage flush guarantees. Test actual hardware and filesystem behavior before live use. Process termination tests do not establish physical power-loss durability.

## Ownership

A separate SQLite database uses rollback journal mode and holds an exclusive transaction for the owner's lifetime. SQLite and the OS release the lock on process termination. Do not delete stale lock files. The canonical directory resolves directory aliases, while database files must be regular files with one link and cannot be symlinks. A persistent provisioning marker prevents silently recreating a missing or empty ledger. A partially initialized marker fails closed. Directory ACLs must prevent file replacement, unlinking and races by other users. This is cooperative process ownership, not protection against a privileged process or an external provider caller.

A live gate must call `assertOwnership()` immediately before transport handoff within its serialized boundary. It must never await between that check and submission, and must prevent closing the ledger while submission is possible. No live gate exists yet.

## Schema version 2

| Table | Purpose |
| --- | --- |
| meta | Ledger identity, key identifier and key check, persistent recovery hold |
| reservations | Unique reservation, request, attempt and idempotency identities, keyed fingerprint, provider and tool, schema and policy revisions, connection, mode, state, revision, intent marker and fence |
| evidence | Unique evidence and receipt identities, reservation link, outcome and keyed integrity digest |
| audit | Append-only sequence, timestamp, bounded event and reason, operator identity when applicable |

A partial unique index permits one fenced reservation per stable provider and tool. Connection generations and distinct keys cannot evade it. Revisions guard transitions. Evidence and audit rows reject updates and deletes. Idempotency rows and tombstones are retained indefinitely. The initial schema is created transactionally with user_version 2. Version 1 migrates under exclusive ownership in a transaction. Unknown versions and nonempty unversioned databases are rejected. Future migrations need an exclusive owner, verified backup, explicit version-to-version transaction and rollback testing. There is no automatic pruning.

## Lifecycle

Reserve creates a durable fenced record and returns an identity-checked, process-local permit only for a newly created reservation. Intent consumes that permit and commits dispatch intent. Rejection before intent also consumes the permit. A restart cannot resume or reject an old reservation as fresh. Uncertainty and abandonment retain the fence. A verified correlated completion can release it, except after abandonment, when an authorized reconciliation is also required. Diagnostic reasons never select transitions. Replayed identical evidence is idempotent; conflicting evidence fails closed. An abandoned workflow never resumes.

The evidence verifier and operator authorization callback default to denial. They are trusted internal integrations and are not implemented for production. Evidence contains only bounded identities, classification, outcome and proof. The verifier must authenticate a real registry completion and journal receipt bound to the original session and request. A synthetic test HMAC is not provider attestation. A production gate must reject unverified or uncorrelated evidence and investigate conflicting evidence.

## Keys and retention

Supply at least 32 random bytes and a stable key ID from protected OS secret storage. Never put keys in the repository, static tree, logs, command lines or portable package. The ledger stores a keyed check and derives HMAC fingerprints from the immutable request, including arguments. It never stores arguments or results. Key loss prevents reopening. Rotation is an explicit future migration or new ledger epoch with the old key retained for verification; historical fingerprints cannot be recomputed without raw arguments. Keep unresolved records and tombstones until an independently approved retention and reconciliation policy exists.

## Backup and recovery

The backup method uses SQLite VACUUM INTO to create a consistent snapshot in a new file outside the application tree. Protect and verify backups with the same ACLs and key controls. Restore only into an isolated directory while dispatch is disabled. Open with `restored: true` to persist a recovery hold before permitting access. The hold blocks new reservations and intent, persists on reopening, and has no automatic clearing API. A restored database without a provisioning marker is rejected unless opened in restore mode. An interrupted initialization requires operator review.

A stale backup cannot prove that later invocations never occurred. The marker detects missing or empty databases and unmarked copies, but cannot detect an older valid database substituted in place or rollback of the whole directory. Require controlled restore procedures and an independent high-water witness or equivalent operational reconciliation before live enablement. Never clear a hold merely because a lease expired or a backup opened successfully. Recovery from an unknown interval requires investigation of all potentially affected capabilities.

A conflict between verified completion records persists a global recovery hold. Further reservations, intent and evidence-based releases are blocked pending independent investigation. The database triggers protect normal application writes from updates and deletes. They do not provide tamper resistance against an administrator who can replace the database or alter its schema.

## Transaction acknowledgment and recovery

Each write transaction first creates and flushes an authenticated `transaction.pending` marker containing an operation UUID and bounded label. The same SQLite transaction records that UUID and label in `transaction_log`. After a successful commit acknowledgment the marker is removed. A definitive pre-commit error or failed SQLite commit with a successful rollback removes the marker and preserves the caller's permit. A commit error, lost acknowledgment, failed rollback or marker cleanup failure blocks the owner and invalidates all process-local permits. A surviving marker blocks new writes and dispatch checks after reopening. Reads remain available for diagnosis.

An authorized operator calls `recover(actor)`. Recovery validates the marker MAC and database integrity, then checks the transaction log for the operation UUID and matching label. A logged operation committed. An absent entry indicates rollback only under the documented assumption that the database and marker have not been independently rolled back or replaced. Recovery appends one audit record and records its own outcome idempotently before removing the marker. A lost recovery acknowledgment leaves the marker for another recovery attempt. Recovery never recreates a dispatch permit. Corrupt markers or unavailable storage require manual investigation.

For a rolled-back version 1 migration, recovery installs the version 2 log tables and records the rollback in the same transaction. A committed migration is recognized from its log entry. Interrupted initial provisioning can require manual review of the initializing marker. Never delete a pending marker to force progress.

An exact authenticated completion replay returns the current recorded disposition without a write when the evidence ID, receipt, reservation and keyed proof match. The supplied revision must be a positive safe integer no newer than the current revision. This accommodates a lost acknowledgment using the original revision. A blocked ledger requires recovery first. New evidence and operator reconciliation always require the current revision. A replay never resumes a workflow or releases another fence.
