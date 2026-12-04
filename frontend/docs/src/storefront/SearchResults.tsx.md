# `src/storefront/SearchResults.tsx`

Source: [`src/storefront/SearchResults.tsx`](../../../src/storefront/SearchResults.tsx)

## Purpose and behavior

Client body of `/search` (Ticket 19, S3, S4 and P22). It reads the shared [search store](searchState.ts.md) and runs [`useProductSearch`](useProductSearch.ts.md) with it, so the grid updates live as the header text, a filter, the sort or the page changes. It never reads or writes the URL.

- Fewer than 2 characters: the heading "Search" and the prompt only.
- Otherwise the heading `“{query}”` (normalized text, rendered as React text), the count "N result(s)" only for a settled answer (hidden while loading and on error), and three labelled native selects: Category (All categories plus the listable categories from the server), Price range (four buckets) and Sort by (three orders). A change resets the page to 0.
- A `role="status"` line says "Searching…" while loading. The results are a `<section id="search-results" aria-label="Search results" tabIndex={-1}>` with `aria-busy` while loading; the previous cards stay visible.
- Inside it: an alert "Search couldn’t load" with Try again on error; the empty state "No results for “{query}”" linking to `/categories` only when the settled answer has no matches (never for a query still loading); otherwise the Ticket 17 [`ProductCard`](ProductCard.tsx.md) grid in API order.
- With more than one page, a `nav` "Pagination" holds Previous and Next **buttons** (disabled at the edges) and "Page n of m", with `m` capped at 10. After a page turn, focus moves to the results section once that exact search (query, filters, sort and the new page) arrives; the target is dropped if that page fails or the search changes first.
- A restored page past the last result (empty items, a positive total, page above 0) returns to page 0 instead of showing an empty page.

No stock or availability wording is shown. Since Ticket 23 each card carries the **Add** control through `ProductCard`.

## Verification

[`SearchResults.test.tsx`](../../tests/SearchResults.test.tsx.md); browser specs [`searchPages.spec.ts`](../../tests/browser/searchPages.spec.ts.md) and [`searchA11y.spec.ts`](../../tests/browser/searchA11y.spec.ts.md).
