# `AccountClosureRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureRegressionIT.java)

Ticket 46 IT-46-04 (tags `integration`, `regression`; cross 24, 25, 07, 03): the saved cart reads and a guest-cart merge, sent from a new sign-in after the request, is refused; a second session's pre-request and refreshed tokens are `409` on writes and `200` on reads; Admin-recorded recovery revokes the old session and leaves a restricted new one with the same request time and ordinary cancel; neither the request nor recovery adds an Order, refund, cancellation, collection or outbox row.
