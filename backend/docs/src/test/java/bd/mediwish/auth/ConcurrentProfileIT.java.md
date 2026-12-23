# `ConcurrentProfileIT.java`

Source: [`src/test/java/bd/mediwish/auth/ConcurrentProfileIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ConcurrentProfileIT.java)

## Purpose

Forced races of profile and contact saves (`integration`, `recovery`, `security`), on the shared context (`AuthApi.Shared`). A JDBC transaction holds the User's row or an uncommitted unique value; `awaitBlocked` follows the `pg_blocking_pids` chain from that connection before releasing it.

- Two different edits from one version, one of them also changing the mobile: one `200`, one `409 STALE_UPDATE`, and the stored profile is wholly the winner's.
- Two identical edits both succeed and raise the version once.
- An uncommitted email or mobile collision hits the unique index (`409 DUPLICATE_USER`) and rolls back the whole edit, with no change audit.
- Closure first refuses the waiting edit; edit first (paused at commit by a deferred trigger on that User, dropped afterwards) is saved and then closed; both orders run even when one fails.
- A refresh that finishes while a contact change waits is revoked by the committed change.
- Two wrong passwords racing at four attempts: one counts as the fifth, the other is `429`.
