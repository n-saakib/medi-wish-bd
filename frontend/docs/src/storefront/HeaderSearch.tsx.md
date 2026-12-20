# `src/storefront/HeaderSearch.tsx`

Source: [`src/storefront/HeaderSearch.tsx`](../../../src/storefront/HeaderSearch.tsx)

## Purpose and behavior

The store header's search box (Ticket 19, S3 and P23), rendered by [`SiteHeader`](../shell/SiteHeader.tsx.md) between the logo and the account link. It is one `<form role="search">` with no `action` or `method`, a visually hidden label "Search products", an `input` with combobox ARIA (`aria-autocomplete="list"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`), a 44 px icon submit button named "Search", and a listbox "Suggestions".

- Typing writes the raw text to the [search store](searchState.ts.md). Off `/search` and only while the input has focus, [`useProductSearch`](useProductSearch.ts.md) sends the default request (no category, any price, best match, page 0). A stored query is therefore not sent on page load or navigation, only once the Customer focuses the box. On `/search` it sends nothing, because the results page shows the results.
- The list is open while the input has focus, the answer is ready and the user has not closed it. It shows up to five Products (name; generic name · Sale Unit, or the Sale Unit alone; current price) and a last "See all results" row, also when nothing matches.
- ArrowDown/ArrowUp move the active row with wrapping (ArrowDown reopens a closed list); Enter opens the active Product at `/products/{id}`, otherwise `/search`; the submit button and "See all results" open `/search`. On `/search` itself, Enter and submit push nothing, so no duplicate history entry is made. Choosing closes the list. Keys pressed while an input method is composing (`isComposing`) are ignored. Escape closes it and keeps the text (its default is prevented, so the browser does not clear the search input). A mouse choice uses `mousedown` with the primary button only, so focus stays until the navigation; other buttons do nothing.
- No pushed URL ever carries the text. Catalog text is React text; there is no highlighting.
- A visually hidden polite live region (`aria-live="polite"`, no `role="status"`) says "Searching…" while loading. It is not a `status` role because the header is on every store page, and those pages own the one `status` element that their tests and assistive technology find (the Ticket 4 layout matrix failed when the header added a second one).

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`HeaderSearch.test.tsx`](../../tests/HeaderSearch.test.tsx.md); browser specs [`searchPages.spec.ts`](../../tests/browser/searchPages.spec.ts.md), [`searchRegression.spec.ts`](../../tests/browser/searchRegression.spec.ts.md) and [`searchA11y.spec.ts`](../../tests/browser/searchA11y.spec.ts.md).
