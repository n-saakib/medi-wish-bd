# `tests/browser/reportsSupport.ts`

Source: [`tests/browser/reportsSupport.ts`](../../../tests/browser/reportsSupport.ts)

## Purpose

Ticket 50 browser helpers, not a spec: the report contract and shape check, figure deltas, preset dates, a report API client, `emptyReportDays` for absolute figures on the shared schema, past-dating SQL (`shiftOrderTo`, `moveDeliveredTo`, `collectedOn`), the English copy, page locators and flows, read capture and settling under a controlled clock, a request counter that also sees aborted calls, tab visibility, injected failures and stubbed bodies that echo the request.

The SQL helpers run only against the run's own test schema and refuse anything else. Unit checks: [`reportsSupport.test.ts`](../reportsSupport.test.ts.md).
