# `tests/browser/mostSoldOutage.spec.ts`

Source: [`tests/browser/mostSoldOutage.spec.ts`](../../../tests/browser/mostSoldOutage.spec.ts)

## Purpose

Ticket 49 E2E-49-42 ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)). Helpers: [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Tags: `@t49 @t49-T6 @regression`.


A second `next start` on `mostSoldOutagePort` reads the API through the loopback adapter of [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Serial; `beforeAll` builds one counted sale (and an Offer) and `afterAll` removes the sale. Modes `empty`, `500`, `malformed` and `wrong-shape` (each followed by `bumpCatalogVersion`) give `200` with no `#most-sold`, no Featured/New/Trending/Recommended text and no error text, while Categories, Offers and the category bar stay; the whole API down gives `200` without Categories; the next load with the API back shows the row.


Written test-first on 2026-12-19. Before the feature each test fails at its first positive control (the Most Sold routes, the homepage row or the Reports card do not exist). Not yet run against the harness.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
