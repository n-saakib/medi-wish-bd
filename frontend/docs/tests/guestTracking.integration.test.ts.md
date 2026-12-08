# `tests/guestTracking.integration.test.ts`

Source: [source](../../tests/guestTracking.integration.test.ts).

## Purpose

Ticket 30 (plan 8.3, [`ticket-30-e2e.md`](../ticket-30-e2e.md)): the real tracking client `src/lib/guestTracking.ts` against a running backend at `MEDI_WISH_API_URL` in plain Node, with a synthetic Admin, Category, Product and recipient.

## Behavior

Needs the test API harness (skipped when `MEDI_WISH_TEST_SCHEMA` is unset, because it uses `grantRole`). An Admin creates and activates an Equipment Product at 31.00; a hand-rolled cookie jar (Node keeps none) carries `XSRF-TOKEN`, `MW_GUEST_CHECKOUT` and `MW_GUEST_ORDER` and drops a cookie cleared with `Max-Age=0`. The guest opens checkout and places the Order through the real checkout client; `lookupGuestOrder` with a wrong password answers `'mismatch'` and sets no access cookie, with the right pair `'opened'`; `loadTrackedOrder` finds the Order (`PLACED`, `COD`, the total) without an `id`; after `endTrackedOrder` the cookie is gone and `loadTrackedOrder` answers `noAccess`. No password or Tracking Number is printed.

The tracking client is imported statically, so `npm run typecheck` fails if its signatures drift; each call takes `ApiClientOptions` last, as `openGuestCheckout` and `placeGuestOrder` do. Written test-first on 2026-12-08 with a dynamic import while the module did not exist; the static import replaced it once `src/lib/guestTracking.ts` landed.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) for `npm run test:integration`.
