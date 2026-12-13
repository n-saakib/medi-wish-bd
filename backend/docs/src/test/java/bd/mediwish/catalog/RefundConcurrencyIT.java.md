# `RefundConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundConcurrencyIT.java)

Ticket 35 IT-35-02 (tag `concurrency`, written test-first): racing submits, reviews, records and voids queued behind one Order row lock; one request or decision wins, the rest are repeats or `409 STALE_UPDATE`, never a `5xx`.

Rows a to d, e1 (before the follow-up void) and f1 assert the collected money (collections, status, history and totals) unchanged; e2 and f2 are not compared across their voids.
