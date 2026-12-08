# `tests/staffGuestPassword.integration.test.ts`

Source: [source](../../tests/staffGuestPassword.integration.test.ts).

## Purpose

Ticket 45 **N-45-01** ([`ticket-45-e2e.md`](../ticket-45-e2e.md)): `regenerateGuestPassword` and the `guestAccess` projection of `src/lib/staffOrders.ts` against a running backend at `MEDI_WISH_API_URL` in plain Node, with a synthetic Customer, Admin, Moderator and a guest Order placed by a real checkout.

## Behavior

1. **Refusal, always run.** A Customer's command rejects with the bounded `403`. This is the positive control: before the route exists the catch-all `denyAll` answers `401`.
2. **Regenerate, needs the test API harness.** A Moderator's verified command projects the password once; the same command again projects `null` with `replayed: true`; a not-verified command projects `null` and leaves the version; a stale version, a reused command id and an invalid body map to the bounded `ApiError` keys. The detail's `guestAccess` projects the credential version.

Passwords, notes, mobiles and Tracking Numbers are never printed; failures name the step. Written test-first on 2026-12-08.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/staffGuestPassword.integration.test.ts`.
