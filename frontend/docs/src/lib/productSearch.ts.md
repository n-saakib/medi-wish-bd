# `src/lib/productSearch.ts`

Source: [`src/lib/productSearch.ts`](../../../src/lib/productSearch.ts)

## Purpose and behavior

Browser client for `POST /api/products/search` (Ticket 19, contract §4.0.1). `searchProducts(request, signal, options)` sends exactly `{ q, categoryId, price, sort, page }` as JSON with `credentials: 'omit'`, no `Authorization` header and no query string; `q` is normalized by `normalizeQuery` (trim, collapse whitespace; the API lower-cases). The caller's `AbortSignal` cancels the request through [`apiRequest`](api.ts.md). A `200` body must pass `projectSearchPage`: at most 24 cards that each pass `projectCard` with no repeated id, the requested `page`, `size` 24 and `totalItems` at least the item count, within 256 KiB; anything else is `INVALID_RESPONSE`. Other statuses become a bounded `ApiError` carrying the API code only, never its message, so the search text cannot reach an error.

Also exports the enum lists `searchPrices` and `searchSorts`, the `SearchRequest`/`SearchPage` types and the limits `searchPageSize` (24, also used by the results pager), `searchMinLength` (2), `searchMaxLength` (100), `searchMaxPages` (10) and `suggestionCount` (5).

## Verification

[`productSearch.test.ts`](../../tests/productSearch.test.ts.md) covers the request shape, page validation, the size bound, bounded `400` errors, cancellation and normalization.
