# `tests/operationalSignals.integration.test.ts`

Source: [source](../../tests/operationalSignals.integration.test.ts).

## Purpose

Ticket 53 **N-53-01**, the frontend part of sanity **S-53-04** (with `npm run probe`): the 53.T3 consumer (`tests/operationalSignals.ts`) against the packaged jar started by [`browser/testApi.ts`](browser/testApi.ts.md), with synthetic Users.

## Behavior

Skipped when `MEDI_WISH_TEST_SCHEMA` is unset, because it uses `grantRole`. A fresh Admin and Moderator are registered and granted their roles, and a fresh Customer is registered (registration grants the Customer role); each read signs in right before it (test access tokens live 10 s). Admin and Moderator may both read diagnostics (owner decision 2026-12-09).

1. The Admin's health read is `ok` with exactly the projected keys (`status`, `operations` and its seven 4.2 keys); `status` is `UP`, `DOWN` or `OUT_OF_SERVICE` and `operations` `UNKNOWN`, `UP` or `DOWN`, because the jar runs the real monitor on a shared instance.
2. The Admin's read of `http.server.requests` is `ok` with only `name` and at least one measurement.
3. The Moderator's health read is `ok` with the same projected keys as step 1.
4. The Customer's health read is `{ state: 'forbidden' }`.
5. No result contains an access token, password or mobile.

Time limit 60 s. Written test-first on 2026-12-09: it fails to load until T3 adds the consumer, and its reads fail until T4 exposes the protected routes.

## Running

From `frontend/`, with the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks), running `npx vitest run --project integration tests/operationalSignals.integration.test.ts tests/health-probe.integration.test.ts && npm run probe`.
