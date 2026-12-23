# Ticket 23 backend acceptance tests

Integration tests for the anonymous guest cart quote `POST /api/cart/quote` through real HTTP and PostgreSQL 18, on a temporary role and schema of `medi_wish_test`. The route is stateless: it reads the requested Products, their current prices and main images in one read-only snapshot and writes nothing. The class pages hold the details; the browser tests are in the frontend [Ticket 23 page](../../frontend/docs/ticket-23-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`PublicCartQuoteIT`](src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java.md) | `integration`, `contract`, `security` (shape case also `sanity`, `regression`) | T5 and T6: exact quote shape in request order, explicit-null UNAVAILABLE lines and an empty cart; a Box is priced per Sale Unit; the same request gives the same body; Discounts and per-unit rounding; staff edits show on the next quote; deactivated, inactive, draft and unknown Products share one UNAVAILABLE line; invalid, oversized and deeply nested bodies are bounded, never echoed and change no row in any table; statement count independent of the line count, and a 50-line worst case stays under the frontend read limit; one Asia/Dhaka date per quote; every caller gets the same anonymous answer. |
| [`AccountCartRegressionIT`](src/test/java/bd/mediwish/catalog/AccountCartRegressionIT.java.md) | `integration`, `regression`, `security`, `recovery` | T6: logs hold no Product ids, names or rejected values of a guest quote; a database outage is a bounded internal error and the quote recovers without a restart. |
| [`ConcurrentAccountCartIT`](src/test/java/bd/mediwish/catalog/ConcurrentAccountCartIT.java.md) | `integration`, `regression` | T6 (C-1): a quote paused across an atomic price and Discount commit returns one complete old snapshot, and the next quote the new one (one row of the cart snapshot test). |

The quote reuses `CurrentPrices` and the public card projection; there is no schema change, no new error code and no log statement. Unit coverage of the parser, views, service and controller is listed in the [index](index.md#ticket-23-guest-cart-quote).

Run them inside a temporary-role script (see the implementation plan §2.4), with no API running from `target/medi-wish.jar`, for example:

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,AccountCartRegressionIT,ConcurrentAccountCartIT"
```

Verification as of 2026-12-04, at `70521c5` plus the uncommitted Ticket 23 working tree: red first (20 of 20 failed on their first quote status, `403` from the CSRF filter), then all 20 passed after T2/T4 and again after the review fixes (14:32–14:33). The final cumulative `.\mvnw.cmd -o verify` passed 1,287 unit and 471 integration tests, with 1 opt-in skip; `-Pcompatibility verify` passed the same tests with 0 skipped.
