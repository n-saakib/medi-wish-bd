# `tests/browser/searchSmoke.spec.ts`

Source: [`../../../tests/browser/searchSmoke.spec.ts`](../../../tests/browser/searchSmoke.spec.ts)

Ticket 19 T7 smoke on the real jar, PostgreSQL and the built Next server.

- **E2E-19-23**: one seeded Product is suggested for its word, Enter opens `/search` with one card, its link opens the Product page with its name as `h1`, and a 1-character API query is rejected. The path must finish within 30 s of wall time.

Tags: `@t19`, `@t19-T7`, `@t19-ui`, `@smoke`. It runs in the cumulative `--grep @smoke` set or alone with `--grep "E2E-19-23"`.

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
