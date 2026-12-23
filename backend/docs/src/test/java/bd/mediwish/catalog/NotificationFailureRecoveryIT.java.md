# `NotificationFailureRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureRecoveryIT.java)

Ticket 52 IT-52-06 (tags `integration`, `recovery`; AC1, AC2; C4, C15). 2 tests. A restart over a retrying delivery is `OrderNotificationIT`'s and an unrecovered lease is `OrderNotificationConcurrencyIT`'s.

- **c.** A database lost while a read or a follow-up waits on a lock answers a bounded `500`/`503` (never an empty `200`) and persists nothing; retries work. After each cut the proxied pool is soft-evicted: Hikari skips the liveness check on a connection used in the last 500 ms, so a dead one could fail the next request before it reached its lock.
- **d.** Both reads write nothing (they pass under INSERT-or-UPDATE commit-time triggers); a follow-up under one fails whole and succeeds once the trigger is dropped.
