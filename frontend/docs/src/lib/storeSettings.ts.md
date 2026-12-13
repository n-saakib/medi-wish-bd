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

## Ticket 38

Adds the Admin cancellation cutoff boundary (plan section 4.2): `cancellationCutoffs` (`CONFIRMED`, `READY_FOR_DELIVERY`, `OUT_FOR_DELIVERY`), `CancellationCutoff`, `defaultCancellationCutoff` (`READY_FOR_DELIVERY`), `CancellationCutoffSetting` = `{ cutoff, changes[] }` with each change `{ at, oldCutoff, newCutoff, actor | null }` (a null actor is a deleted Admin). `projectCancellationCutoffSetting(value)` keeps exactly those keys, at most 20 changes (newest first), known values, a change from one value to another, an instant and an actor of at most 50 characters; anything else is undefined. `loadCancellationCutoff(session)` is `GET /api/admin/settings/cancellation-cutoff`; `saveCancellationCutoff(session, cutoff)` is `PUT` the same path with exactly `{"cutoff": value}` and the answer, which carries the new change history, must echo the value, else `INVALID_RESPONSE`. Verified in [`tests/storeSettings.test.ts`](../../tests/storeSettings.test.ts.md).
