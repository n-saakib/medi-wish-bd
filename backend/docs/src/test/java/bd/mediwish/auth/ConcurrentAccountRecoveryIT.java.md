# `ConcurrentAccountRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java)

## Purpose

Ticket 07 races (`integration`, `concurrency`, `recovery`), each a `@RepeatedTest(3)` with fresh Customers and two Admins signed in once per class. `AuthApi.race` releases both requests together; no production hook or gate orders them, so each test accepts every serial order the row locks allow and asserts the invariant that must hold in all of them.

- **C-01** Two completions with the right code: one `204`, one `400 RECOVERY_CODE_INVALID`; only the winner's password signs in; one `ACCOUNT_RECOVERY_COMPLETED` row.
- **C-02** One `commandId` sent twice: both `200` with the same check id, exactly one carries a code (`replayed: false`), the other is `replayed: true`; one row.
- **C-03** Two Admins confirm the same Customer with different ids: two rows, one live code, which belongs to the later row; the earlier code fails and the later completes.
- **C-04** Completion racing a role change to DeliveryPerson: the role change always succeeds; a `204` completion has `completed_at` no later than the role change, otherwise completion is `400` and the old password still works. Never a recovered DeliveryPerson.
- **C-05** Completion racing a sign-in with the old password: completion is `204`; the sign-in either fails or its session is refused (`401` on access and refresh). No active session remains; only the new password signs in.
