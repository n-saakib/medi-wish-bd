# `tests/reports.test.ts`

Source: [`tests/reports.test.ts`](../../tests/reports.test.ts)

## Purpose

U-50-F1 and U-50-F2: the planned `src/lib/reports.ts` client with an injected session and no server. Covers the preset and custom query strings, one `GET /api/staff/reports/summary` per read, the exact body projection (any key order, 11-digit amounts, signed net), refusal of malformed bodies and of an answer whose echo differs from the request, bounded errors that never read the API message, `customRangeProblem` (choose, order, future, length; 366 days inclusive across a leap day), `refreshDelay` and `formatSignedTaka` with U+2212.

Written test-first on 2026-12-16; passes with the implemented client.

Ticket 51 U-51-F1: `reportExportPath` for presets and Custom; `downloadReportCsv` resolves the blob (BOM kept) and the server file name for `text/csv; charset=UTF-8` with one `GET` and no `Accept`, falls back for a missing, path-like or odd name, refuses a `200` that is JSON as `INVALID_RESPONSE`, maps the 403 example to the bounded `ApiError` and maps a body that cannot be read (`blob()` rejects) to `REQUEST_FAILED`, once.

## Ticket 65

U-F6 (test-first, 2026-12-20): `formatSignedTaka(..., locale)` renders `bn` with Bengali digits and the U+2212 minus.

Ticket 69: the contract examples of the deleted `reportsContract.test.ts` are read here. Plain-object and exact-key refusals belong to `keys` in [`addresses.test.ts`](addresses.test.ts.md), whole-number counts to [`mostSold.test.ts`](mostSold.test.ts.md), and the Bangla grouping rules to [`catalog.test.ts`](catalog.test.ts.md).
