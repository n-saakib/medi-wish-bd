# `EnvironmentTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/EnvironmentTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/EnvironmentTestApi.java)

Ticket 54 IT helper shared by `EnvironmentIsolationIT` and `EnvironmentIdentityMigrationIT`.

| Member | Behavior |
| --- | --- |
| `holdClaimLock(database)` | Takes `pg_advisory_lock(DatabaseEnvironmentClaim.LOCK_CLASS, hashtext(<schema>))`, the claim's per-schema key, on a dedicated connection; closing unlocks and closes it (use with try-with-resources). |
| `refusedStart(properties)` | Starts a process that must be refused within `PROMPT_REFUSAL` (2.5 s, inside the harness's 3 s socket timeout) and returns the exception; a start or a slower refusal fails the case. |
| `assertClaimRefused(failure)` | The most specific cause is an `IllegalStateException` with `DatabaseEnvironmentClaim.RULE`, and no cause is a socket, I/O-interrupt or SQL timeout or says "timed out" (a lock wait that ran into the 3 s socket timeout would otherwise pass as a refusal). |
| `tableExists`, `identity`, `changesets`, `changelogLocked`, `rows(tables...)` | Run-schema state: the claimed environment(s), applied changeset count, Liquibase lock, and each table's rows as sorted text for before/after equality. |
| `files(directory)`, `contents(directory)` | Capture or storage files as sorted `<relative path> <SHA-256>` and their text for privacy scans. |
