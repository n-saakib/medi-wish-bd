# `tests/orderNotifications.integration.test.ts`

Source: [source](../../tests/orderNotifications.integration.test.ts).

## Purpose

Ticket 26 sanity case **N-26-01** ([`ticket-26-e2e.md`](../ticket-26-e2e.md#cases)). It checks the real Ticket 25 checkout clients and [`browser/notificationStatus.ts`](browser/notificationStatus.ts.md) against a running backend at `MEDI_WISH_API_URL`, using synthetic Users, a synthetic Category and Product, and a synthetic recipient. It has two tests, both titled `N-26-01`, so `-t N-26-01` selects both.

## Behavior

1. **Account journey, `it.skipIf(!schema)`.** Products and staff need operator SQL (`grantRole`), so this test runs only when `MEDI_WISH_TEST_SCHEMA` is set at load; without the harness Vitest reports it as skipped instead of passing it silently. It has an explicit 60 s timeout, because two 15 s polls plus setup exceed Vitest's default. A Customer with an email registers. An Admin creates an Equipment Product at 36.00 through `createCatalogClient`, and the Customer places it through `putCartLine` and `placeAccountOrder`. A Moderator then waits, signing in again as tokens age, until the `SMS` and then the `EMAIL` delivery are `SENT` (each within 15 s, `attempts` 1, no `outcome`, no `nextAttemptAt`). One more read answers `200` with `no-store` and an `X-Request-ID`, and does not echo the Tracking Number. It has the exact §3.1 key sets and one `ORDER_PLACED` event, `PROCESSED`, with deliveries in the order SMS then email. Finally the owning Customer signs in again (the polls may outlast a 10 s token) and is refused the status of its own Order, as in the denied check below.
2. **Denied path, a separate test that always runs.** A fresh Customer registers and reads a well-formed unknown Tracking Number, which the role check refuses before any lookup, so it needs no harness. The shared denied check (`expectCustomerDenied`) requires `403 ACCESS_DENIED` with exactly `code`, `message` and `requestId` (equal to `X-Request-ID`), `no-store`, and no echo of the Tracking Number in any letter case.

The other denied paths (`401`, `400`, `404`, `415`) are owned by backend IT-26-06. Rows and roles are left to the harness teardown, which drops the run's schema.

## Running

From `frontend/`, with `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks). It gives the API the capture provider, so the deliveries can reach `SENT`; selected alone: `npx vitest run --project integration tests/orderNotifications.integration.test.ts -t N-26-01`.
