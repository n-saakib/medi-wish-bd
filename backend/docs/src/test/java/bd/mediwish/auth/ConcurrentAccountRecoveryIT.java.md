# `ConcurrentAccountRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java)

## Purpose

Ticket 07 races (`integration`, `concurrency`, `recovery`), with fresh Customers and two Admins signed in once per class. C-02 and C-03 are `@RepeatedTest(3)` and use `AuthApi.race`, which releases both requests together and accepts every serial order the row locks allow. C-01, C-04 and C-05 use the class's `queuedOnUserRow` gate instead, because a plain release rarely contends there (completion runs Argon2 before its transaction): a test connection holds `FOR UPDATE` on the Customer's `users` row, the first request is sent and the gate polls `pg_stat_activity` (same database and role, `wait_event_type = 'Lock'`, up to 10 seconds) until it waits, then the second, then the gate commits. Both requests are past Argon2 and take the row in the chosen order. With completion's locking reads replaced by unlocked ones, C-01, C-04 and C-05 fail. No production hook is involved.

- **C-01** Two completions with the right code, queued in a fixed order: the first `204`, the second `400 RECOVERY_CODE_INVALID`; only the first password signs in; one `ACCOUNT_RECOVERY_COMPLETED` row.
- **C-02** One `commandId` sent twice: both `200` with the same check id, exactly one carries a code (`replayed: false`), the other is `replayed: true`; one row.
- **C-03** Two Admins confirm the same Customer with different ids: two rows, one live code, which belongs to the later row; the earlier code fails and the later completes.
- **C-04, X-08** A role change to DeliveryPerson queued before completion: the role change `200`s, completion answers `400 RECOVERY_CODE_INVALID`, the overview then says `NOT_CUSTOMER`, the code stays refused, the old password still signs in and no completion is audited. Never a recovered DeliveryPerson. (The other order is the serial recover-then-promote case and needs no lock.)
- **C-05** A sign-in with the old password and completion, in both queue orders: completion is `204`; sign-in first gets `200` and its session is then refused (`401` on access and refresh), which tests completion's lock and revoke-all; completion first makes the sign-in fail `401 AUTHENTICATION_FAILED`, which tests `SessionService.create`'s hash recheck. No active session remains; only the new password signs in.
