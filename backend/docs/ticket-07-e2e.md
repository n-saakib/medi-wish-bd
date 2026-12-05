# Ticket 07 backend acceptance tests

Tests for support-assisted Customer account recovery: the Admin identity-check routes `GET`/`POST /api/admin/users/{userId}/account-recovery` and the public `POST /api/auth/account-recovery/complete`, with schema changeset `024-account-recovery` on PostgreSQL 18. The class pages hold the details; the browser tests are in the frontend [Ticket 07 page](../../frontend/docs/ticket-07-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`AccountRecoveryMigrationIT`](src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java.md) | `integration`, `migration` | T2: fresh install and upgrade from the changeset just before `024` keeps earlier rows; every `CHECK` (23514), the command-id and one-live-code-per-target uniques (23505); deleting a User sets actor/target to null. |
| [`AccountRecoverySecurityTest`](src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java.md) | unit (production security chain) | T4: Admin routes 401 anonymous, 403 for every non-Admin role and after a role change on the same token, 200 for Admin; completion public, CSRF-free, Bearer ignored; 17 KiB bodies 400. |
| [`AccountRecoveryRulesTest`](src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java.md), [`AccountRecoveryServiceTest`](src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java.md) | unit | T2: U1-01 to U1-10 (eligibility, code format, expiry, five wrong codes, replay/conflict, password confirmation, completion changes only the password and revokes sessions). |
| [`AccountRecoveryControllerTest`](src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java.md), [`AdminAccountRecoveryControllerTest`](src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java.md) | unit | T4: strict bodies before any lookup, normalization, `no-store`, error envelopes. |

Errors added: `409 RECOVERY_REFUSED`, `400 RECOVERY_CODE_INVALID`; a reused command id with different values is `409 ID_CONFLICT`. No code, password or contact is logged or audited.

Run the migration IT with a temporary database role and no API running from `target/medi-wish.jar`, for example:

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=AccountRecoveryMigrationIT"
```

Verification as of 2026-12-06, at `b7164d2` plus the uncommitted Ticket 07 working tree: new tests failed first (compile, then targeted mutations); the cumulative `.\mvnw.cmd -o verify` passed 1,368 unit and 506 integration tests, with 1 opt-in skip.
