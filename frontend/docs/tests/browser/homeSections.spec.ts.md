# `tests/browser/homeSections.spec.ts`

Source: [`../../../tests/browser/homeSections.spec.ts`](../../../tests/browser/homeSections.spec.ts)

## Purpose

The homepage's Offers and Most Sold sections and the Moderator Reports Most Sold card, on the built Next server against the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-18-05, 18-06, 18-10, 18-21, `@smoke` | both | An Admin Discount shows the same price on home, category and Product pages; a Category Discount lists its Products in server HTML; changes show on reload; ending the last removes the section; the browser never calls the offers route. |
| E2E-49-40, 49-44, 49-47 (and 49-49), `@smoke` | both | After a real run home ranks the Products and the Reports card matches; server HTML holds no units or Customer data; other roles are turned away; after the next run a reload shows the new first Product with no cache bump. |
| E2E-18-16, 18-17 | both | Tab reaches each Offers card once, name then Add; headings, the labelled region, image names, 44 px targets. |
| E2E-49-48 | both | The Most Sold heading labels its section, ranks read as text, keyboard order and targets. |
| E2E-18-18 | both | Five offers fit at 320, 375, 768 and 1280 px. |
| E2E-49-48 | both | Ten long names fit at 375, 768 and 1280 px and at 200 % text; the Reports card fits at 375 px and its failure alert takes no focus. |
| E2E-18-19, 18-20, 49-42 | Chrome | Home answers `200` without Offers, without Most Sold, or without both and Categories when those reads or the API fail, then recovers. |

## Data and limits

- Active Discounts and the Most Sold ranking are global. Offers cases start with `resetOffers`; Most Sold cases size their Products above all others with `outrank` and remove their sales afterwards.
- The two keyboard and two layout cases share one fixture: five offers and ten ranked Products.
- The outage case starts its own `next start` on `homeOffersOutagePort` behind a local adapter that can fail either read or drop every connection, and bumps the catalog version after each switch.
- The most-sold journey has a 480 s limit; it forces the nightly run with `awaitMostSoldRun`.
- Helpers: [`homeOffersSupport.ts`](homeOffersSupport.ts.md), [`mostSoldSupport.ts`](mostSoldSupport.ts.md), [`storefrontServer.ts`](storefrontServer.ts.md).
