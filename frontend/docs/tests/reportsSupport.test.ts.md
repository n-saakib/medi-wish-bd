# `tests/reportsSupport.test.ts`

Source: [`tests/reportsSupport.test.ts`](../../tests/reportsSupport.test.ts)

## Purpose

U-50-F5: unit checks of [`browser/reportsSupport.ts`](browser/reportsSupport.ts.md) with no server: route and query forms, preset dates, copy templates, money and deltas, the report shape check, the past-dating SQL (with `psql` mocked), `emptyReportDays`, the answered-read counter, the request counter and the synthetic bodies. These pass before the feature exists.

U-51-F5: the Ticket 51 export helpers: the contract fixture (`export` key with BOM, CRLF and a negative net, `errors.internal`), `parseReportCsv` (every layout change is refused), `expectReportCsv` (figures, net sign and the time rule with 1 s skew), `expectExportHeaders`, `isReportExport`, `captureExports`, `countReportExports`, `downloadReport`, `noDownload` (the count is read only after the fixed signal), `failExports` and `expectNoneOf`, with fake pages and no server.
