# `tests/checkout.integration.test.ts`

Source: [`../../tests/checkout.integration.test.ts`](../../tests/checkout.integration.test.ts)

## Purpose

Checks the frontend's account cart, checkout and Order history clients against the running backend with synthetic Users, Products and recipient. Guest placement is in [`guestOrders.integration.test.ts`](guestOrders.integration.test.ts.md), and the refusals without a session or a guest binding in [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Cases covered

- `ticket 24`: a Customer's empty account cart is loaded, an unlisted Product is `404 NOT_FOUND` without echoing it, a merge and its replay report the line as not merged, and deleting a line and marking prices seen leave the cart empty.
- `ticket 25` (harness): quantity 2 at 42.50 and the Delivery Fee (the illustrative `17.25`) are placed as a new Order (`201`, no guest password, Tracking Number format, summary figures), the cart is then empty, and the same body again is a replay (`200`) of the same Order.
- `ticket 33` (harness): a placed Order is the one item of the first history page, its detail has the COD, summary and delivery figures, both reads are `no-store` with a request id, and an unknown id is `notFound` behind the bounded 404.

Harness cases are skipped without `MEDI_WISH_TEST_SCHEMA`. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md).

## Running

From `frontend/`, with `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks), which sets `MEDI_WISH_API_URL`, the schema and the `APP_CHECKOUT_DELIVERY_FEE` of the API for `npm run test:integration`. All three cases passed there on 2026-12-24.
