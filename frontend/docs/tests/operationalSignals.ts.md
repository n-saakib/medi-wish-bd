# `tests/operationalSignals.ts`

Source: [source](../../tests/operationalSignals.ts).

## Purpose

Ticket 53.T3: the Node consumer of the staff (Admin and Moderator) diagnostics, used by the U-53-F1 units and the N-53-01 integration test. It lives in the test tree; the public `src/lib/health.ts` and `tools/health-probe.ts` stay public-only and unchanged.

## Exports

- `readOperationalHealth(baseUrl, token, options?)` — `GET {base}/actuator/health`. A `200` `UP` or a `503` `DOWN`/`OUT_OF_SERVICE` body is data and becomes `{ state: 'ok', value: { status, operations } }`, where `operations` holds only the seven keys of plan 4.2 (`status`, `checkedAt`, `worker`, `lastPassAt`, `oldestOverdue`, `recentlyExhausted`, `activeAlerts`). An `UNKNOWN` component without details yields `null` signals and no alerts.
- `readMetric(baseUrl, token, name, options?)` — `GET {base}/actuator/metrics/{name}`; keeps only `name` and numeric `measurements` (tags, description and unit are dropped). A measurement reported as the string `"NaN"` (Actuator's Jackson writes a `NaN` double that way; the custom heartbeat, oldest-pending and recent-exhausted gauges are `NaN` while the worker is disabled or before its first pass or the first check) becomes `value: null`, meaning no value yet.
- Types `SignalResult`, `SignalError`, `OperationalHealth`, `Operations`, `OldestOverdue`, `Metric`.

## Behavior

Each read sends one `GET` with `Authorization: Bearer <token>`, `cache: 'no-store'`, `redirect: 'error'` and a timeout signal (default 3 s, `timeoutMs` to change; `fetch` is injectable), like `probeHealth`. `401` → `unauthenticated`, `403` → `forbidden`, `500` → `server-error`, `404` (metrics only) → `not-found`; a timeout or failed connection → `unavailable`; non-JSON, a status that disagrees with the HTTP status, a missing `operations` component, an unknown status or worker state, a non-list of alerts, a different meter name, non-numeric measurements other than `"NaN"` or any other HTTP status → `invalid-response`. Results never carry the token, error envelopes, error messages or fields outside the projection, and nothing is logged.
