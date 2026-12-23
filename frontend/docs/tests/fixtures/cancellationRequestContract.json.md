# `tests/fixtures/cancellationRequestContract.json`

Source: [`tests/fixtures/cancellationRequestContract.json`](../../../tests/fixtures/cancellationRequestContract.json)

The implementation plan examples of Ticket 43 as one JSON file (C1): the staff detail open (Out, one coordination note), Delivered and Returned (`cancellationRequest` between `assignments` and `guestAccess`, `outcome` null, `"DELIVERED"`, `"RETURNED"`), the queue item with `cancellationRequested` true and false, the delivery item with the flag true and false, the Delivered and Failed answers (flag false), the customer detail with `cancellation` `"REQUESTED"` (no new key) and the three command bodies (`request`, `note`, `returned`). Read by [`cancellationRequestSupport.ts`](../browser/cancellationRequestSupport.ts.md) (`cancellationFixture()`) and checked by [`cancellationRequestSupport.test.ts`](../cancellationRequestSupport.test.ts.md). The `Contract examples` tests of [`staffOrders.test.ts`](../staffOrders.test.ts.md), [`orders.test.ts`](../orders.test.ts.md) and [`deliveryOrders.test.ts`](../deliveryOrders.test.ts.md) read its bodies through the production projections (U-F7). All values are synthetic. Written 2026-12-14.

Merge with Ticket 36 (2026-12-14): the customer detail's `payment` carries Ticket 36's `refunded` (`"0.00"`), so the production projection accepts it.
