# `tests/searchState.test.ts`

Source: [`tests/searchState.test.ts`](../../tests/searchState.test.ts)

## Purpose

jsdom unit coverage for the [search store](../src/storefront/searchState.ts.md) (Ticket 19): it starts empty; a write stores JSON under `mediwish.search` in `sessionStorage` only (`localStorage` and `document.cookie` stay empty); a stored entry is loaded; a change of `q`, `categoryId`, `price` or `sort` resets the page while a page change keeps the rest; `readSearch` returns the same object until a write; listeners are notified and can unsubscribe; `clearSearch` empties the state in memory and in `sessionStorage` and notifies each subscriber once; a throwing `sessionStorage` does not throw to the caller; and `parseStoredSearch` returns the empty state for invalid JSON, a wrong type, a missing field, an unknown enum, an upper-case or malformed id, page 10, a negative or fractional page and a 101-character `q`.

A hydration case (V-12, unit part) server-renders a `useSearchState` reader with `renderToString` (empty text), hydrates it with `hydrateRoot` while `sessionStorage` holds a query, and checks that the stored query appears with no recoverable error and no `console.error`, and that a later write re-renders it.
