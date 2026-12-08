# `tests/browser/onlineCheckoutRegression.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutRegression.spec.ts`](../../../tests/browser/onlineCheckoutRegression.spec.ts)

Ticket 27 R1 (`@t27-T6`, `@regression`). **E2E-27-05** (`@cross-25-27`): choosing Pay online then Cash on Delivery places a COD Order with no **Pay**; a lost COD placement resubmitted as Pay online conflicts (`409 PLACEMENT_CONFLICT`) and the Order stays COD; an initiation for that COD Order is `409 PAYMENT_CHANGED`. **E2E-27-06**: a guest places `ONLINE` with a quantity-2 line; after `reduceOrder` lowers the stored total, **Pay** answers `409 PAYMENT_CHANGED`, shows the message and **Track order** and stays on the site, with no attempt opened. "No gateway call" is counted on the test's own recipient (`callsForRecipient`), never globally.

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; run and passed on Chrome and Edge in the focused run at `8a936ee` (2026-12-08) and again after the Ticket 44 merge at `05c1e2e` (2026-12-09); counts in the [verification record](../../ticket-27-e2e.md#verification-record).
