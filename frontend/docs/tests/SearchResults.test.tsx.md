# `tests/SearchResults.test.tsx`

Source: [`tests/SearchResults.test.tsx`](../../tests/SearchResults.test.tsx)

## Purpose

Mounted jsdom coverage for the [`/search` body](../src/storefront/SearchResults.tsx.md) (Ticket 19). `searchProducts`, `next/link` and `next/image` are mocked; fake timers also follow the real clock so [`renderWithSession`](renderWithSession.ts.md) can settle.

- A short query shows only the heading "Search" and the prompt, and sends nothing.
- The heading shows the normalized query, the count says "3 results" or "1 result", and cards keep the API order inside the "Search results" section; no stock or availability wording.
- Each select sends its value and returns to page 0; the category list starts with All categories, which maps back to `null`.
- Previous/Next are buttons, disabled at the edges, send the page and show "Page n of m"; focus moves to `#search-results` after a page turn; `m` is capped at 10 for 500 results.
- While loading, `aria-busy` is set, the status says "Searching…", the old cards stay and the old count is hidden; a new query after an empty answer shows no empty state while it loads; an error shows no earlier count.
- Focus after a page turn is dropped when that page fails (a later Try again does not move focus) or when the query changes first.
- A restored page past the last result returns to page 0 with no empty state.
- No matches show the empty state (markup in the query stays text) linking to `/categories`; a failure shows the alert, and Try again searches again.
