# `ConcurrentAccountCartIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ConcurrentAccountCartIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ConcurrentAccountCartIT.java)

Ticket 24 T6 concurrency tests over real HTTP and PostgreSQL (tags `integration`, `regression`). Requests are released together by a `CyclicBarrier` against the production Hikari pool (4 connections, 1 s connection timeout) and the 3 s JDBC socket timeout; every request must complete within 30 s. No sleeps. 5 tests.

- **C-1:** six merges with one merge id all answer `200`, exactly one with `replayed: false`; one `cart_merges` row exists and quantities were added once.
- **C-2 (a):** four merges with distinct ids of the same Product at quantity 30 each: every answer is a first application, no answer shows more than 99, exactly one (the fourth applied, which shows 99) reports `capped`; the line ends at 99 with four `cart_merges` rows.
- **C-2 (b):** six rounds of a merge (+3), `PUT 10` and `DELETE` racing on one line of 5. Each round ends in a state some serial order produces (removed, 10, 3 or 13; never 8 or another value) and records one merge. The test prints the set of observed outcomes (quantities only).
- **C-2 (c):** 51 first-time PUTs of distinct Products into a cart of 49 lines: exactly one `200` (showing 50 lines), fifty `409 CART_FULL`, 50 stored rows, and no deadlock.
- **C-3 / IT-12 (plan V3) and Ticket 23 C-1:** its own application with the explicit, non-scanned `@Primary` [`ConcurrentDiscountIT.PausedPrices`](ConcurrentDiscountIT.java.md) pauses a read inside `CurrentPrices.forProducts(Collection, LocalDate)`, after the lines and Products were read. While paused, one raw JDBC transaction commits a new selling price and a new Discount percent. Three rows, each asserting the complete old tuple (price, Discount, line and summary totals) for the paused answer and the complete new one for the next: an account cart `GET`, a `PUT` whose write commits before its separate read snapshot pauses, and a guest quote (the paused quote also equals the one before it; READ_COMMITTED would mix an old price with the new Discount). The account read and the guest quote each set their own isolation. No production hook is involved.

R-1 and the resent put, delete and merge (Rec-1) are in [`AccountCartIT`](AccountCartIT.java.md); ownership, closure, logs and the database outage in [`AccountCartRegressionIT`](AccountCartRegressionIT.java.md); the restart in [`CheckoutIT`](CheckoutIT.java.md). Rec-4 is a browser test.
