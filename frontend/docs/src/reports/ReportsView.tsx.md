# `src/reports/ReportsView.tsx`

Source: [source](../../../src/reports/ReportsView.tsx).

## Purpose

Client view of `/staff/reports` (Ticket 50): Orders placed, Original order value, Collected payments, Completed refunds and Net collections for Today, the last 7 or 30 days, or an inclusive Custom range of Asia/Dhaka dates. Aggregates only; no link. Ticket 51 adds **Download CSV** and its hint under the totals. The Most Sold card (Ticket 49) follows the totals and is the page's one table.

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

## Download CSV (Ticket 51)

- **Download CSV** (primary, `download` icon) follows Refresh in the page head. It is always visible and disabled while no totals are shown (first load, after a period change until the read answers, after a `403`, `400` or first-load failure) and while a download runs (`aria-busy`; a ref blocks a second press before React re-renders; focus returns to it when the download ends if it had focus).
- It sends the applied query (the preset name or the Custom range last Shown, never unsubmitted dates) through [`downloadReportCsv`](../lib/reports.ts.md) and saves the file with [`saveFile`](../lib/catalogExport.ts.md). A late answer is saved under its own file name and leaves the totals alone; after unmount nothing is set and a `403` starts no read (a read after unmount would start a polling loop nothing clears). The file is a fresh read, so its own "data as-of" time says whether data changed since the screen's last refresh; the download does not update the screen or restart the schedule.
- Its state is separate from the read: a failure (400, 500, network, wrong content type) shows its own danger alert "Couldn't download the CSV. Try again." with focus, directly below the refresh-failure block and above the totals, so it coexists with the refresh warning; the button is the retry. The alert is cleared when the next download starts, so a repeated failure mounts it and takes focus again, by a period change, and by a read that clears the totals (`403` or `400`). A download that fails after the period changed still shows its alert; if the focus was on the button when the period changed, it is not restored (the button is disabled until the new totals arrive; accepted). A `403` starts the existing read, which clears the totals and shows access denied; a `401` ends the session as before.
- A hint under the totals says the CSV lists the period, Asia/Dhaka timezone, when the file was generated and the data as-of time.

## Design deviations (`staff-reports.html`, plan 8.5)

The Ticket 51 hint drops the design's "values starting with = + − @ are escaped" clause (numbers are deliberately not escaped and it is not user-facing) and says "data as-of time" to match the screen. No Collections by method, weekly chart or Orders by status. Dates appear only under Custom, with Show, in a `.catalog-filters.report-range` row: compact inputs with Show lined up with them on wide screens, full-width From and To with Show below on a phone. Amounts are full, with paisa. "Data as of" shows date and time. Error and negative-net states follow `staff-dashboard.html`.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/ReportsView.test.tsx`](../../tests/ReportsView.test.tsx.md) and the Ticket 50 browser specs ([ticket-50-e2e.md](../../ticket-50-e2e.md)).

## Ticket 49 Most Sold card

The view renders [`MostSoldCard`](MostSoldCard.tsx.md) below the totals. The card reads `GET /api/staff/most-sold` once when the Report mounts (so once per session generation) and by its own Retry; the 240 s refresh, **Refresh**, the period and a custom range never read it, and its alerts are inside the card and take no focus, so the Report's own alerts keep it. A failed or denied card read does not change the totals, and the card renders even if the summary read fails. This replaces the Most Sold omission under "Design deviations".
