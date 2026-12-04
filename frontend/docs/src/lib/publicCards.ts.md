# `src/lib/publicCards.ts`

Source: [`src/lib/publicCards.ts`](../../../src/lib/publicCards.ts)

## Purpose and behavior

Browser-safe home of the public Product card contract (Ticket 19, P19). It holds the `PublicImage`, `PublicDiscount`, `PublicPrice` and `PublicCard` types, the 256 KiB `publicCatalogMaxJsonBytes` bound, the lower-case UUID `publicIdPattern`, `moneyPattern` (7-digit money with two decimals; exported in Ticket 23 for the cart store), and the guards `nullableText`, `nonNegativeInteger`, `projectImage`, `projectPrice` and `projectCard`. The code moved unchanged from the server-only [`storefront.ts`](storefront.ts.md), which now imports and re-exports it, so the server pages and the browser search client validate cards with one set of rules. It imports nothing server-only.

## Verification

[`publicCards.test.ts`](../../tests/publicCards.test.ts.md) accepts a valid card and rejects each broken field; [`storefront.test.ts`](../../tests/storefront.test.ts.md) passes unchanged.
