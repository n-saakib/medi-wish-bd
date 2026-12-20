# `src/lib/reports.ts`

Source: [source](../../../src/lib/reports.ts).

## Purpose

The Ticket 50 dated report boundary: `GET /api/staff/reports/summary` through the session's `authenticatedFetch`. The answer is untrusted and projected strictly; nothing is logged or stored.

## Interface

- Types `ReportPreset`, `ReportQuery` (`{ period }` or `{ from, to }`), `ReportSummary`, `ReportRangeProblem`.
- `loadReportSummary(session, query)`: accepts only a `200` that passes the projection and echoes the request (preset name, or `CUSTOM` with the same dates); otherwise `INVALID_RESPONSE`. Failures keep only code and status. No retry of its own.
- `projectReportSummary(body)`: exactly the ten contract keys; a known period; real dates with `from` not after `to`; `Asia/Dhaka`; a UTC `asOf` with 0, 3, 6 or 9 fraction digits; a non-negative integer count; two-decimal amounts of at most 11 whole digits; net equal to collected minus refunded in exact minor units, never `-0.00`. Otherwise `undefined`.
- `reportQueryString(query)`: the query without `?`.
- `customRangeProblem(from, to, today)`: `choose`, `order`, `future`, `length` (more than 366 days, both ends counted) or null.
- `refreshDelay(startedAt, now, interval)`: time left until the next read, between 0 and `interval`.
- `reportRefreshMs` (240 000) keeps a visible report within the five-minute target.
- `formatSignedTaka(amount, symbol)`: [`formatTaka`](catalog.ts.md) with a U+2212 minus before a negative amount.

## Verification

[`tests/reports.test.ts`](../../tests/reports.test.ts.md), [`tests/reportsContract.test.ts`](../../tests/reportsContract.test.ts.md) and [`tests/reports.integration.test.ts`](../../tests/reports.integration.test.ts.md) (real API).

## Ticket 48

`asOfPattern` (the UTC instant with 0, 3, 6 or 9 fraction digits) is exported so that [`workQueues.ts`](workQueues.ts.md) checks `asOf` and `oldestSince` the same way.

## Ticket 51

- `reportExportPath(query)`: `/api/staff/reports/summary/export?` plus `reportQueryString(query)`; only the applied period, never other keys.
- `downloadReportCsv(session, query)`: one `GET` of that path through `authenticatedFetch` (no `Accept` header, never retried). A non-`ok` answer is the bounded `ApiError`; a `200` whose media type is not `text/csv` is `INVALID_RESPONSE`; a failed blob read is `REQUEST_FAILED`. It returns `{ blob, fileName }`, the name taken from `Content-Disposition` only when it matches `medi-wish-report-YYYYMMDD-YYYYMMDD.csv`, otherwise `medi-wish-report.csv`. The file's own dates are authoritative (the server resolves a preset itself). [`saveFile`](catalogExport.ts.md) saves it.

## Ticket 65

`formatSignedTaka(amount, symbol, locale = 'en')` passes the locale to `formatTaka` and keeps the U+2212 minus before the symbol (`−৳১৬.০০` in `bn`).
