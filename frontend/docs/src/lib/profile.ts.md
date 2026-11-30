# `src/lib/profile.ts`

Source: [`src/lib/profile.ts`](../../../src/lib/profile.ts)

## Purpose and contract

The profile API boundary uses the existing session client's `authenticatedFetch` for the caller-owned profile routes `GET` and `PUT /api/user/me/profile`. Save sends `fullName`, `email`, `mobile`, `dateOfBirth` and the loaded `version`, plus `currentPassword` when supplied; the API requires it when `email` or `mobile` differs from the saved value. The password is never trimmed. Both routes expect `200`.

`projectProfile(body)` copies only the seven public profile fields — `username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState` and `version` — after checking their types and bounds, account state (`ACTIVE` or `CLOSURE_REQUESTED`), nonnegative integer version and an actual ISO calendar date. A malformed successful response becomes `INVALID_RESPONSE`. Failed responses use the bounded API error code and status; server message text never enters component state.

## Exports and verification

Exports: `Profile`, `ProfileEdit`, `projectProfile`, `loadProfile`, `saveProfile`. [`tests/profile.test.ts`](../../tests/profile.test.ts.md) covers paths, request bodies, statuses, rejection of invalid responses and bounded errors. The Ticket 11 browser specs exercise the real API.
