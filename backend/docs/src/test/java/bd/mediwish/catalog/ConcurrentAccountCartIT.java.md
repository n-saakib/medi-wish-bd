# `ConcurrentAccountCartIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ConcurrentAccountCartIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ConcurrentAccountCartIT.java)

Ticket 24 T6 concurrency and recovery tests over real HTTP and PostgreSQL (tags `integration`, `regression`). Requests are released together by a `CyclicBarrier` against the production Hikari pool (4 connections, 1 s connection timeout) and the 3 s JDBC socket timeout; every request must complete within 30 s. No sleeps. 6 tests.

- **C-1:** six merges with one merge id all answer `200`, exactly one with `replayed: false`; one `cart_merges` row exists and quantities were added once.
- **C-2 (a):** four merges with distinct ids of the same Product at quantity 30 each: every answer is a first application, no answer shows more than 99, exactly one (the fourth applied, which shows 99) reports `capped`; the line ends at 99 with four `cart_merges` rows.
- **C-2 (b):** six rounds of a merge (+3), `PUT 10` and `DELETE` racing on one line of 5. Each round ends in a state some serial order produces (removed, 10, 3 or 13; never 8 or another value) and records one merge. The test prints the set of observed outcomes (quantities only).
- **C-2 (c):** 51 first-time PUTs of distinct Products into a cart of 49 lines: exactly one `200` (showing 50 lines), fifty `409 CART_FULL`, 50 stored rows, and no deadlock.
- **C-3 / IT-12 (plan V3):** its own application with the explicit, non-scanned `@Primary` [`ConcurrentDiscountIT.PausedPrices`](ConcurrentDiscountIT.java.md) pauses the cart read inside `CurrentPrices.forProducts(Collection, LocalDate)`, after the lines and Products were read. While paused, one raw JDBC transaction commits a new selling price and a new Discount percent. The paused `GET` answers the complete old tuple (price, Discount, line and summary totals) and the next `GET` the complete new one. The same holds for a `PUT` whose write commits before its separate read snapshot pauses. No production hook is involved.
- **Rec-1:** a merge, an absolute PUT and a DELETE whose responses are discarded are resent; the merge replays the stored outcome and none of the resends changes a row.

R-1 lives in [`AccountCartIT`](AccountCartIT.java.md); ownership, closure, logs and the database outage in [`AccountCartRegressionIT`](AccountCartRegressionIT.java.md); the restart in [`CheckoutIT`](CheckoutIT.java.md). Rec-4 is a browser test.
