# `src/storefront/loaders.ts`

Source: [`src/storefront/loaders.ts`](../../../src/storefront/loaders.ts)

## Purpose and behavior

Server-only React-cached request-time loaders for the category list, category pages and Product details. Each loader calls `connection()` and uses the anonymous, bounded storefront client. React request caching lets layout navigation, the home grid and page metadata share a consistent response. `categoriesOrNull()` catches failures only for navigation and home; `/categories`, category and Product pages call the strict loaders so failures reach the error boundary.

`discountedProductsOrNull()` (Ticket 18) calls `connection()` and the client's `discountedProducts()` read, returning `null` on any failure so the homepage Offers section can hide. It is deliberately not React-cached: the homepage is its only consumer and nothing is shared per request.

## Verification

Storefront API units cover the client boundaries; browser page and outage tests cover the category-bar and home fallbacks. They passed in the [2026-10-21 completion verification](<../../ticket-17-e2e.md#completion-verification-2026-10-21>) on `c63359c` plus the Ticket 17 working tree: 1,024 units in `npm run verify` and 1,164 Chrome/Edge browser cases with zero failures. [`HomeOffers.test.tsx`](../../tests/HomeOffers.test.tsx.md) runs the real `discountedProductsOrNull()` against a mocked client (FU-10…FU-12).
