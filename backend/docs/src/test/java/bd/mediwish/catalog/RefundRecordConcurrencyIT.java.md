# `RefundRecordConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordConcurrencyIT.java)

Ticket 36 IT-36-02 (written test-first): a repeated record is `409` with no second Refund; four concurrent records at one version give one `200`, one Refund and one notice; the second cycle after a Refund counts each Refund once; record against submit, review and void serialize on the Order row lock. Races are ordered with an Order-row blocker on a direct connection and `ConcurrentDiscountIT.awaitBlocked`; nothing sleeps. The backstops (`uk_refunds_request`, the completion row count, the D6 sum) must never answer `500`. Invariants: at most one open request, Refunds summing to at most the collection, collected money unchanged. 4-connection application pool.
