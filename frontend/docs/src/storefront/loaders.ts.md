# `src/storefront/loaders.ts`

Source: [`src/storefront/loaders.ts`](../../../src/storefront/loaders.ts)

## Purpose and behavior

Server-only React-cached request-time loaders for the category list, category pages and Product details. Each loader calls `connection()` and uses the anonymous, bounded storefront client. React request caching lets layout navigation, the home grid and page metadata share a consistent response. `categoriesOrNull()` catches failures only for navigation and home; `/categories`, category and Product pages call the strict loaders so failures reach the error boundary.

`discountedProductsOrNull()` (Ticket 18) calls `connection()` and the client's `discountedProducts()` read, returning `null` on any failure so the homepage Offers section can hide. It is deliberately not React-cached: the homepage is its only consumer and nothing is shared per request.

## Verification

Storefront API units cover the client boundaries; browser page and outage tests cover the category-bar and home fallbacks. They passed in the [2026-10-21 completion verification](<../../ticket-17-e2e.md#completion-verification-2026-10-21>) on `c63359c` plus the Ticket 17 working tree: 1,024 units in `npm run verify` and 1,164 Chrome/Edge browser cases with zero failures. [`homeSections.test.tsx`](../../tests/homeSections.test.tsx.md) runs the real `discountedProductsOrNull()` against a mocked client (FU-10, FU-11).

## Ticket 20 catalog key

Every loader (and `discountedProductsOrNull()`) now builds its client through a private `catalogClient()`: it calls `connection()`, then `createStorefrontClient({ cacheKey: await loadCatalogKey() })` from [`catalogVersion.ts`](catalogVersion.ts.md). With a key the cached reads (five since Ticket 49) come from Next's in-memory server data cache under the current catalog version; when the version read fails the key is `undefined` and the reads are uncached, as before. Because `loadCatalogKey()` is React-cached, `generateMetadata`, the layout's category bar, the page and the homepage offers share one version read per document request. Failure behaviour of each loader is unchanged. [`catalogVersion.test.ts`](../../tests/catalogVersion.test.ts.md) runs the real loaders against a stubbed `fetch`.

## Ticket 49 Most Sold

`mostSoldProductsOrNull()` builds its client through `catalogClient()` like the offers and returns the client's `mostSoldProducts()` ranking, or `null` on any failure so the homepage section can hide. Not React-cached: the homepage is its only consumer. It is the fifth cached read; the nightly run bumps the catalog version once a day, which refreshes it. [`catalogVersion.test.ts`](../../tests/catalogVersion.test.ts.md) shares one version read across it and the other loaders.
