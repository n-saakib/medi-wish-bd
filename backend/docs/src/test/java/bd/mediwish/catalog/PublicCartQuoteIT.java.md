# `PublicCartQuoteIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java)

## Purpose

Tickets 23 T5 to T7: the stateless guest cart quote `POST /api/cart/quote` over real HTTP and PostgreSQL (tag `integration`; `contract` and `security` on every method, `sanity` on the shape case, `regression` on the two cases that took over the T6 guards). Every assertion reads the raw JSON, so the class compiles without any production cart class. One schema and application serve the class; each case seeds its own Products under a fresh `word()`, and the case that moves the calendar resets it in `finally`. 7 tests.

| Method | ID | Checks |
| --- | --- | --- |
| `successShapeHoldsDiscountedPlainAndUnavailableLinesInRequestOrderAndAnEmptyCart` | IT-1, smoke, R-1, R-3 | Exact 4.2 body for a Discounted (MRP, image), a plain and an unknown line in request order; upper-case id answered in lower case; explicit nulls on the UNAVAILABLE line and `discount:null`; no `id` in the cart product; a line's price equals the public price route; the same request gives the same body without a cookie; a `Box of 50 strips` at 450.00, quantity 2, is 900.00 with no pack conversion; an empty list is an empty quote with today's `pricedOn`. |
| `activeDiscountsRepriceEveryLineWithTheGreaterSavingAndPerUnitRounding` | IT-2 | Category vs Product Discount (greater saving wins), every line price equals `GET /api/products/{id}/price`; per-unit half-up saving times quantity (33.33 at 10 % x 3 = `90.00` + `9.99`). |
| `deactivatedInactiveDraftAndUnknownProductsShareOneUnavailableLineAndAnInactiveCategoryKeepsItsProduct` | IT-3, IT-4 | A staff price edit and then a rename show on the next quote; deactivated, inactive priced, draft and unknown ids give identical UNAVAILABLE lines; an active Product in a deactivated Category stays AVAILABLE and agrees with its details page. |
| `invalidBodiesAreBoundedNeverEchoedAndDuplicateKeysKeepTheLastValue` | IT-5, IT-6, E2, R-2, S-1 | One row per rule, each the bounded `400 INVALID_REQUEST` without the marker or a cookie: quantity 0, unknown line key, unknown top-level key, 51 lines, a Product twice, broken JSON, client price, a 17,000-letter id, a body padded past 16 KiB, nesting 2,000 deep and shallow nesting; `text/plain` is `415`; duplicate JSON keys keep the last value through the real mapper. `fingerprints` (row count and content hash of every table in the run's schema) is equal before and after all of them and the valid quotes between: a guest quote stores nothing. Values that the parser refuses are in `PublicCartRequestsTest`. |
| `statementCountIsIndependentOfTheListedLineCount` | IT-7 (V2), T7 payload | Hibernate `Statistics` after a warm-up: 1 and 50 listed lines each prepare 3 statements, an all-unavailable list 1, an empty list 0. The 50 Products have maximum-length text, the largest selling price 9,999,999.99, an image and a Discount (10 % wins): at quantity 99 the lines are in request order, each line total `890999999.01` (beyond the 7-digit `Money` limit, E11), summary `44549999950.50` / `4950000000.00`, body under 262,144 bytes. |
| `quotesFollowTheDhakaDateAndOneQuoteUsesOneDate` | IT-8 | (a) `api.today(TODAY+1)` applies a Discount starting tomorrow; (b) `MovableDiscountCalendar.advanceAfterFirstRead` keeps one date per quote for the price and `pricedOn`. |
| `everyCallerGetsTheSameAnonymousQuoteAndCorsIsAllowed` | IT-9 | Anonymous, Customer, Admin, revoked and invalid Bearer callers and a call without CSRF, cookie or Origin get equal bodies; CORS preflights from the local frontend origin for POST of the quote and PUT and DELETE of an account cart line; a cross-origin POST. Other methods are in [`RouteAccessIT`](RouteAccessIT.java.md). |

The static helpers (`line`, `cart`, `rawLines`, `unknownLines`, `padded`, `postTextPlain`, `encode`, `post`, `quoted`, `quote`, `assertQuoteShape`, `times`, `available`, `unavailable`, `expectedQuote`, `fingerprints`) are used by many other test classes. `quoted` asserts the status first, then JSON without a cookie, then the shape: exact keys at every level, 2-decimal money, `lineTotal = price x quantity`, `lineSaving = saving x quantity`, `lineTotal + lineSaving = sellingPrice x quantity`, and a summary that sums AVAILABLE lines only.

The log and database outage checks of the quote are in [`AccountCartRegressionIT`](AccountCartRegressionIT.java.md).

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicCartQuoteIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Red run 2026-12-04 14:08-14:10 at `70521c5` (test files uncommitted), before any production cart class: `.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,PublicCartRegressionIT,ConcurrentCartQuoteIT"` ran 20 tests with 20 failures, each `[quote status] expected: 200 but was: 403` (the CSRF filter answers `403 ACCESS_DENIED` until T4 exempts the route; a GET answers `401 AUTHENTICATION_REQUIRED`). The green run after T4 is recorded in the ticket's T5/T6 evidence.
