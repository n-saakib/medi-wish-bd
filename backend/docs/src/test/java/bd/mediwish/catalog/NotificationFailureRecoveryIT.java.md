# `NotificationFailureRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureRecoveryIT.java)

Ticket 52 IT-52-06 (tags `integration`, `recovery`; AC1, AC2; C4, C15). 4 tests:

- **a.** A restart keeps a retrying delivery's projection and next attempt time.
- **b.** An expired, not yet recovered lease reads `PENDING` before and after recovery, then `SENT` once.
- **c.** A database lost while a read or a follow-up waits on a lock answers a bounded `500`/`503` (never an empty `200`) and persists nothing; retries work. After each cut the proxied pool is soft-evicted: Hikari skips the liveness check on a connection used in the last 500 ms, so a dead one could fail the next request before it reached its lock.
- **d.** Both reads write nothing (they pass under INSERT-or-UPDATE commit-time triggers); a follow-up under one fails whole and succeeds once the trigger is dropped.
