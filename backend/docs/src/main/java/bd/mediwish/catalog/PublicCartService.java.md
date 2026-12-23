# `PublicCartService.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicCartService.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicCartService.java)

The stateless guest cart quote (Ticket 23, plan E1, E3 and section 4.3). `quote(List<Line>)` runs in one `@Transactional(readOnly = true, isolation = REPEATABLE_READ)` call and writes nothing:

1. Reads `DiscountCalendar.today()` once. An empty list returns an empty quote with that date as `pricedOn` before any repository call.
2. `ProductRepository.findWithCategoryByIdIn(ids)` loads the requested Products with their Category in one statement (it also returns inactive and unpriced ones), then keeps `active && sellingPrice != null` in memory, the same rule as `findListedById`; `CurrentPrices` drops unpriced but not inactive Products.
3. `CurrentPrices.forProducts(listed, today)` prices the listed Products with the same date (one Discount candidate statement; none when nothing is listed).
4. `ProductImageRepository.findMainImages(listedIds)` runs only when at least one Product is listed.
5. Each request line, in request order, becomes an AVAILABLE line built from the Ticket 17 `PublicCatalogService.card(...)` and its `EffectivePrice`, or an UNAVAILABLE line when the Product is unknown, inactive, unpriced or has no card (`card` returns `null` without a price). The causes are indistinguishable, so hidden catalog records are not revealed.

Statement count (V2): 3 for any number of listed lines (Products, Discount candidates, main images), 1 when nothing is listed, 0 for an empty list. The service holds no cart state and never logs the cart, Product ids or request bodies.

Verification: `PublicCartServiceTest` (U-B16 to U-B22, 7 Mockito tests); real PostgreSQL in `PublicCartQuoteIT`, `AccountCartRegressionIT` and `ConcurrentAccountCartIT`.

## Ticket 24 change (E14)

The class and `quote` are public, so `AccountCartService.read` prices the stored account lines through the same quote (same rules, same statements, same snapshot). Behavior is unchanged.
