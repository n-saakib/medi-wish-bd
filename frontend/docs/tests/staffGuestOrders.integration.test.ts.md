# `tests/staffGuestOrders.integration.test.ts`

Source: [source](../../tests/staffGuestOrders.integration.test.ts).

## Purpose

Ticket 44 **N-44-01** ([`ticket-44-e2e.md`](../ticket-44-e2e.md)): `searchGuestOrders` from `src/lib/staffGuestOrders.ts` against a running backend at `MEDI_WISH_API_URL` in plain Node, with a synthetic Customer, Admin, Moderator, Category and Product. The client is called as `searchGuestOrders(session, { mobile?, trackingNumber? }, page)` with normalized filters and resolves to the page; a server refusal rejects with an `ApiError` carrying the status and bounded code.

## Behavior

1. **Refusal, always run.** A fresh Customer's search rejects with `403 ACCESS_DENIED`. This is the positive control: before the route exists the catch-all `denyAll` answers `401`.
2. **Find and refuse, needs the test API harness** (skipped when `MEDI_WISH_TEST_SCHEMA` is unset, because it uses `grantRole`). A guest Order is placed through the real checkout client under a fresh mobile; a Moderator's search by mobile projects exactly that Order (`PLACED`, the mobile, the recipient, exactly the seven listed keys), by mobile and Tracking Number finds it, and an unused mobile yields an empty page. An invalid Tracking Number and a negative page each reject with `400 INVALID_REQUEST`. A fresh sign-in precedes each phase (10 s access tokens).

Written test-first on 2026-12-08: the file fails to import `staffGuestOrders` until T3, and the cases fail until T4 wires the route.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/staffGuestOrders.integration.test.ts`.

- 2026-12-08 review fix: each catalog phase signs the admin in afresh (the access token lives 10 s).
