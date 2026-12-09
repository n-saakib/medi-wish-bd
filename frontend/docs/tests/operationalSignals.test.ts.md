# `tests/operationalSignals.test.ts`

Source: [source](../../tests/operationalSignals.test.ts).

## Purpose

Ticket 53 **U-53-F1**: unit tests for the 53.T3 consumer of the staff diagnostics (Admin and Moderator) in `tests/operationalSignals.ts` (`readOperationalHealth`, `readMetric`). Every case injects `fetch`, so no backend runs and the results are deterministic. Routes, body and meter names follow the Ticket 53 implementation plan 4.1–4.3.

## Cases covered

- **Health request and `200`:** one `GET {base}/actuator/health` with `Authorization: Bearer …`, `cache: 'no-store'`, `redirect: 'error'` and an abort signal; an `UP` body becomes `{ state: 'ok', value: { status, operations } }`.
- **`503` is data:** a `DOWN` body with a stalled worker, overdue ages and active alerts is projected like a `200`, not reported as an error; so is a `503` `OUT_OF_SERVICE` body (Spring Boot's other `503` status).
- **`UNKNOWN` before the first check:** an `operations` component without details yields `null` signals and no active alerts.
- **Bounded states:** `401` → `unauthenticated`, `403` → `forbidden`, `500` → `server-error`; a timeout or a failed connection → `unavailable`. No envelope message, request id or error text is copied.
- **Invalid bodies:** non-JSON, a status that disagrees with the HTTP status, no `operations` component, an unknown `operations` status or worker state, a non-list of alerts and an unexpected HTTP status → `invalid-response`.
- **Strict projection:** the result holds only the overall `status` and the seven `operations` keys of 4.2 (other components are dropped); the token, recipient, Tracking Number, SQL, disk path, database name and `groups` never appear in the serialized result.
- **Named meter:** `GET {base}/actuator/metrics/{name}` keeps only `name` and numeric `measurements` (tag values are dropped); a custom gauge answered as `"NaN"` is `ok` with `value: null`; the same bounded states plus `404` → `not-found`; a different name, missing or non-numeric measurements → `invalid-response`.

Written test-first on 2026-12-09, before `tests/operationalSignals.ts` existed.

## Running

From `frontend/`: `npx vitest run --project unit tests/operationalSignals.test.ts`.
