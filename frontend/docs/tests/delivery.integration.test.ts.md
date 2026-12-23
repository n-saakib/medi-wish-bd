# `tests/delivery.integration.test.ts`

Source: [`../../tests/delivery.integration.test.ts`](../../tests/delivery.integration.test.ts)

## Purpose and behavior

The delivery client (`src/lib/deliveryOrders.ts`) and the dispatch and collection commands of the staff Order client against the packaged jar. Both cases need the [test API](browser/testApi.ts.md) harness (skipped without `MEDI_WISH_TEST_SCHEMA`) and have a 120-second limit. A Customer and a Moderator are shared; each case has its own Product, account Order and DeliveryPeople (username `aa.dp`, so the picker lists them).

- `N-40-01`: an Order that needs validation is confirmed, made ready and moved to a second DeliveryPerson, who lists it with pickup not allowed; a pickup is `409 STALE_UPDATE` and changes nothing; after the Moderator's approval the pickup makes it Out for delivery.
- `N-41-01` and `N-42-01`: a plain Order, which needs no approval, goes Out for delivery; the DeliveryPerson records Delivered and a Moderator records the cash at the Delivered minute: COD, collected at the total with no excess, one entry. No amount is printed on a failure.

The refusals of anonymous users, Customers and other DeliveryPeople are backend tests.

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). Both cases passed there on 2026-12-24.
