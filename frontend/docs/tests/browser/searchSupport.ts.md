# `tests/browser/searchSupport.ts`

Source: [`../../../tests/browser/searchSupport.ts`](../../../tests/browser/searchSupport.ts)

Shared Ticket 19 browser-test contract, built on the Ticket 17 storefront and catalog helpers.

- **Constants and types:** `searchRoute` (`/api/products/search`), `searchStorageKey` (`mediwish.search`), and the request, page and stored-search types. `defaultSearch(q, changes)` is the default body.
- **Copy:** `searchCopy` holds the English `search` messages the tests match (labels, states, filter and sort options, the quoted heading, the result count); `copyText` matches either apostrophe.
- **Words:** `word()` makes a random 10-letter word; `typo(text)` changes the fifth letter (to `x`, or `z` when it already is `x`).
- **Guards:** the internal page check behind `searchApi` checks the public JSON headers, exact keys, size 24, the page, a consistent total, at most 24 public cards and unique ids. `expectSearchRejected` requires `400 INVALID_REQUEST` with exactly `code`, `message` and a `requestId` equal to the header, `no-store`, no cookie, a short body, and no given secret in the body or headers; failure messages never print the body.
- **API client and fixtures:** `searchApi(http)` sends raw or validated searches and returns names or ids. `seedSearchProduct` creates one active, priced Medicine through the staff routes. `seedSearchCatalog` inserts filler Medicines by SQL into the run schema only (E2E-19-26), after validating the mark, a lower-case category UUID and the count, and returns the category's Product count; the SQL insert bypasses the API, so it then calls Ticket 20's `bumpCatalogVersion` (a no-op before the `catalog_version` table exists).
- **Page helpers:** `searchUi(page)` gives role-based locators for the header form, combobox, listbox, options, results region, cards, selects, pager and states. `openSearch` asserts the header box is visible before the document status. `typeQuery` retypes the input key by key. `searchResponse` and `searchResponseWhere` wait for a search response by body, `recordSearches` records POSTs, `holdSearch` holds one query's request until released, `failSearch` fails the next POSTs (optionally only for one query), `storedSearch` reads the session entry, and `settle` waits two animation frames.
- **Assertions:** `expectTallTargets` (44 px), `hasFocusRing`, `suggestionPattern` (name, then generic · Sale Unit), `expectExactPath` and `selectedLabel`.

Written test-first on 2026-12-01; the [unit test](../searchSupport.test.ts.md) covers only `word()` and `typo()`. See the [Ticket 19 E2E report](../../ticket-19-e2e.md).
