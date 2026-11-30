# `ConcurrentProfileIT.java`

Source: [`src/test/java/bd/mediwish/auth/ConcurrentProfileIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ConcurrentProfileIT.java)

## Purpose

A dedicated guarded PostgreSQL schema and real application exercise stale-edit serialization, identical retry idempotency, competing mobile changes, uniqueness rollback and closure guards.

## Deterministic concurrency

An independent JDBC transaction holds the caller's row or an uncommitted unique identifier. Before release, `awaitBlocked` reads that connection's `pg_backend_pid()` and follows the recursive `pg_blocking_pids` waiting chain, requiring the expected contenders to depend on that gate. Bounded polling observes database state instead of assuming a scheduling delay.

HTTP futures assert 200/409 outcomes, version and returned profile state. Two blocked mobile changes from one version apply only one. An uncommitted email or mobile collision hits the database unique-index fallback (`409`) and rolls back the whole edit, with no `MOBILE_CHANGED` audit row. Of two Users racing for the same mobile, only one gets it. Contact-changing edits supply the current password.

Both closure orderings are covered. A closure committed before the blocked PUT yields `ACCOUNT_CLOSING`. For the reverse order, a run-schema deferred trigger pauses the real PUT at commit on a held advisory lock; releasing the gate lets the saved edit commit first and the closure apply afterwards.

Tests remove the temporary trigger and function and close connections, workers, application and their own schema. Tagged `integration` and `recovery`.
