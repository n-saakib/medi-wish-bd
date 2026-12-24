# `tests/browser/storefront.spec.ts`

Source: [`../../../tests/browser/storefront.spec.ts`](../../../tests/browser/storefront.spec.ts)

## Purpose

The public storefront (home, `/categories`, category and Product pages) on the built Next server against the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-17-07, 17-18, `@smoke` | both | A guest goes from home to all categories, a category, its second page and a Product; the category bar's current mark follows; a reload is equal; no request carries `Authorization`; the journey takes under 30 s. |
| E2E-17-05, 17-10 | Chrome | With JavaScript off: title, canonical, meta description, cards, prices, details and the empty category, and no stock wording. With JavaScript on: one cart button per card and on the Product page, no purchase links. |
| E2E-17-06, 17-19 (`@cross-15-17`) | both | Card and gallery images come from the optimizer as WebP with stored or fallback alt, a Product without images shows the placeholder, thumbnails work with Enter and Space. |
| E2E-17-08, 17-09, 17-13 | Chrome | `?page=1` answers `307`; inactive, unpriced, unknown and malformed Product, category and page URLs answer one equal `404`; unmatched URLs show the root not-found page. |
| E2E-17-12, 18-15 | Chrome | Markup in names, description and image text stays text on the category, Product and home offer card, with JavaScript on and in the server HTML. |
| E2E-17-11, 17-16, 18-15 | Chrome | Server HTML of home, category and Product holds no staff field or Discount id; a signed-in Customer reads the same Product page as a guest. |
| E2E-17-19 | both | Tab reaches the bar, the cards and the pager in order with an unclipped focus ring; named navs, one `h1`, image text, 44 px targets. |
| E2E-17-20 | both | Home, categories, a category and a Product fit at 375 and 1280 px; only the category bar scrolls. |
| E2E-17-21 | Chrome | While the API is down, `/categories`, a category and a Product answer 5xx with the error page; `/categories` also when the list answers `NOT_FOUND`. |

## Data and limits

- The first eight cases share one fixture, seeded once per worker: 25 Medicines (selling ৳150.00, MRP ৳160.00, review required) with a 10% Category Discount; three have or lack images on purpose. `beforeAll` ends every other active Discount and waits out Dhaka midnight ([`dhakaMidnight.ts`](dhakaMidnight.ts.md)).
- The injection and privacy cases call `resetOffers`, which ends the fixture's Discount; no later case needs it.
- The outage case starts its own `next start` on `outageSitePort` ([`storefrontServer.ts`](storefrontServer.ts.md)).
- Component states (bar marks on later pages and `404`, empty and error views) are component tests; API rules are backend tests.
- Helpers: [`storefrontSupport.ts`](storefrontSupport.ts.md), [`catalogSupport.ts`](catalogSupport.ts.md).
