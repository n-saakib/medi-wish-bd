# `tests/browser/reportsSupport.ts`

Source: [`tests/browser/reportsSupport.ts`](../../../tests/browser/reportsSupport.ts)

## Purpose

Ticket 50 browser helpers, not a spec: the report contract and shape check, figure deltas, preset dates, a report API client, `emptyReportDays` for absolute figures on the shared schema, past-dating SQL (`shiftOrderTo`, `moveDeliveredTo`, `collectedOn`), the English copy, page locators and flows, read capture and settling under a controlled clock, a request counter that also sees aborted calls, tab visibility, injected failures and stubbed bodies that echo the request.

The SQL helpers run only against the run's own test schema and refuse anything else. Unit checks: [`reportsSupport.test.ts`](../reportsSupport.test.ts.md).

Ticket 51 adds the export route, `reportCsvHeader` and `ReportCsvRow`, the strict one-row reader `parseReportCsv`, `expectReportCsv` (a row equals the JSON summary, with the time window rule) and `expectExportHeaders`, `exportApi`, `isReportExport`, `captureExports`, `countReportExports` (logical exports: status other than `401`), `downloadReport`, `noDownload`, `failExports` (a `500` or an abort of the next export; the `500` body carries the real message `The request could not be completed.`, as does `failReads`), `expectNoneOf`, the `reportUi.download` and `reportUi.downloadAlert` locators and the `reportCopy.download` and `downloadFailed` strings. `reportCopy.absent` no longer lists `Download CSV`. A download outcome is asserted only through `downloadAlert`, because `alert` and `awaitReportSettled` treat any `role="alert"` as the read's own.
