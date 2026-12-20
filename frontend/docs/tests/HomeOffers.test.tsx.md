# tests/HomeOffers.test.tsx

Source: [`tests/HomeOffers.test.tsx`](../../tests/HomeOffers.test.tsx)

Ticket 18 units for the homepage Offers section. The storefront client is mocked; the real `discountedProductsOrNull()` loader runs, so its failure handling is covered. The test uses the node environment because only the server transform can mock the `server-only` marker the loader imports; it renders the server component to static HTML inside the real English messages and parses it with jsdom.

- FU-08: a section labelled by its "Offers" heading with one shared card per item, in API order; the API order is deliberately not ascending by id, name or saving, so any re-sort fails.
- FU-09: one `h2` with the `storefront.offers` text, `id="offers"`, the title row followed by `.product-grid`, no See all link, and (Ticket 23) the only buttons are each card's Add, in card order.
- FU-10…FU-12: an empty list, a rejected read and a `null` read each render nothing without throwing.
- FU-13: a card without an image renders the shared placeholder and one name link.

The shared client spy is reset in a block-bodied `beforeEach`. An expression-bodied `beforeEach(() => spy.mockReset())` returns the spy, which Vitest registers as teardown and calls after the test, so FU-11's rejecting spy would fail the test outside the code under test.

## Ticket 65

The `next-intl/server` mock gains `getLocale` (`en`) and `getFormatter` (a plain number formatter), since the server components now ask for the locale and a number formatter. Test-first, 2026-12-20; no assertion changed.
