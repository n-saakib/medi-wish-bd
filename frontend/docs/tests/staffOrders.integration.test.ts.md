# `tests/staffOrders.integration.test.ts`

Source: [source](../../tests/staffOrders.integration.test.ts).

## Purpose

Ticket 34 **N-34-01** ([`ticket-34-e2e.md`](../ticket-34-e2e.md)): the staff Order routes against a running backend at `MEDI_WISH_API_URL` in plain Node, with synthetic Users, Category and Product. It uses plain `fetch` with a Bearer token, because `src/lib` has no staff Order client before T3.

## Behavior

1. **Refusals, always run.** A fresh Customer's queue read answers the bounded `403 ACCESS_DENIED` (exactly `code`, `message`, `requestId` equal to `X-Request-ID`, `no-store`); then `GET /api/staff/orders?status=PLACED&page=0` without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED`. The `403` is the positive control: before the routes exist the catch-all `denyAll` answers `401` to both.
2. **Find, confirm and re-read, needs the test API harness** (skipped when `MEDI_WISH_TEST_SCHEMA` is unset, because it uses `grantRole`). A fresh Customer without an email places an account Order (so no notification is written); a Moderator pages the Placed tab until it appears, reads the detail (`PLACED`, `ACCOUNT`, version 0), confirms with `{"version": 0}` (`200`, `CONFIRMED`, version 1), re-reads it with history `PLACED`, `CONFIRMED` naming the Moderator, and a second confirm with version 0 answers the bounded `409 STALE_UPDATE`. A fresh sign-in precedes each phase (10 s access tokens).

Written test-first on 2026-12-08: both cases fail until T4 wires the routes (the Customer read answers the catch-all `401`, plan V1).

## Running

From `frontend/`, use the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks) with `tests/staffOrders.integration.test.ts`.
