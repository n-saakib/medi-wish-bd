# `PublicDiscountedProductsIT.java`

Source: [PublicDiscountedProductsIT.java](../../../../../../../src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java)

Ticket 18 integration (I1) and regression (R1) coverage of anonymous `GET /api/discounted-products` over real HTTP and PostgreSQL. The class is tagged `integration`; R1 methods add `regression`, and R1-09 adds `security`. Each test starts its own `DiscountTestApi` (fresh schema, movable Dhaka calendar at 2020-01-15), so the empty case and the cap of 5 are fully controlled. The shared harness asserts `Cache-Control: no-store` and `X-Request-ID` on every response; `PublicCatalogIT.read` adds JSON type and no `Set-Cookie`. Fixtures and shape checks reuse `PublicCatalogIT` statics and `DiscountTestApi`.

Because the service drops any candidate without an applied Discount, an over-inclusive candidate query cannot be seen over HTTP. `candidateIds` therefore calls the `ProductRepository` bean's `findDiscountCandidates(date)` directly on the real database where the query's own result matters (I1-05…I1-08, I1-10, I1-11, R1-02, R1-03, R1-08). The query's `sellingPrice is not null` filter is defensive and cannot be tested: an active unpriced Product cannot be created, and R1-03 only shows that an inactive draft is excluded.

Integration cases:

- **I1-01** empty catalog: `200` with body exactly `{"items":[]}`.
- **I1-02** one 30 % Product Discount on a 100.00 Product: exactly the Ticket 17 card, price and discount keys; `100.00`/`70.00`/`30.00`; discount `PRODUCT`/`PERCENTAGE`/`30`; price equal to `GET /api/products/{id}/price`; whole card equal to the category-page card.
- **I1-03** order pictured (20 %) then plain (10 %); the main image equals the upload's public projection and the category-page card image; a Product without images has `image: null`.
- **I1-04** a 10 % Category Discount lists both Products of the Category with savings `5.00` and `8.00` and target `CATEGORY`.
- **I1-05…I1-08** (one method, each assertion named) a Discount from TODAY+1 to TODAY+3: absent before start, listed on the start date (saving `20.00`) and on the end date, absent the day after; at the out-of-window dates TODAY and TODAY+4 the candidate set is empty too, so dropping either date bound fails.
- **I1-09** Hibernate statement statistics: 1 statement with no candidates, 3 with one offer, and 3 with twelve pictured offers spread over three Categories. The five returned are exactly the 21, 20, 19, 18 and 17 % Products in that order, each with an image. The payload check against the frontend's 262,144-byte read limit is a smoke check only. Prints `T18 SQL counts: one=… twelve=… empty=… bytes=…`.
- **I1-10** after an Admin ends the Discount, the next request has no items and the Product is no longer a candidate.
- **I1-11** an open-ended Product Discount on P, an undiscounted sibling of P in a Category without a Discount, a Product R under a Category Discount, and a Product in a third undiscounted Category. At TODAY and TODAY+365 the offers are exactly P then R, and the candidate set is exactly {P, R}, which proves the Product and Category correlation of the query.

Regression cases:

- **R1-01** no stacking: 10 % Category with a 50.00 flat Product Discount on 200.00 lists the Product Discount (saving `50.00`, price `150.00`); 40 % Category with the same flat Discount lists the Category Discount (saving `80.00`).
- **R1-02** a deactivated Product is neither listed nor a candidate, and its Discount still appears in the staff `ACTIVE` list; after reactivation it is listed again.
- **R1-03** an unpriced draft under a Category Discount is neither listed nor a candidate; the priced sibling is listed.
- **R1-04** after the Category is deactivated, `/api/categories` no longer lists it, but its Product stays listed with the `CATEGORY` Discount.
- **R1-05** equal savings order by name ignoring case: "Alpha" and "alpha" before "Beta", which a case-sensitive sort would put second. Their mutual order follows id text; the deterministic id tie-break itself is proven by `PublicCatalogServiceTest` U1-06.
- **R1-06** six offers list only the five biggest savings; ending the biggest admits the sixth.
- **R1-07** a 20 % Discount on 50.00 (saving `10.00`) ranks before a 100.00 flat Discount on 1000.00 (saving `100.00`).
- **R1-08** a date-active 50.00 flat Category Discount makes both a 40.00 and a 200.00 Product candidates, but only the 200.00 Product is listed; the 40.00 Product's public price has no Discount.
- **R1-09** an anonymous GET and a GET with an invalid bearer token return the same `200` body; anonymous `POST`, `PUT` and `DELETE` return `403` (from CSRF protection; `SecurityConfigurationTest` proves that only GET matches the public read matcher); cards carry exactly the public key sets; after a positive control that the request log reached the captured output, it contains no Product name or id.
- **R1-10** with the calendar moving to TODAY+1 after its first read, a request still lists a Discount ending TODAY with its saving, so candidates and price use one date; the next request is empty.
