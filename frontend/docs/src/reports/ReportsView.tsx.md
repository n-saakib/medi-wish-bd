# `src/reports/ReportsView.tsx`

Source: [source](../../../src/reports/ReportsView.tsx).

## Purpose

Client view of `/staff/reports` (Ticket 50): Orders placed, Original order value, Collected payments, Completed refunds and Net collections for Today, the last 7 or 30 days, or an inclusive Custom range of Asia/Dhaka dates. Aggregates only; no link or export. The Most Sold card (Ticket 49) is the page's one table.

## Export

### `ReportsView()`

Uses `useSessionRedirect('staff')` and reads nothing until the session is staff, so a Customer or DeliveryPerson is redirected without a report request. The inner view is keyed by the session generation: a `401` ends the session and the totals go with it.

## Behavior

- Default Last 30 days. A preset sends its name and the server resolves and echoes the dates. Another preset, or **Show** with a valid range (also the range already shown), clears the totals and loads. Pressing the current preset only closes the Custom form.
- **Custom** only opens the form, prefilled from the echoed range. [`customRangeProblem`](../lib/reports.ts.md) checks it against the browser's Dhaka date; the date inputs' `max` is that date as of the current render. An invalid value shows one error linked to the field at fault, focuses it and sends nothing. The server stays authoritative.
- While the tab is visible the period is read again 240 s after the previous attempt began. A hidden tab sends nothing (the first read included) and reads on return, at once when due. **Refresh** restarts the schedule and is disabled with `aria-busy` while a read runs; it takes focus back if the disabled state dropped it. **Retry** focuses Refresh at once on a first load; after a failed refresh it keeps focus while the read runs, and Refresh takes it when the read ends and Retry is gone. Only the latest read may change the page.
- **Data as of** is the `asOf` of the last successful read. A failed refresh keeps the totals and that time, turns the dot stale and shows a polite warning with **Retry**; the schedule continues. A failed first load is a focused alert with **Retry**.
- A server `400` ("Check the dates and try again.") and a `403` (access denied) clear the totals and stop the scheduled reads.
- A negative net shows a U+2212 minus and says it is not a loss figure.

## Design deviations (`staff-reports.html`, plan 8.5)

No Download CSV (Ticket 51), Collections by method, weekly chart, Orders by status. Dates appear only under Custom, with Show, in a `.catalog-filters.report-range` row: compact inputs with Show lined up with them on wide screens, full-width From and To with Show below on a phone. Amounts are full, with paisa. "Data as of" shows date and time. Error and negative-net states follow `staff-dashboard.html`.

## Verification

[`tests/ReportsView.test.tsx`](../../tests/ReportsView.test.tsx.md) and the Ticket 50 browser specs ([ticket-50-e2e.md](../../ticket-50-e2e.md)).

## Ticket 49 Most Sold card

The view renders [`MostSoldCard`](MostSoldCard.tsx.md) below the totals. The card reads `GET /api/staff/most-sold` once when the Report mounts (so once per session generation) and by its own Retry; the 240 s refresh, **Refresh**, the period and a custom range never read it, and its alerts are inside the card and take no focus, so the Report's own alerts keep it. A failed or denied card read does not change the totals, and the card renders even if the summary read fails. This replaces the Most Sold omission under "Design deviations".
