# `src/storefront/searchState.ts`

Source: [`src/storefront/searchState.ts`](../../../src/storefront/searchState.ts)

## Purpose and behavior

One module-level client store for the search state `{ q, categoryId, price, sort, page }`, shared by the [header box](HeaderSearch.tsx.md) and the [results page](SearchResults.tsx.md) (Ticket 19, P21 and S1). It is loaded once from `sessionStorage['mediwish.search']` and written back as JSON on every change, so a reload keeps the search while a new tab or browser starts empty. Nothing goes to a URL, a cookie or `localStorage`; storage errors are swallowed and the state still works in memory.

- `parseStoredSearch` accepts only a string `q` of at most 100 characters, a `null` or lower-case UUID `categoryId`, known `price` and `sort` values and an integer `page` 0–9; anything else gives `emptySearch`.
- `readSearch` returns the same object until the next write, as `useSyncExternalStore` requires.
- `writeSearch(change)` merges a change; a new `q`, `categoryId`, `price` or `sort` without an explicit `page` returns to page 0. Listeners from `subscribeSearch` are notified.
- `useSearchState` uses the empty state as the server and hydration snapshot, then the stored state.
- `resetSearchForTests` forgets the cache and listeners.

## Verification

[`searchState.test.ts`](../../tests/searchState.test.ts.md).
