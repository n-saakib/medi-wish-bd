# `tests/browser/searchApi.spec.ts`

Source: [`../../../tests/browser/searchApi.spec.ts`](../../../tests/browser/searchApi.spec.ts)

Ticket 19 T5 contract tests for `POST /api/products/search` against the real jar and PostgreSQL. Every query is a fresh `word()` or carries a category the test created; Products are seeded through the staff routes.

- **E2E-19-01** response contract: exact page shape, cards equal to the Ticket 17 category page (image, MRP and 10 % Discount), no staff field (`kind` is checked per card and price, since `price.discount.kind` is public) and no echo of the query; minimal and fully written-out bodies give the same JSON. No CSRF token is needed and CORS allows the frontend origin for `OPTIONS` and `POST`. Anonymous, Admin, invalid-bearer and Customer callers get the same body and no cookie (`@cross-03-19`).
- **E2E-19-02** searched fields (`@cross-14-19`): name (prefix before contains), substring, brand, generic, manufacturer and description find the Product, also upper-case and padded; dosage form, Sale Unit and category name do not.
- **E2E-19-03** one wrong letter and a 5-letter partial find the Product; 2 letters match names only, 3 add descriptions, neither matches typos; a brand query never offers another brand with the same generic name.
- **E2E-19-04** best-match tiers and ties for nine Products, stable over repeated and upper-case calls.
- **E2E-19-05** (`@cross-16-19 @cross-17-19`) category filter (unknown is empty, inactive category still found, either UUID case); price buckets at every edge with Discounts; price sorts; a new Discount moves a Product from `OVER_500` to `FROM_100_TO_500` and the card price equals the public price.
- **E2E-19-06** 30 matches give 24 then 6, later pages are empty with the true total; page 10, page -1, empty, blank, 1-character and 101-character queries are rejected while exactly 100 letters is accepted.
- **E2E-19-07** (`@security`) malformed JSON, wrong types, unknown enums, bad UUIDs, control characters and a body over 16 KiB are rejected without echoing a marker; `text/plain` is not accepted; `%`, `_` and a backslash match only themselves; `GET`, `PUT`, `DELETE` and `PATCH` never return items.

Tags: `@t19`, `@t19-T5`, `@t19-api` (19 tests per project). The spec guards against Dhaka midnight because it creates Discounts.

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
