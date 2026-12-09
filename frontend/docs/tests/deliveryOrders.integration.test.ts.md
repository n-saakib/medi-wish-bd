# `tests/deliveryOrders.integration.test.ts`

Source: [source](../../tests/deliveryOrders.integration.test.ts).

## Purpose

Ticket 40 **N-40-01** ([`ticket-40-e2e.md`](../ticket-40-e2e.md)), sanity failure path: the pickup route against a running backend at `MEDI_WISH_API_URL` in plain Node with synthetic users and products. Plain `fetch` with a Bearer token (`src/lib` has no dispatch client before T3). Each case has a `120_000` ms timeout.

## Behavior

1. **Refusals, always run.** A pickup of a random Order id without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` (the positive control; before the route exists CSRF answers `403`); a fresh Customer gets `403 ACCESS_DENIED`.
2. **Gated pickup, needs the harness** (skipped without `MEDI_WISH_TEST_SCHEMA`). A Moderator confirms a flagged Order and marks it ready for D1: D2's pickup is `404`; D1's pickup at the version from its list (`pickupAllowed: false`) is `409 STALE_UPDATE` with the version unchanged; the Moderator approves; D1's pickup answers `200 OUT_FOR_DELIVERY`; a replay is `409`.

Written test-first on 2026-12-09.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/deliveryOrders.integration.test.ts`.
