# `src/lib/accountRecovery.ts`

Source: [source](<../../../src/lib/accountRecovery.ts>).

## Purpose

The Ticket 07 client for support-assisted Customer account recovery: the Admin's overview and check commands through `authenticatedFetch`, and the public completion through `apiRequest`. Responses are projected strictly (UUID and instant checks reuse `isUserId` and `isInstant` from [`adminUsers`](adminUsers.ts.md)); nothing is stored.

## Exports

- `recoveryMethods` (`VIDEO_CALL`, `IN_PERSON`), `recoveryOutcomes` (`VERIFIED`, `NOT_VERIFIED`) and the matching types, plus `RecoveryOverview`, `RecoveryHistoryEntry`, `RecoveryCheck`, `RecoveryCheckInput` and `AccountRecoveryCompletion`.
- `normalizeRecoveryCode(input)`: upper-cases, drops spaces and `-`, reads `O` as `0` and `I`/`L` as `1`, and returns the 12-symbol code (Crockford alphabet) or `null`.
- `projectRecoveryOverview(body)`: requires `eligibility` `ELIGIBLE`, `SELF` or `NOT_CUSTOMER`, a `pendingCodeExpiresAt` instant or `null`, and at most 20 history rows. Each row needs a UUID `checkId`, a `recordedAt` instant, an `actorUsername` of at most 50 characters or `null`, a known method and outcome and a `completedAt` instant or `null`. Unknown keys are dropped.
- `projectRecoveryCheck(body)`: a `recoveryCode` is kept only in the displayed `XXXX-XXXX-XXXX` shape, with a `codeExpiresAt` instant, on a `VERIFIED` check that is not `replayed`; otherwise both must be `null`. A `VERIFIED` check that is not `replayed` without a valid code is rejected (`INVALID_RESPONSE`), so it never shows as "No code was issued".
- `loadRecoveryOverview(session, userId)` and `recordRecoveryCheck(session, userId, input)`: `GET`/`POST /api/admin/users/{id}/account-recovery`. A non-UUID id throws `ApiError('NOT_FOUND', 400)` before any request; only `200` with a valid body succeeds, other statuses become bounded `ApiError`s and a bad body `INVALID_RESPONSE`.
- `completeAccountRecovery(input, options)`: `POST /api/auth/account-recovery/complete` with `{ username, recoveryCode, newPassword }`; only `204` succeeds and its body is never read.

## Boundaries

The code is returned to the caller once and never written to storage, the URL or logs. The Admin's password travels only in the POST body.

## Verification

[`tests/accountRecovery.test.ts`](../../tests/accountRecovery.test.ts.md).
