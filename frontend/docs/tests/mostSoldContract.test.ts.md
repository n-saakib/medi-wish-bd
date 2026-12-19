# `tests/mostSoldContract.test.ts`

Source: [`tests/mostSoldContract.test.ts`](../../tests/mostSoldContract.test.ts)

## Purpose

Contract example checks of Ticket 49: [`mostSoldContract.json`](fixtures/mostSoldContract.json.md) is accepted by the public and staff projections, the key orders are the plan's, the public and staff examples agree, and the bounded `400`, `401` and `403` envelopes map to errors.

Written test-first on 2026-12-19; passes with the projections. It mocks `server-only` (as `storefront.test.ts` does), because the public projection lives in the server-only `storefront.ts`.
