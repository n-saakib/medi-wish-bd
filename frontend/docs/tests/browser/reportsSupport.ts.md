# `tests/browser/reportsSupport.ts`

Source: [`tests/browser/reportsSupport.ts`](../../../tests/browser/reportsSupport.ts)

## Purpose

Ticket 50 browser helpers, not a spec: the report contract and shape check, figure deltas, preset dates, a report API client, `emptyReportDays` for absolute figures on the shared schema, past-dating SQL (`shiftOrderTo`, `moveDeliveredTo`, `collectedOn`, whose `revised` option (Ticket 49) continues an Order readied and revised while Ready and collects the revised total), the English copy, page locators and flows, read capture and settling under a controlled clock, a request counter that also sees aborted calls, tab visibility, injected failures and stubbed bodies that echo the request.

The SQL helpers run only against the run's own test schema and refuse anything else. Unit checks: [`reportsSupport.test.ts`](../reportsSupport.test.ts.md).

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). The Reports page now holds a second `section` (Most Sold), so the `absent` list near line 301 names `Download CSV`, `Collections by method` and `Orders by status` instead of the broader word "Most sold"; the card has its own page object in [`mostSoldSupport.ts`](mostSoldSupport.ts.md).
