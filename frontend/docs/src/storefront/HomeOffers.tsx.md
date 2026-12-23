# `src/storefront/HomeOffers.tsx`

Source: [`src/storefront/HomeOffers.tsx`](../../../src/storefront/HomeOffers.tsx)

Ticket 18 request-time homepage section. `HomeOffers()` reads the offers through `discountedProductsOrNull()` and renders `<section id="offers" aria-labelledby="home-offers-title">` with an `h2` from `storefront.offers` ("Offers") and a `.product-grid` of the shared, unchanged [`ProductCard`](ProductCard.tsx.md), one per item in API order (biggest saving first, at most five; the API decides). It renders nothing when the list is empty or the read fails, so the homepage keeps its hero and Categories and still answers 200.

It reuses existing styles only and adds no See all link or hero change (the Most Sold row is the separate [`HomeMostSold`](HomeMostSold.tsx.md) section since Ticket 49); since Ticket 23 each card carries the **Add** control through `ProductCard`, which reads and writes only the browser's cart (no API request). The read is server-only, so the browser makes no extra API call on `/`.

Known limitation: the section is not wrapped in `Suspense`, so a slow or hung offers API delays the server-rendered homepage up to the existing 10-second client timeout before the section is dropped, the same as the existing Categories read. Owned by Tickets 20/59.

Verification: [`homeSections.test.tsx`](../../tests/homeSections.test.tsx.md) (FU-08…FU-11). The page placement and real API join are covered by `tests/browser/homeOffers*.spec.ts`, run in Ticket 18 T5.
