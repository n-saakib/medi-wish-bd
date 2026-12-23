# `tests/guestOrders.integration.test.ts`

Source: [`../../tests/guestOrders.integration.test.ts`](../../tests/guestOrders.integration.test.ts)

## Purpose

Checks the frontend's guest Order clients against the running backend with synthetic Users, Products and recipients: `src/lib/guestTracking.ts`, the password email in `src/lib/checkout.ts` and `src/lib/storeSettings.ts`, `src/lib/staffGuestOrders.ts` and the guest password regeneration of `src/lib/staffOrders.ts`. Each Order is placed by the real checkout client; the refusals without a proof or a role are in [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Cases covered

- `ticket 30` (A15): a wrong password is a mismatch without an access cookie and the right pair opens; the tracked Order carries no id; cancelling it answers Cancelled (ticket 38); ending access clears the cookie and the next read is `noAccess`.
- `N-32-01`: with the Admin option on, the public options say so, a guest Order with an email offers the send, and the send answers `SENT`; the option is restored.
- `N-44-01`: a Moderator finds the guest Order by mobile, and by mobile and Tracking Number, with exactly the seven row keys; an invalid Tracking Number is `400 INVALID_REQUEST`.
- `N-45-01`: a regenerated password is projected once and raises the credential version; a replay and a not-verified check project none; a stale version is `409 STALE_UPDATE` and leaves the version.

All four cases need the test API harness and are skipped without `MEDI_WISH_TEST_SCHEMA`. Passwords, Tracking Numbers and mobiles are never printed. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md).

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) for `npm run test:integration`. All four cases passed there on 2026-12-24.
