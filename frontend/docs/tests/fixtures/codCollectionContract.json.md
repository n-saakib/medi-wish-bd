# `tests/fixtures/codCollectionContract.json`

Source: [`tests/fixtures/codCollectionContract.json`](../../../tests/fixtures/codCollectionContract.json)

The plan section 4 examples of Ticket 42 as one JSON file (W1): a Delivered staff detail (`staffDetailDelivered`, Order total `316.00`), the C4 payments `paymentNotCollected` and `paymentCollectedAfterVoid` (the voided `3160.00` mistake followed by the active `320.00` record, `excess` `4.00`), and the C2 record and C3 void bodies. Read by the `Contract examples` test of [`staffOrders.test.ts`](../staffOrders.test.ts.md). All values are synthetic.

After the merge with Ticket 38, the staff detail History entries carry `byCustomer: false`.

Ticket 39 (written test-first on 2026-12-13): the example Order detail is widened with the revision fields (see `fakeApi.ts`).

## Ticket 35

The staff `payment` objects carry the six A7 refund keys (no requests, `refundable` the collected amount).

## Ticket 43

The staff detail carries `"cancellationRequest": null` (before `guestAccess`).
