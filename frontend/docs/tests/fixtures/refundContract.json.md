# `tests/fixtures/refundContract.json`

Source: [`tests/fixtures/refundContract.json`](../../../tests/fixtures/refundContract.json)

The plan section 4 examples of Ticket 35 as one JSON file (W1): the A2 submit body, the A3 approve and reject bodies, the A5 queue query, the A6 customer payments (`unpaid`, `paidCanRequest`, `requested`, `approved`, `rejected`, `rejectedCanRetry`, `excessAfterRejection`, and the two `paid: null` shapes `voidedRequested` and `voidedRejected`) and the A7 staff payments (`pendingExcess`, `pendingCustomerWithExcess` with its excess floor, and `approvedThenWithdrawn` with `ownOrder` true). Its payments are read by the `Contract examples` tests of [`staffOrders.test.ts`](../staffOrders.test.ts.md) and [`orders.test.ts`](../orders.test.ts.md); the backend pins the same shapes with exact key-set assertions.

## Ticket 36

The customer payments carry `refunded` and `refundedOn`, the staff entries carry `refund: null`, and `approvedThenWithdrawn` has the A5 floor `0.01` for its approved entry.
