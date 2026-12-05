# Ticket 07 backend acceptance tests

Tests for support-assisted Customer account recovery: the Admin identity-check routes `GET`/`POST /api/admin/users/{userId}/account-recovery` and the public `POST /api/auth/account-recovery/complete`, with schema changeset `024-account-recovery` on PostgreSQL 18. The class pages hold the details; the browser tests are in the frontend [Ticket 07 page](../../frontend/docs/ticket-07-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`AccountRecoveryIT`](src/test/java/bd/mediwish/auth/AccountRecoveryIT.java.md) | `integration`, `contract` (I1-07 also `sanity`) | T5: I1-01 unconfirmed check changes nothing and an earlier live code survives; I1-02 exact result keys, `no-store`, 64-hex verifier, code in no stored row; I1-03/04 completion revokes every session, changes only the password, works once; I1-05 every §4.6 error and success shape; I1-06 code and `commandId` replay survive a restart; I1-07 smoke under 30 s. Cross-story: X-03 rotated refresh refused, X-08 promoted Customer `400` and Moderator `403`, X-11 closing state kept, new password confirms a mobile change, shared Admin password counter, X-13 role/profile/recovery reads keep Ticket 13 shapes and access-audit rows. X-24 not run (Ticket 24 not on this branch). |
| [`AccountRecoveryRegressionIT`](src/test/java/bd/mediwish/auth/AccountRecoveryRegressionIT.java.md) | `integration`, `regression`, `security` | T6: R1-01 non-Admin roles `403` on both Admin routes; R1-02 Moderator, Admin, Super Admin and self `409 RECOVERY_REFUSED` with right or wrong password, counter unchanged; S-01 code bound to its username; S-02 expired/logged-out `401`, SQL role removal `403`, API demotion `401` then `403`; S-03 malformed and 17 KiB inputs `400` counting nothing; S-04 no secret in logs, audit rows, errors or replay; S-05 five wrong codes void the code, expired code refused. |
| [`ConcurrentAccountRecoveryIT`](src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java.md) | `integration`, `concurrency`, `recovery` | T6: C-01 to C-05, 3 rounds each: one completion wins; one `commandId` issues one code; one live code (the later). C-01, C-04 and C-05 queue both requests on the Customer's row lock in a fixed order (test-connection `FOR UPDATE`, `pg_stat_activity` wait, up to 10 s); of two completions with the right code, the first gets `204` and the second `400`. A role change queued before completion leaves completion `400`. An old-password sign-in queued before completion is revoked; queued after it, the sign-in fails. |
| [`AccountRecoveryPerformanceIT`](src/test/java/bd/mediwish/auth/AccountRecoveryPerformanceIT.java.md) | `integration`, `sanity` | T7: overview statement count equal for 1 and 20 history rows (6, at most 8); observed check 11 (VERIFIED), 10 (NOT_VERIFIED), completion 8. |
| [`AccountRecoveryMigrationIT`](src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java.md) | `integration`, `migration` | T2: fresh install and upgrade from the changeset just before `024` keeps earlier rows; every `CHECK` (23514), the command-id and one-live-code-per-target uniques (23505); deleting a User sets actor/target to null. |
| [`AccountRecoverySecurityTest`](src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java.md) | unit (production security chain) | T4: Admin routes 401 anonymous, 403 for every non-Admin role and after a role change on the same token, 200 for Admin; completion public, CSRF-free, Bearer ignored; 17 KiB bodies 400. |
| [`AccountRecoveryRulesTest`](src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java.md), [`AccountRecoveryServiceTest`](src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java.md) | unit | T2: U1-01 to U1-10 (eligibility, code format, expiry, five wrong codes, replay/conflict, password confirmation, completion changes only the password and revokes sessions). |
| [`AccountRecoveryControllerTest`](src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java.md), [`AdminAccountRecoveryControllerTest`](src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java.md) | unit | T4: strict bodies before any lookup, normalization, `no-store`, error envelopes. |

Errors added: `409 RECOVERY_REFUSED`, `400 RECOVERY_CODE_INVALID`; a reused command id with different values is `409 ID_CONFLICT`. No code, password or contact is logged or audited.

Run the ITs with a temporary database role and no API running from `target/medi-wish.jar`, for example:

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=AccountRecoveryMigrationIT,AccountRecoveryIT,AccountRecoveryRegressionIT,ConcurrentAccountRecoveryIT,AccountRecoveryPerformanceIT"
```

Verification as of 2026-12-06, at `b7164d2` plus the uncommitted Ticket 07 working tree: new tests failed first (compile, then targeted mutations); the cumulative `.\mvnw.cmd -o verify` passed 1,368 unit and 506 integration tests, with 1 opt-in skip.

On 2026-12-06 at `81641cc` plus the T5–T7 IT files, cluster 55433: `AccountRecoveryIT` 10/10, `AccountRecoveryRegressionIT` 8/8, `ConcurrentAccountRecoveryIT` 15/15, `AccountRecoveryPerformanceIT` 1/1.
