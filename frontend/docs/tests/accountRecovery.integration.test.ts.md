# `tests/accountRecovery.integration.test.ts`

Source: [source](../../tests/accountRecovery.integration.test.ts).

## Purpose

Ticket 07: the real `src/lib/accountRecovery.ts` and `src/lib/adminUsers.ts` clients against a running backend at `MEDI_WISH_API_URL`, with synthetic Users only. The unusable completion code is a row of [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Cases covered

- `ticket 07` (harness): an Admin finds the Customer with `listUsers`; the overview is `ELIGIBLE` and empty; a wrong Admin password is `400 CURRENT_PASSWORD_INVALID`; a `NOT_VERIFIED` check carries no code; a `VERIFIED` check carries an `XXXX-XXXX-XXXX` code expiring 30 minutes after `recordedAt`; repeating its `commandId` replays with no code; the overview shows the pending expiry and both checks, newest first, with the Admin as actor. Completion with an upper-case username and a lower-case, space-separated code succeeds; the same code again is `400 RECOVERY_CODE_INVALID`; the new password signs in; the overview then has no pending code and the check's `completedAt` set. No assertion prints the code.

The case is skipped without `MEDI_WISH_TEST_SCHEMA` (Admins exist only through operator SQL) and has Vitest's default limit. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md).

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). The case passed there on 2026-12-24.
