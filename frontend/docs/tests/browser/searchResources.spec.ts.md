# `tests/browser/searchResources.spec.ts`

Source: [`../../../tests/browser/searchResources.spec.ts`](../../../tests/browser/searchResources.spec.ts)

Ticket 19 T7 resource and relevance tests (I1) with 500 Products in one category: 480 fillers inserted by `seedSearchCatalog` into the run schema and 20 probes through the staff API.

- **E2E-19-26** (API) exact, prefix, typo, brand and generic queries return the probe Products in the stable expected order, and a fresh word returns nothing. (UI) suggestions follow the API order for each query and the results page equals the API list. (API) a full page for a query matching all 480 fillers is under 256 KiB, page 9 is full, page 10 is rejected, and ten short queries each answer `200` in under 5 s (a hang bound, not a latency target); the timings are attached by query number, without the query text.

Tags: `@t19`, `@t19-T7`, `@resources`, plus `@t19-api` (tests 1 and 3) or `@t19-ui` (test 2).

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
