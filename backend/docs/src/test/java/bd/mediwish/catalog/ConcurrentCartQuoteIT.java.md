# `ConcurrentCartQuoteIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ConcurrentCartQuoteIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ConcurrentCartQuoteIT.java)

## Purpose

Ticket 23 T6 C-1: one `POST /api/cart/quote` reads one consistent snapshot. Tags: `integration`, `regression` (there is no `concurrency` tag). The application starts with `DiscountTestApi.start(15, ConcurrentDiscountIT.PausedPriceConfiguration.class)`; the reused `@Primary` [`PausedPrices`](ConcurrentDiscountIT.java.md) pauses inside `CurrentPrices.forProducts(Collection, LocalDate)`, the overload the cart service calls, after the Product read.

While the quote is paused, one raw JDBC transaction commits a selling price of 200.00 and a Product Discount of 40 % together; then the quote resumes. It must return the complete old tuple (100.00, 10 %, 90.00 per unit, 270.00 / 30.00 for three) and equal the quote taken before; the next quote returns the complete new tuple (200.00, 40 %, 120.00, 360.00 / 240.00). READ COMMITTED would mix the old Product with the new Discount and give 60.00, which neither state can produce. Latches are bounded and released in `finally`; there are no sleeps.

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=ConcurrentCartQuoteIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Red run 2026-12-04 14:08-14:10 at `70521c5` (test files uncommitted), before any production cart class: `.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,PublicCartRegressionIT,ConcurrentCartQuoteIT"` ran 20 tests with 20 failures, each `[quote status] expected: 200 but was: 403` (the CSRF filter answers `403 ACCESS_DENIED` until T4 exempts the route; a GET answers `401 AUTHENTICATION_REQUIRED`). The green run after T4 is recorded in the ticket's T5/T6 evidence.
