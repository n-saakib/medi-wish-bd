# `tests/cancellation.integration.test.ts`

Source: [`../../tests/cancellation.integration.test.ts`](../../tests/cancellation.integration.test.ts)

**N-38-01**, Ticket 38's Node Sanity failure path against the real API in plain `fetch`. Harness-free: a customer cancel of a random Order id without a Bearer token is the bounded `401`, and a cutoff `PUT` by a fresh Customer is the bounded `403`. Under the harness (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`): a fresh Customer K places a plain Order; another Customer's cancel is `404`; K's cancel is `200` `CANCELLED` with option `NONE` and no `version`; a replay is `409 STALE_UPDATE`. The stored version is read with `psql` and `checkedTarget` from `browser/testApi.ts` (no `@playwright/test` import). Timeout 120 s. Written test-first on 2026-12-13.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/cancellation.integration.test.ts`.
