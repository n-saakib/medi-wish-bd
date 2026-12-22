# `tests/browser/homeOffersPages.spec.ts`

Source: [`../../../tests/browser/homeOffersPages.spec.ts`](../../../tests/browser/homeOffersPages.spec.ts)

Ticket 18 T5 page specs for the homepage Offers section on the built Next server. A `beforeAll` (300 s) and every test start from zero active Discounts; every absence check follows a presence check in the same test.

- **E2E-18-05** (`@cross-16-18 @cross-17-18`): Product Discounts show the same card facts on home and the category page, the same price on the Product page; the name link opens the Product; reload keeps the list.
- **E2E-18-06** (`@cross-16-18 @cross-17-18`): a Category Discount lists that Category's Products in the JavaScript-free server HTML; no "See all" or curated row, no Featured/New/Trending/Recommended text, three `main` sections plus at most one `section#most-sold` that directly follows Offers (Ticket 49); deactivating the Category keeps them listed (D-4).
- **E2E-18-07** (`@cross-16-18`): exactly five cards, biggest saving first; ending the top offer moves the sixth in. The seven are created smallest share first, so a cut to five before sorting (by creation order or by name) fails.
- **E2E-18-08** (`@cross-16-18 @cross-17-18`): ended, expired (SQL backdated), deactivated, future, unpriced and never-applying Discounts show no card, after the first three were shown. An unpriced Product is always inactive too, so the null-price exclusion itself is proven by backend `R1-03`, not here.
- **E2E-18-09** (`@cross-17-18`): with no offers the section, heading and articles are gone with no message; hero and category browsing still work, also in server HTML and after reload. Category tile names are excluded from the "no offer text" check because other tests' Category names may contain "Offers"; the Most Sold row (`#most-sold`, Ticket 49) is excluded from both the article count and that text check, because the shared schema may hold a ranking whose cards and Product names are other tests' data.
- **E2E-18-10** (`@cross-16-18`): changing, adding and ending Discounts updates names, prices and badges on each reload, matching the API.
- **E2E-18-11** (`@cross-16-18 @cross-17-18`): moving, re-pricing, deactivating and reactivating a Product updates the cards.
- **E2E-18-12**: the browser makes only the signed-out session calls on `/` and never calls the offers route.

Tags: `@t18`, `@t18-T5`, `@t18-ui`. Written test-first; they fail until `section#offers` exists.

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). Offer cards are read with `html.offerCardNames` (scoped to `#offers`), because the homepage may now hold a second card row.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
