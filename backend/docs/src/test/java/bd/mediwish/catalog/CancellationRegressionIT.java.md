# `CancellationRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRegressionIT.java)

Ticket 38 IT-38-04 a–f (tags `integration`, `regression`). Asserts the default cutoff before each test and restores it afterwards.

- **a** Cycling the cutoff twice writes no Order, status, outbox, assignment or review row.
- **b, e** Each COD cancellation (customer, guest, staff of Placed, Confirmed, Ready) writes one Order update, one status row and one `ORDER_CANCELLED` row; money and lines fingerprints and the catalog stay identical; no refund/payment/collection work.
- **c** A widened cutoff never reopens Cancelled, Delivered or Returned Orders.
- **d** The widest cutoff never allows a customer or staff cancel of an Out or Failed Order.
- **f** (K19) A placement replay after cancellation answers `200` with the stored `CANCELLED` status and payment method, writing nothing.

Row g is `DispatchGateIT.onlyAnApprovalOfTheCurrentRevisionOpensTheGate`.
