# `ConcurrentDiscountIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java)

## Purpose

Races with independent Admin sessions. Both requests of each race must be observed on PostgreSQL's lock queue (recursive `pg_blocking_pids`) before the blocker is released; there is no sleep or retry. Four tests:

- **Creates with one id:** identical bodies give `201`/`200`, one Discount and one CREATED audit; different bodies give `201`/`ID_CONFLICT` with the winner's values stored.
- **Edits at one version:** different edits give one success and one `STALE_UPDATE`; the stored row, audit actor, time and request id and the fresh price are the winner's. Identical edits give two `200`s and one UPDATED audit.
- **Ends:** identical End-now calls give two `200`s and one ENDED audit; End against an edit gives one success and one stale loser.
- **Price reads:** a read beside a blocked writer returns the complete old price and a later read the complete new one. A read paused after loading the Product, while one transaction changes the price, the Category and both Category Discounts, still returns one complete snapshot (old 90.00, then new 140.00, never a mix).

The winner of each race is derived from which call succeeded, never from the response content. The application starts with a 15-second JDBC socket timeout.

`ConcurrentAccountCartIT` reuses the nested `PausedPriceConfiguration` and `PausedPrices`, whose `forProducts(Collection, LocalDate)` pause also covers the cart quote; see [`ConcurrentAccountCartIT.java.md`](ConcurrentAccountCartIT.java.md). `awaitBlocked(TestDatabase, blockerPid, expected)` is also used by `ManualReviewConcurrencyIT` and `ManualReviewRecoveryIT`.
