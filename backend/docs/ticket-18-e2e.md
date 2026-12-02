# Ticket 18 backend acceptance tests

`GET /api/discounted-products` is covered over real HTTP, PostgreSQL and every migration, through the guarded `medi_wish_test` harness and the movable Dhaka discount calendar. The frontend [coverage contract](../../frontend/docs/ticket-18-e2e.md) maps the browser cases E2E-18-01…22.

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`PublicDiscountedProductsIT`](src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java.md) | `integration`; R1 cases add `regression`, R1-09 adds `security` | I1-01…I1-11 and R1-01…R1-10 (no R1-05) |
| [`PublicCatalogServiceTest`](src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java.md) | unit | U1-01…U1-08, U1-14: selection, exact saving-share order, ties, cap of 5, one calendar read |
| [`PublicCatalogControllerTest`](src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java.md), [`SecurityConfigurationTest`](src/test/java/bd/mediwish/web/SecurityConfigurationTest.java.md), [`CatalogSecurityTest`](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md) | unit | U1-09…U1-13: envelope, ignored parameters and Bearer headers, GET-only public matcher |

- **Integration (I1).** The tests cover:
  - the empty list;
  - the shared card shape, with a price equal to the price route and the category card;
  - images;
  - Category Discounts;
  - an inclusive start and end date;
  - statement counts independent of the candidate count;
  - a manual end;
  - an open-ended Discount.

  Direct `findDiscountCandidates` assertions catch an over-inclusive query, which the HTTP response hides.
- **Regression (R1).** The tests cover:
  - no stacking;
  - deactivated Products;
  - unpriced drafts;
  - deactivated Categories;
  - case-insensitive ties;
  - the cap, and the sixth Product admitted when one ends;
  - saving share ranked over amount;
  - non-applying Discounts;
  - anonymous GET-only reads with no staff field or log entry;
  - one date per request across midnight.
- **Query cost.** `I1-09` prints `T18 SQL counts: one=3 twelve=3 empty=1 bytes=2146`.

## Verification

2026-12-01, `00accb4` plus the uncommitted Ticket 18 implementation, UTF-8 cluster 55433:
- **Full verify.** `-o verify` passed 1,051 unit tests and 386 integration tests with 0 failures. One integration test was skipped: `DependencyCompatibilityIT`, which runs only under `-Pcompatibility`. `PublicDiscountedProductsIT` passed 18 of 18.
- **Compatibility.** The earlier `-o -Pcompatibility verify` on the T2–T5 tree passed 1,051 unit and 376 integration tests. Later changes touched only tests.

## Known limitations

These are owned by Tickets 20 and 59:
- **Query plan.** The candidate query uses one `EXISTS` with an `OR` over the Product and Category correlation. On 20,000 synthetic Products it plans as a nested-loop semi-join and takes about 650 ms. The same predicate written as two `EXISTS` takes 12 ms. Rewriting it is a follow-up.
- **Unbounded rows.** The read is bounded in statements, not in rows. A very large candidate set would reach PostgreSQL's 65,535 bind-parameter limit in the pricing `in (...)` lists.
