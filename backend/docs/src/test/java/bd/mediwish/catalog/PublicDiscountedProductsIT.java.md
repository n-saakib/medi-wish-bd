# `PublicDiscountedProductsIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java)

## Purpose

Anonymous `GET /api/discounted-products` over real HTTP and PostgreSQL (Tickets 18, 20 and 68). Tags: `integration`, `regression`. Each test starts its own `DiscountTestApi` (movable Dhaka calendar at 2020-01-15), so the empty case and the cap of 5 are controlled. Six tests:

- offer cards equal the category-page cards, the empty catalog is `{"items":[]}`, statement counts are 1 (no candidates) and 3, the payload is under the frontend's 262,144-byte read limit and logs hold no names or ids;
- the five biggest saving shares are listed without stacking, and ending one admits the sixth;
- the Discount window is inclusive on both ends in every public read, and a Discount starting tomorrow applies on the next day's first read without a restart or a new catalog version;
- a Product moved into a discounted Category is listed, a new selling price changes its offer price and saving, and moving it back removes it and its Discount;
- only listed Products with an applied Discount are offered: inactive, unpriced, ended and non-applying Discounts are excluded, and a deactivated Category keeps its Product;
- one request uses one date for the candidates and the price across midnight.

Because the service drops any candidate without an applied Discount, an over-inclusive candidate query cannot be seen over HTTP; `candidateIds` calls `ProductRepository.findDiscountCandidates(date)` where the query's own result matters. The name-then-id tie-break is proven by `PublicCatalogServiceTest`.
