# `ConcurrentContactChangeIT.java`

Source: [`src/test/java/bd/mediwish/auth/ConcurrentContactChangeIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ConcurrentContactChangeIT.java)

## Purpose

Deterministic PostgreSQL lock races prove that contact changes and their password attempt limit serialize per User.

- A refresh that finishes while an email change waits on the User row is revoked when the change commits; the same holds for a mobile change.
- Two wrong passwords racing at four counted attempts count only the fifth: one is `400 CURRENT_PASSWORD_INVALID`, the other `429 TOO_MANY_ATTEMPTS`, leaving five attempts and five `CURRENT_PASSWORD_FAILED` rows.

## Deterministic ordering

A second JDBC transaction holds `SELECT ... FOR UPDATE` on the User row. The test follows the recursive `pg_blocking_pids` chain until the expected application requests are waiting, then commits the gate, so the operations provably overlap at their persistence boundary without timing sleeps.

Every application and schema is closed by the test. Tagged `integration`, `recovery` and `security`.
