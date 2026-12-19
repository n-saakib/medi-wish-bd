# `src/storefront/HomeMostSold.tsx`

Source: [`src/storefront/HomeMostSold.tsx`](../../../src/storefront/HomeMostSold.tsx)

Ticket 49 request-time homepage section, rendered after [`HomeOffers`](HomeOffers.tsx.md). `HomeMostSold()` reads the ranking through `mostSoldProductsOrNull()` and renders `<section id="most-sold" aria-labelledby="home-most-sold-title">` with an `h2` from `storefront.mostSold` ("Most Sold"), the muted `storefront.mostSoldWindow` ("Last 30 days") and a `.product-grid` of the shared [`ProductCard`](ProductCard.tsx.md), one per Product in API (rank) order, each with `rank={index + 1}`. It renders nothing when the ranking is empty or the read fails, so Categories and Offers stay and no substitute row (Featured, New Arrivals) appears.

The design's `data-limit="5"` is replaced by the API's limit of ten (ADR 12, 8–12). The read is server-only, so the browser makes no extra API call on `/`; the card's Add control is the only control besides the links.

Verification: [`HomeMostSold.test.tsx`](../../tests/HomeMostSold.test.tsx.md); the page placement and real API join are in `tests/browser/mostSold*.spec.ts` ([ticket-49-e2e.md](../../ticket-49-e2e.md)).
