# `PublicCartQuoteIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java)

## Purpose

Ticket 23 contract and security acceptance for the stateless guest cart quote `POST /api/cart/quote` (implementation plan T5 IT-1 to IT-10, plus the T7 sanity smoke and payload bound). Tags: `integration`, `contract`, `security`; the smoke method adds `sanity`. Every assertion reads the raw JSON over real HTTP and PostgreSQL, so the class compiles without any production cart class. One schema and application serve the class; each case seeds its own Products under a fresh `word()`, and cases that move the calendar reset it in `finally`.

| Method | ID | Checks |
| --- | --- | --- |
| `successShapeHoldsDiscountedPlainAndUnavailableLinesInRequestOrderAndAnEmptyCart` | IT-1 | Exact 4.2 body for a Discounted (MRP, image), a plain and an unknown line in request order; upper-case id answered in lower case; explicit nulls on the UNAVAILABLE line and `discount:null`; no `id` in the cart product; an empty list is an empty quote with today's `pricedOn`. |
| `activeDiscountsRepriceEveryLineWithTheGreaterSavingAndPerUnitRounding` | IT-2 | Category vs Product Discount (greater saving wins), every line price equals `GET /api/products/{id}/price`; per-unit half-up saving times quantity (33.33 at 10 % x 3 = `90.00` + `9.99`). |
| `aStaffPriceOrNameEditShowsOnTheNextQuote` | IT-3 | A staff price edit, then a rename (D6 backend half), show on the next quote. |
| `deactivatedInactiveDraftAndUnknownProductsShareOneUnavailableLineAndAnInactiveCategoryKeepsItsProduct` | IT-4 | Deactivated, inactive priced, draft and unknown ids give identical UNAVAILABLE lines; an active Product in a deactivated Category stays AVAILABLE and agrees with its details page. |
| `invalidBodiesAreBoundedNeverEchoedAndDuplicateKeysKeepTheLastValue` | IT-5 | 4.1 validation table (structure, line shape, id, every rejected quantity form, client price keys, duplicates, 51 lines) answers the bounded `400 INVALID_REQUEST` envelope without echo or cookie; 50 lines answer 200 and the same body padded past 16 KiB is 400; `text/plain` is `415 INVALID_REQUEST`; duplicate JSON keys keep the last value through the real mapper. |
| `successAndErrorAnswersAreNoStoreCorrelatedAndSetNoCookie` | IT-6 | 200, 400 and 415 answers carry `no-store`, one server `X-Request-ID` and no `Set-Cookie` (V5). |
| `statementCountIsIndependentOfTheListedLineCount` | IT-7 (V2) | Hibernate `Statistics` after a warm-up: 1 and 50 listed lines each prepare 3 statements, an all-unavailable list 1, an empty list 0. |
| `quotesFollowTheDhakaDateAndOneQuoteUsesOneDate` | IT-8 | (a) `api.today(TODAY+1)` applies a Discount starting tomorrow; (b) `MovableDiscountCalendar.advanceAfterFirstRead` keeps one date per quote for the price and `pricedOn`. |
| `everyCallerGetsTheSameAnonymousQuoteCorsIsAllowedAndOtherMethodsAreRefused` | IT-9 | Anonymous, Customer, Admin, revoked and invalid Bearer callers and a call without CSRF, cookie or Origin get equal bodies; CORS preflight and cross-origin POST from the local frontend origin; GET/HEAD `401` with `WWW-Authenticate: Bearer`; PUT/DELETE/PATCH `403 ACCESS_DENIED` without it (E4). |
| `eightParallelQuotesReturnIdenticalBodies` | IT-10 | After a parallel warm-up that opens the pool's connections, 8 quotes released by a `CyclicBarrier` against the 4-connection pool all equal the sequential quote. |
| `smokeQuotesOneProductAtItsPublicPriceAndRejectsQuantityZero` | T7 smoke (`sanity`) | One Product at its price-route price; quantity 0 is 400. |
| `worstCaseFiftyLineQuoteStaysBelowTheFrontendReadLimit` | T7 payload | 50 lines of maximum-length name, generic name, Sale Unit and alt text, each at the largest selling price 9,999,999.99 with an image and a Discount (10 % wins), quantity 99: lines in request order, each line total `890999999.01` (beyond the 7-digit `Money` limit, E11), summary `44549999950.50` / `4950000000.00`, body under 262,144 bytes. |

The static helpers (`line`, `cart`, `rawLines`, `unknownLines`, `invalidBodies` (the IT-5 list, also sent by R-2 and S-2), `padded`, `postTextPlain`, `encode`, `post`, `quoted`, `quote`, `assertQuoteShape`, `times`, `available`, `unavailable`, `expectedQuote`) are reused by `PublicCartRegressionIT` and `ConcurrentCartQuoteIT`. `quoted` asserts the status first, then JSON without a cookie, then the shape: exact keys at every level, 2-decimal money, `lineTotal = price x quantity`, `lineSaving = saving x quantity`, `lineTotal + lineSaving = sellingPrice x quantity`, and a summary that sums AVAILABLE lines only.

Quote latency for 50 lines is not printed: the T7 latency figure is informational and recorded by hand from a run.

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicCartQuoteIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Red run 2026-12-04 14:08-14:10 at `70521c5` (test files uncommitted), before any production cart class: `.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,PublicCartRegressionIT,ConcurrentCartQuoteIT"` ran 20 tests with 20 failures, each `[quote status] expected: 200 but was: 403` (the CSRF filter answers `403 ACCESS_DENIED` until T4 exempts the route; a GET answers `401 AUTHENTICATION_REQUIRED`). The green run after T4 is recorded in the ticket's T5/T6 evidence.
