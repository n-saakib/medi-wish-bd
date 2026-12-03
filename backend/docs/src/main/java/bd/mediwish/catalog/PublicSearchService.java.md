# `PublicSearchService.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicSearchService.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicSearchService.java)

The single search-service boundary of ADR-0017 (P15; no interface). `search(Search)` runs in one read-only `REPEATABLE_READ` transaction:

1. `countSearchListed` with the normalized query, the LIKE patterns, the flags, `SIMILARITY_THRESHOLD`, the category as text, the bucket bounds and `DiscountCalendar.today()` (never `current_date`).
2. A page at or past the total returns empty `items` with the true `totalItems`, without further queries. Below the total, the same `REPEATABLE_READ` snapshot guarantees a non-empty id page.
3. `searchListedIds` returns the ranked ids of the 24-item page (`offset = page * 24`).
4. `findWithCategoryByIdIn` loads those Products with their Category in one statement, `findMainImages` loads the main images in one batch and `CurrentPrices.forProducts(products, today)` the Discount candidates in one batch, with the same `today` the ranking query used, so card prices never come from a different day than the price filter and sort (near midnight Asia/Dhaka). The id order of step 3 is restored, missing Products and Products without a price are skipped, and the Ticket 17 `PublicCatalogService.card` builds each card.

A non-empty page costs 5 statements (count, ids, Products with Categories, images, Discount candidates), independent of the card count (`PublicSearchQueriesIT`). Fetching the Category with the Products avoids a lazy Category load: `Product.fields()` calls `category.id()`, which initializes the proxy because that accessor is not a JavaBean id getter. The service never logs the query.

Verification: `PublicSearchServiceTest` (7 unit tests); real PostgreSQL in the `PublicSearch*IT` classes.
