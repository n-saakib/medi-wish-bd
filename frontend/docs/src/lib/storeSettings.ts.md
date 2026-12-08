# `src/lib/storeSettings.ts`

Source: [source](<../../../src/lib/storeSettings.ts>).

## Purpose

The Ticket 32 Admin store-settings API boundary (plan D2). Requests go through the session's `authenticatedFetch` (Bearer, Admin only on the API; no CSRF), so a Moderator or Customer gets the API's bounded `403`.

## Interface

- `GuestPasswordEmailSetting` = `{ enabled: boolean }`.
- `projectGuestPasswordEmailSetting(value)` — exactly one key, `enabled`, a boolean; anything else is undefined.
- `loadGuestPasswordEmailSetting(session)` — `GET /api/admin/settings/guest-password-email`; a `200` that does not project is `INVALID_RESPONSE`.
- `saveGuestPasswordEmailSetting(session, enabled)` — `PUT` the same path with exactly `{"enabled": boolean}` as JSON; the `200` answer must echo the requested value, else `INVALID_RESPONSE`. Refusals keep only their code and status.

## Verification

[`tests/storeSettings.test.ts`](../../tests/storeSettings.test.ts.md); [`tests/guestPasswordEmail.integration.test.ts`](../../tests/guestPasswordEmail.integration.test.ts) against the real API.
