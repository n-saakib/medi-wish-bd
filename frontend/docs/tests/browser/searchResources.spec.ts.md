# `tests/browser/searchResources.spec.ts`

Source: [`../../../tests/browser/searchResources.spec.ts`](../../../tests/browser/searchResources.spec.ts)

Ticket 19 T7 browser half of I1 with 500 Products in one category: 480 fillers inserted by `seedSearchCatalog` into the run schema and 20 probes through the staff API.

- **E2E-19-26** (`@t19-ui`) for an exact, a typo, a brand and a generic query, the suggestions follow the API order, and Enter opens `/search` with the same list as the API.

API relevance, the 256 KiB page bound and the short-query timings on a catalog of the same size are proven by the backend `PublicSearchRelevanceIT` and `PublicSearchQueriesIT`.

Tags: `@t19`, `@t19-T7`, `@t19-ui`, `@resources` (1 test per project).

Written test-first on 2026-12-01; the implementation is now present, and current results are in the [Ticket 19 E2E report](../../ticket-19-e2e.md).
