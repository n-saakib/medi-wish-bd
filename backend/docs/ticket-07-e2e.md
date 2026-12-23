# Ticket 07 backend acceptance tests

Tests for support-assisted Customer account recovery: the Admin identity-check routes `GET`/`POST /api/admin/users/{userId}/account-recovery` and the public `POST /api/auth/account-recovery/complete`, with schema changeset `024-account-recovery` on PostgreSQL 18. The class pages hold the details; the browser tests are in the frontend [Ticket 07 page](../../frontend/docs/ticket-07-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`AccountRecoveryIT`](src/test/java/bd/mediwish/auth/AccountRecoveryIT.java.md) | `integration`, `contract`, `security`, `regression` (completion and statement counts also `sanity`) | T5 to T7: I1-01 to I1-05 and X cases; R1-02 refused targets; S-01, S-03 to S-05 refused inputs, secrets and code limits; overview statement count equal for 1 and 20 history rows. |
| [`ConcurrentAccountRecoveryIT`](src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java.md) | `integration`, `concurrency`, `recovery` | T6: C-01 to C-05 (C-02 and C-03 in 3 rounds, C-05 in both orders): one completion wins; one `commandId` issues one code; one live code (the later). C-01, C-04 and C-05 queue both requests on the Customer's row lock in a fixed order (test-connection `FOR UPDATE`, `pg_stat_activity` wait, up to 10 s); of two completions with the right code, the first gets `204` and the second `400`. A role change queued before completion leaves completion `400`. An old-password sign-in queued before completion is revoked; queued after it, the sign-in fails. |
| [`AccountRecoveryMigrationIT`](src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java.md) | `integration`, `migration` | T2: fresh install and upgrade from the changeset just before `024` keeps earlier rows; every `CHECK` (23514), the command-id and one-live-code-per-target uniques (23505); deleting a User sets actor/target to null. |
| [`AccountRecoverySecurityTest`](src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java.md) | unit (production security chain) | T4: the Admin recovery rule matches exactly GET and POST on the one route; Admin routes 401 anonymous, 403 for every non-Admin role and after a role change on the same token, 200 for Admin; completion public, CSRF-free, Bearer ignored; 17 KiB bodies 400. |
| [`AccountRecoveryRulesTest`](src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java.md), [`AccountRecoveryServiceTest`](src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java.md) | unit | T2: U1-01 to U1-10 (eligibility, code format, expiry, five wrong codes, replay/conflict, password confirmation, completion changes only the password and revokes sessions). |
| [`AccountRecoveryControllerTest`](src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java.md), [`AdminAccountRecoveryControllerTest`](src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java.md) | unit | T4: strict bodies before any lookup, normalization, `no-store`, error envelopes. |

Errors added: `409 RECOVERY_REFUSED`, `400 RECOVERY_CODE_INVALID`; a reused command id with different values is `409 ID_CONFLICT`. No code, password or contact is logged or audited.

Run the ITs with a temporary database role and no API running from `target/medi-wish.jar`, for example:

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=AccountRecoveryMigrationIT,AccountRecoveryIT,ConcurrentAccountRecoveryIT"
```

The regression and performance classes were later merged into `AccountRecoveryIT`; the results below use the class names of their date.

Verification as of 2026-12-06, at `b7164d2` plus the uncommitted Ticket 07 working tree: new tests failed first (compile, then targeted mutations); the cumulative `.\mvnw.cmd -o verify` passed 1,368 unit and 506 integration tests, with 1 opt-in skip.

On 2026-12-06 at `81641cc` plus the T5–T7 IT files, cluster 55433: `AccountRecoveryIT` 10/10, `AccountRecoveryRegressionIT` 8/8, `ConcurrentAccountRecoveryIT` 15/15, `AccountRecoveryPerformanceIT` 1/1.

On 2026-12-06 after merging `dev` (Ticket 24), at `8c04f33` plus X-24 and the `AccountCartMigrationIT` merge fix, cluster 55433: focused unit tests (`AccountRecovery*Test`, `AdminAccountRecoveryControllerTest`, `AccountCartSecurityTest`, `SecurityConfigurationTest`, `ApiError*Test`, `*Message*Test`) 109/109; `AccountRecoveryIT` 11/11, `AccountRecoveryMigrationIT` 3/3, `AccountRecoveryRegressionIT` 9/9, `AccountCartIT` 12/12, `AccountCartMigrationIT` 4/4. A first full `-o verify` passed 1,414 unit tests and failed only `AccountCartMigrationIT` M-1 (it expected `023-account-cart` to be the last changeset; `024-account-recovery` now follows); a second full run was stopped by request after its 1,414 unit tests passed.
