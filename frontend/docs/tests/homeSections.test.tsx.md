# `tests/homeSections.test.tsx`

Source: [`tests/homeSections.test.tsx`](../../tests/homeSections.test.tsx)

## Purpose

The two async server sections of the home page, [`HomeMostSold`](../src/storefront/HomeMostSold.tsx.md) (Ticket 49, U-49-F3) and [`HomeOffers`](../src/storefront/HomeOffers.tsx.md) (Ticket 18). The storefront client is mocked and the real loaders run, so their failure handling is covered. The test uses the node environment because only the server transform can mock the `server-only` marker the loaders import; it renders each section to static HTML inside the real English messages and parses it with jsdom. `next-intl/server` is mocked with `getLocale` (`en`), a plain `getFormatter` and `getTranslations`.

- Most Sold: `section#most-sold` labelled by its one `h2` "Most Sold", the muted "Last 30 days", one card per Product in API order with no See all link, each with a rank badge that reads "Rank #n" ("Rank" is `.sr-only`); ten cards are ranked up to "Rank #10", and the only buttons are each card's Add.
- Offers (FU-08, FU-09): `section#offers` labelled by its one `h2` "Offers", the title row followed by `.product-grid`, one card per offer in API order, no See all link and only each card's Add (Ticket 23).
- Each section renders nothing for an empty list and, without throwing, for a rejected read (FU-10, FU-11).

The API orders in the fixtures are deliberately not ascending by id, name or saving, so any re-sort fails. The image placeholder of a card without an image is covered by [`StorefrontComponents.test.tsx`](StorefrontComponents.test.tsx.md).

The spies are reset in a block-bodied `beforeEach`: an expression-bodied one would return the spy, which Vitest registers as teardown and calls after the test.
