# `tests/browser/homeOffersApi.spec.ts`

Source: [`../../../tests/browser/homeOffersApi.spec.ts`](../../../tests/browser/homeOffersApi.spec.ts)

Ticket 18 T5 contract specs for the anonymous `GET /api/discounted-products`, on the real jar and PostgreSQL. A `beforeAll` (300 s) and every test start from zero active Discounts (`resetOffers`).

- **E2E-18-01** (`@cross-16-18 @cross-17-18`): empty `{items: []}`, then exactly one card with the Ticket 17 card shape and the Ticket 16 price; the price equals the price route, the details read and the category-page card.
- **E2E-18-02**: Admin, Customer and invalid Bearer headers and junk query parameters (paging, status, repeated, script, 2,000-character name) return the same body; `POST`, `PUT`, `DELETE` and `PATCH`, each from a fresh cookie-less context, answer exactly as the same method on `/api/categories` (status, error code, cookie names), never 200, without the Product name and without a session or refresh cookie.
- **E2E-18-03** (`@cross-16-18`): order by exact saving share (33.3 % flat before 33.03 % before 33 %), then case-insensitive name; created in an order unlike the expected one, so a creation-order or byte-order tie-break fails.
- **E2E-18-04**: eight overlapping reads while one Discount ends each return the full or the reduced list, never anything else.

Tags: `@t18`, `@t18-T5`, `@t18-api`. Written test-first; they fail with 401 until the route exists.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
