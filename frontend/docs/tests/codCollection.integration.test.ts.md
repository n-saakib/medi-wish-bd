# `tests/codCollection.integration.test.ts`

Source: [source](../../tests/codCollection.integration.test.ts).

## Purpose

Ticket 42 **N-42-01** ([`ticket-42-e2e.md`](../ticket-42-e2e.md)), sanity failure path: the collection route against a running backend at `MEDI_WISH_API_URL` in plain Node with synthetic users and products. Plain `fetch` with a Bearer token (`src/lib` has no collection client before T4). Each case has a `120_000` ms timeout.

## Behavior

1. **Refusals, always run.** A record on a random Order id without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` (the positive control; before the route is exempted from CSRF it answers `403`); a fresh Customer gets `403 ACCESS_DENIED`.
2. **Staff-only record, needs the harness** (skipped without `MEDI_WISH_TEST_SCHEMA`). A Moderator confirms a plain Order and marks it ready for D1, who picks it up and delivers it: D1's record with the four-key body is `403`; the Moderator's record at the current version, with `collectedAt` the Delivered minute from the staff history (never before the pickup minute or after now), answers `200` with the payment `COLLECTED`, the amount equal to the total and one entry, at the next version; a replay is `409 STALE_UPDATE` with the version unchanged.

The harness-free half sends the current minute: its 401 and 403 are decided before the body is validated. Amount checks are booleans, so a failure prints no amount.

Written test-first on 2026-12-10; not yet run against a server.

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/codCollection.integration.test.ts`.
