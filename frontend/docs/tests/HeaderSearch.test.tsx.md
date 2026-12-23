# `tests/HeaderSearch.test.tsx`

Source: [`tests/HeaderSearch.test.tsx`](../../tests/HeaderSearch.test.tsx)

## Purpose

Mounted jsdom coverage for the [header search box](../src/storefront/HeaderSearch.tsx.md) (Ticket 19). `next/navigation` (`usePathname`, `useRouter`) and `searchProducts` are mocked; fake timers also follow the real clock so [`renderWithSession`](renderWithSession.ts.md) can settle.

- Before typing, the form has `role="search"` and no `action`/`method`; the input is a labelled, collapsed combobox with `maxLength` 100; the submit button is named "Search"; no list is shown.
- Typing writes the store and sends the default request; the list shows at most five options (name, meta, price) plus "See all results", and only that row for no matches.
- "Searching…" is announced through a polite live region while a request is pending and cleared after it; the header has no `role="status"` element, so a page's own status stays unique.
- `aria-expanded`, `aria-controls` and `aria-activedescendant` follow the state; ArrowDown/ArrowUp wrap.
- Enter on an option and a mouse choice push `/products/{id}`; Enter with no active option, the submit button and the last row push exactly `/search`.
- Escape closes the list, keeps the text and prevents the default; ArrowDown reopens; blur closes.
- On `/search` no request is sent, no list is shown, and Enter and submit push nothing.
- A stored query sends nothing until the input is focused, then one request after 250 ms.
- A non-primary mouse button on an option does nothing; Enter during IME composition is ignored.
- A Product name with markup is text. Every push is checked as an exact URL, so the typed text never enters one.
