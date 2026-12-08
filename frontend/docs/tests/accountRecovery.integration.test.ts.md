# `tests/accountRecovery.integration.test.ts`

Source: [source](../../tests/accountRecovery.integration.test.ts).

## Purpose

Ticket 07 (implementation plan T5 step 4): the real `src/lib/accountRecovery.ts` client against a running backend at `MEDI_WISH_API_URL`, with synthetic Users only.

## Behavior

1. **Refusals, always run.** Anonymous `GET` and `POST` on `/api/admin/users/{id}/account-recovery` answer the bounded, correlated `401 AUTHENTICATION_REQUIRED` envelope with `no-store`. A signed-in Customer gets `ACCESS_DENIED`/403 from `loadRecoveryOverview` and `recordRecoveryCheck`; a malformed route id is refused by the client before any request; `completeAccountRecovery` for a Customer without a code rejects with `RECOVERY_CODE_INVALID`/400.
2. **Admin journey, needs the test API harness.** Admins exist only through operator SQL, so this case uses `grantRole` from [`browser/testApi.ts`](browser/testApi.ts.md) and is skipped (reported as skipped by vitest) when `MEDI_WISH_TEST_SCHEMA` is unset, for example against a hand-started backend on 8080. Through the harness command it runs: User ids come from `listUsers`; the overview is `ELIGIBLE` and empty for a Customer and `SELF` for the Admin; a self check is `RECOVERY_REFUSED`/409; a wrong Admin password is `CURRENT_PASSWORD_INVALID`/400; a `NOT_VERIFIED` check carries no code; a `VERIFIED` check carries an `XXXX-XXXX-XXXX` code expiring 30 minutes after `recordedAt`; repeating its `commandId` replays with no code; the overview shows the pending expiry and both checks newest first with the Admin as actor. Completion with an upper-case username and a lower-case, space-separated code succeeds; the same code again is `RECOVERY_CODE_INVALID`; the old password no longer signs in and the new one does; the overview then has no pending code and the check's `completedAt` set.

The journey has a 30 s timeout: it hashes passwords for two registrations and five sign-ins, and the full `npm run test:integration` run shares one API with every other client test, where it outgrew the 5 s default. Each phase signs in afresh because Node fetch keeps no refresh cookie and the test API's access tokens live 10 s. Session and schema cleanup is left to the harness teardown, as in the other client integration tests.

## Running

From `frontend/`, with `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks), which sets `MEDI_WISH_API_URL` and the schema for `npm run test:integration`.
