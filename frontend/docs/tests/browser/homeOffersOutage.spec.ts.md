# `tests/browser/homeOffersOutage.spec.ts`

Source: [`../../../tests/browser/homeOffersOutage.spec.ts`](../../../tests/browser/homeOffersOutage.spec.ts)

Ticket 18 T6 failure cases (D-7), serial. The `beforeAll` resets offers, creates one offer, starts the loopback API adapter and a second `next start` on port 3117 from the main run's build; `afterAll` stops both and waits for the port to be free.

- **E2E-18-19**: when only the offers read answers 500, correlated 404, malformed JSON or a wrong shape, home answers 200 with the hero, Categories and the bar, no Offers and no error text; the adapter proves the server made each read; the next reload with a working read shows the card again.
- **E2E-18-20**: when the whole API drops connections, home answers 200 without Offers, Categories or the bar and without the error page; it recovers on reload.

Every mode change goes through the spec's `switchMode`, which sets the adapter's mode and then calls Ticket 20's `bumpCatalogVersion` (SQL through `psql`; a no-op before the `catalog_version` table exists), so the next reload cannot be served an offers read cached before the switch. The bump stays in the spec, outside any `finally`, so a bump failure cannot replace an earlier failure.

Tags: `@t18`, `@t18-T6`, `@t18-ui`, `@regression`. Needs ports 3117 free; does not share port 3116 with `storefrontOutage.spec.ts`. Written test-first: before the feature E2E-18-19 fails on the missing section and E2E-18-20 does not run.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
