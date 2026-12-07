# `tests/orders.integration.test.ts`

Source: [source](../../tests/orders.integration.test.ts).

## Purpose

Ticket 33 (T5, [`ticket-33-e2e.md`](../ticket-33-e2e.md), plan 8.4): the history routes against a running backend at `MEDI_WISH_API_URL` in plain Node, with synthetic Users, a synthetic Category and Product and a synthetic recipient. It reads raw answers through the real session client's `authenticatedFetch` for headers and envelopes, and the same answers through `loadOrderPage` and `loadOrderDetail`, so the app's strict projections meet a real body.

## Behavior

1. **Anonymous list, always run.** `GET /api/user/me/orders` without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` envelope (exactly `code`, `message`, `requestId` equal to `X-Request-ID`, `no-store`).
2. **Placed Order listed and read, needs the test API harness** (skipped when `MEDI_WISH_TEST_SCHEMA` is unset, because it uses `grantRole`). An Admin creates and activates an Equipment Product at 42.50; a Customer puts one in the account cart and places it with `placeAccountOrder`. A fresh sign-in then reads (the test API's access tokens live 10 s): the list answers `200` with `no-store`, a request id, `page: 0`, `size: 20`, `totalItems: 1` and the placed Tracking Number, `PLACED` and total; the detail by the listed id answers `200` with that Tracking Number, `COD` and the summary; `loadOrderPage(reader, 0)` projects the one item and `loadOrderDetail` projects the Order with its delivery snapshot; a random UUID answers the bounded `404 NOT_FOUND`.

Written test-first on 2026-12-07: the anonymous case passes before T4 (deny by default); the placement case fails at its first list read until the routes exist.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks), which sets `MEDI_WISH_API_URL`, the schema and the API's `APP_CHECKOUT_DELIVERY_FEE` for `npm run test:integration`.
