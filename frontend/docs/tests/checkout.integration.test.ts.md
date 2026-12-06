# `tests/checkout.integration.test.ts`

Source: [source](../../tests/checkout.integration.test.ts).

## Purpose

Ticket 25 (T5, [`ticket-25-e2e.md`](../ticket-25-e2e.md#specs)): the real `src/lib/checkout.ts` client against a running backend at `MEDI_WISH_API_URL`, with synthetic Users, a synthetic Category and Product, and a synthetic recipient. Plain Node has no cookie jar, so it checks only what needs no cookie; guest binding and guest placement stay with browser E2E-25-01 and E2E-25-11.

## Behavior

1. **Fee read and refusals, always run.** `loadDeliveryFee` returns a 2-decimal amount (under the harness, the illustrative `17.25`). An anonymous `POST /api/user/me/orders` answers the bounded `401 AUTHENTICATION_REQUIRED` envelope (exactly `code`, `message`, `requestId` equal to `X-Request-ID`, `no-store`) without echoing the placement id or Product id; `placeAccountOrder` sent without a Bearer header rejects with that `ApiError`. `POST /api/checkout/guest-binding` with a CSRF header but no cookie pair answers the `403 ACCESS_DENIED` envelope, sets no `MW_GUEST_CHECKOUT` cookie and does not echo the token; `openGuestCheckout` rejects with that `ApiError`.
2. **Account placement, needs the test API harness.** Products exist only through staff routes, and staff only through operator SQL, so this case uses `grantRole` from [`browser/testApi.ts`](browser/testApi.ts.md) and is skipped when `MEDI_WISH_TEST_SCHEMA` is unset (for example against a hand-started backend on 8080). An Admin creates a Category and an Equipment Product through `createCatalogClient`, prices it at 42.50 and activates it. A Customer puts quantity 2 in the account cart (`putCartLine`, items `85.00`), reads the fee and places with a manual address and `expectedTotal` = items + fee. `placeAccountOrder` maps the `201` to `placed` with `guestPassword: null`, a Tracking Number matching `trackingNumberPattern`, `PLACED`/`COD` and the summary (items, saving `0.00`, the fee read, the total); the account cart is then empty. The same body again maps the `200` to `replayed` with no `guestPassword` and the same Order (same Tracking Number, summary and `placedAt` instant), even though the cart is now empty: the replay lookup answers before the cart check.

Each phase signs in afresh because Node fetch keeps no refresh cookie and the test API's access tokens live 10 s. Rows and roles are left to the harness teardown, which drops the run's schema.

## Running

From `frontend/`, with `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks), which sets `MEDI_WISH_API_URL`, the schema and the `APP_CHECKOUT_DELIVERY_FEE` of the API for `npm run test:integration`.
