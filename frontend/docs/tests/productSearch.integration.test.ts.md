# `tests/productSearch.integration.test.ts`

Source: [`../../tests/productSearch.integration.test.ts`](../../tests/productSearch.integration.test.ts)

Fixture-free Ticket 19 client integration against the real backend. It requires `MEDI_WISH_API_URL` and calls the production `searchProducts` with that base URL. Each query is a fresh random word that no Product matches, so the isolated test schema needs no catalog.

- For every price bucket and every sort, an unmatched query returns exactly `{items: [], page: 0, size: 24, totalItems: 0}`. An unknown category on page 9, the last allowed page, returns the same empty shape for page 9.
- A 1-character query, a 101-character query and page 10 each reach the client as an `ApiError` with code `INVALID_REQUEST` and status `400`. The error message never contains the query.
Caller cancellation never reaches the server, so it is covered by the unit tests in [`productSearch.test.ts`](productSearch.test.ts.md) and [`apiErrors.test.ts`](apiErrors.test.ts.md).

The browser harness starts the isolated API for the integration project. Run it with `browser.ps1 -Suite integration -Label <label>`. Ranking, typo and filter cases with real Products are covered by `PublicSearch*IT` and the `@t19` browser specs.
