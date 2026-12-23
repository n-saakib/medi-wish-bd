# `tests/reports.integration.test.ts`

Source: [`../../tests/reports.integration.test.ts`](../../tests/reports.integration.test.ts)

## Purpose

Checks the report, CSV export, work-queue and Most Sold clients against the running backend. The refusals of a Customer and of a call without a session are rows of [`refusals.integration.test.ts`](refusals.integration.test.ts.md); the other roles, query shapes and figures are the backend's tests.

## Cases covered

All need the `startTestApi` harness (`MEDI_WISH_TEST_SCHEMA`) and are skipped without it.

- `N-50-01, N-50-02 and N-50-03` (180 s): `loadReportSummary` reads Today, 7 days, 30 days and a past week; each raw answer is `no-store` with a request id, has the fixture's keys and passes the strict projection, and the dates are exact. A reversed range is `ApiError('INVALID_REQUEST', 400)`.
- `N-51-01 and N-51-02` (240 s): `downloadReportCsv` of the same four periods: the export headers, the file name of the resolved dates, BOM, the header row and line count of the fixture's `export.csv`, every figure equal to the summary and `generatedAt` inside the call. A reversed range is the same `ApiError`.
- `N-48-01 and N-48-02` (120 s): `loadWorkQueues` accepts the packaged answer: `no-store`, request id, the fixture's shape and the packaged aging boundaries.
- `E2E-49-30 and E2E-49-31` (120 s): the public `mostSoldProducts` and the staff `loadStaffMostSold` accept the packaged answers, with the exact keys of both fixtures, `no-store` and a request id.

The first two cases read one Asia/Dhaka day and fail, asking for a rerun, if the date changes while they run. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md); the CSV reader and the shape checks come from `tests/browser/`.

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). All four cases passed there on 2026-12-24.
