# `tests/deliveryOutcomes.integration.test.ts`

Source: [source](../../tests/deliveryOutcomes.integration.test.ts).

## Purpose

Ticket 41 **N-41-01** ([`ticket-41-e2e.md`](../ticket-41-e2e.md)), sanity failure path: the delivered route against a running backend at `MEDI_WISH_API_URL` in plain Node with synthetic users and products. Plain `fetch` with a Bearer token (`src/lib` has no outcome client before T3). Each case has a `120_000` ms timeout.

## Behavior

1. **Refusals, always run.** A `delivered` of a random Order id without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` (the positive control; before the route exists CSRF answers `403`); a fresh Customer gets `403 ACCESS_DENIED`.
2. **Assignee-only Delivered, needs the harness** (skipped without `MEDI_WISH_TEST_SCHEMA`). A Moderator confirms a plain Order and marks it ready for D1, who picks it up: D2's `delivered` is `404`; D1's `delivered` at the current version answers `200 DELIVERED` at the next version; a replay is `409 STALE_UPDATE` with the version unchanged.

Written test-first on 2026-12-10.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/deliveryOutcomes.integration.test.ts`.
