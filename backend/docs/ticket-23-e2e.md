# Ticket 23 backend acceptance tests

Integration tests for the anonymous guest cart quote `POST /api/cart/quote` through real HTTP and PostgreSQL 18, on a temporary role and schema of `medi_wish_test`. The route is stateless: it reads the requested Products, their current prices and main images in one read-only snapshot and writes nothing. The class pages hold the details; the browser tests are in the frontend [Ticket 23 page](../../frontend/docs/ticket-23-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`PublicCartQuoteIT`](src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java.md) | `integration`, `contract`, `security` (smoke also `sanity`) | T5: exact quote shape in request order, explicit-null UNAVAILABLE lines and an empty cart; Discounts and per-unit rounding; staff edits show on the next quote; deactivated, inactive, draft and unknown Products share one UNAVAILABLE line; invalid bodies are bounded and never echoed; `no-store`, correlation and no cookie; statement count independent of the line count; one Asia/Dhaka date per quote; every caller gets the same anonymous answer and only `POST` is open; eight parallel quotes agree; a 50-line worst case stays under the frontend read limit. |
| [`PublicCartRegressionIT`](src/test/java/bd/mediwish/catalog/PublicCartRegressionIT.java.md) | `integration`, `regression` (S-1, S-2 also `security`; Rec-1, Rec-2 also `recovery`) | T6: a Box is priced per Sale Unit; quoting and rejected quotes change no row in any table; a replay returns the same body; oversized and deeply nested bodies are bounded; logs hold no Product ids, names or rejected values; a restart returns the same body; a database outage is a bounded internal error and the quote recovers without a restart. |
| [`ConcurrentCartQuoteIT`](src/test/java/bd/mediwish/catalog/ConcurrentCartQuoteIT.java.md) | `integration`, `regression` | T6 (C-1): a quote paused across an atomic price and Discount commit returns one complete old snapshot, and the next quote the new one. |

The quote reuses `CurrentPrices` and the public card projection; there is no schema change, no new error code and no log statement. Unit coverage of the parser, views, service and controller is listed in the [index](index.md#ticket-23-guest-cart-quote).

Run them inside a temporary-role script (see the implementation plan §2.4), with no API running from `target/medi-wish.jar`, for example:

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,PublicCartRegressionIT,ConcurrentCartQuoteIT"
```

Verification as of 2026-12-04, at `70521c5` plus the uncommitted Ticket 23 working tree: red first (20 of 20 failed on their first quote status, `403` from the CSRF filter), then all 20 passed after T2/T4 and again after the review fixes (14:32–14:33). The final cumulative `.\mvnw.cmd -o verify` passed 1,287 unit and 471 integration tests, with 1 opt-in skip; `-Pcompatibility verify` passed the same tests with 0 skipped.
