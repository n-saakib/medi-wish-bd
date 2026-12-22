# `tests/browser/homeOffersRegression.spec.ts`

Source: [`../../../tests/browser/homeOffersRegression.spec.ts`](../../../tests/browser/homeOffersRegression.spec.ts)

Ticket 18 T6 browser regression. A `beforeAll` (300 s) and every test start from zero active Discounts.

- **E2E-18-13** (`@cross-16-18`): Product and Category Discounts never stack; each Product shows once with the single greater saving, on home, the category page and the Product page, and no stacked or wrong price appears.
- **E2E-18-14** (`@cross-16-18 @cross-17-18`): a deactivated Product stays off home, the category page, the details page (404) and the public API, even after new and changed Discounts.
- **E2E-18-15**: an injected Product name stays inert text; the offers response and the home server HTML hold no staff field or Discount id; after a poll (`hasStatusLog`, ignoring a half-written last line) finds the offers read's complete correlated `HTTP response status=200` line, the API log holds neither the Product nor the Category name.

Tags: `@t18`, `@t18-T6`, `@t18-ui`, `@regression`. Written test-first.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
