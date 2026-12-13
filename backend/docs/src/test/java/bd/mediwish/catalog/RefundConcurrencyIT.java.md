# `RefundConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundConcurrencyIT.java)

Ticket 35 IT-35-02 (tag `concurrency`, written test-first): racing submits, reviews, records and voids queued behind one Order row lock; one request or decision wins, the rest are repeats or `409 STALE_UPDATE`, never a `5xx`. Runs against the application's 4-connection pool (`maximum-pool-size: 4`); `DiscountTestApi.start(15, …)` is a 15-second socket timeout, not a pool size.

Rows a to d, e1 (before the follow-up void) and f1 assert the collected money (collections, status, history and totals) unchanged; e2 and f2 are not compared across their voids.

Implementation fix (2026-12-13): rows b and c submit as many requests as can wait on the Order lock at once: four, the application pool size (`maximum-pool-size: 4`, 1 s acquire timeout). The plan's eight could never all be observed blocked in PostgreSQL; a fifth request waits on the pool, not the lock. Row c uses two guest sessions with two submits each.
