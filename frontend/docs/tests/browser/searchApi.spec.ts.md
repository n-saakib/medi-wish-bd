# `tests/browser/searchApi.spec.ts`

Source: [`../../../tests/browser/searchApi.spec.ts`](../../../tests/browser/searchApi.spec.ts)

Ticket 19 T5 contract tests for `POST /api/products/search` against the real jar and PostgreSQL. Every query is a fresh `word()`; Products are seeded through the staff routes.

The field, tier, filter, sort, paging, cap, wildcard, CSRF, CORS and HTTP-method cases are proven once by the backend [`PublicSearchIT`](../../../../backend/docs/src/test/java/bd/mediwish/catalog/PublicSearchIT.java.md) through real HTTP and PostgreSQL. This spec keeps only what that IT does not cover or what joins earlier stories through the browser harness:

- **E2E-19-01** response contract: exact page shape, cards equal to the Ticket 17 category page (image, MRP and 10 % Discount), no staff field (`kind` is checked per card and price, since `price.discount.kind` is public) and no echo of the query. Anonymous, Admin, invalid-bearer and Customer callers get the same body and no cookie (`@cross-03-19`).
- **E2E-19-03** no substitution: a brand query never offers another brand with the same generic name, while the generic query finds both.
- **E2E-19-05** (`@cross-16-19 @cross-17-19`) a Product in an inactive category is still found; a new FLAT Discount moves it from `OVER_500` to `FROM_100_TO_500` on the next search, and the card price equals the public price route. The test seeds its own category, so it shares no state with other tests.
- **E2E-19-07** (`@security`) malformed JSON, wrong types, unknown enums, bad UUIDs, control characters and a body over 16 KiB are rejected without echoing a marker; `text/plain` is not accepted.

Tags: `@t19`, `@t19-T5`, `@t19-api` (5 tests per project). The spec guards against Dhaka midnight because it creates Discounts.

Written test-first on 2026-12-01; the implementation is now present, and current results are in the [Ticket 19 E2E report](../../ticket-19-e2e.md).

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
