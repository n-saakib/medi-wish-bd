# `src/dashboard/DashboardView.tsx`

Source: [source](../../../src/dashboard/DashboardView.tsx).

## Purpose

Client view of `/staff/dashboard` (Ticket 48): the current outstanding work for Admin and Moderator, whenever it was placed. Counts, ages and Delivery load only; no Order, customer or Tracking Number is shown or linked.

## Export

### `DashboardView()`

Uses `useSessionRedirect('staff')` and reads nothing until the session is staff, so a Customer or DeliveryPerson is redirected without a request. The inner view is keyed by the session generation: a `401` ends the session and the figures go with it. Admin and Moderator see the same page.

## Behavior

- Two labelled `grid-5` sections of `.kpi` tiles: **Orders in progress** (Placed, Confirmed, Ready for delivery, Out for delivery, Failed delivery) and **Needs action** (Review, Cash to record, Refunds to review, Refunds to send, Failed messages), in the server's order. Each tile shows the grouped count and, when the queue is aged and not empty, "Oldest {age}" computed as `asOf - oldestSince` by [`ageParts`](../lib/workQueues.ts.md) ("under 1 min", "{m} min", "{h} h", "{d} d {h} h"), never against the device clock. Nine tiles are `next/link` links to `/staff/orders?tab=…`; Out for delivery has no queue tab and is a plain `div`. Review, Failed delivery and Failed messages are `is-alert` while they hold anything: by queue kind, never by age.
- **Waiting time**: a table of the aged queues that hold work, with three age buckets whose headings are built from `agingBoundaryHours` (each boundary in days when a multiple of 24 hours, else in hours: "Under 1 day", "1 to 3 days", "3 days or more"). No late or overdue wording. "Nothing is waiting." when no aged queue has work.
- **Delivery load**: a closed `details` listing each person's Ready and Out counts as plain text, with "Showing the 50 busiest of {total}." only when truncated and an empty sentence when nobody is assigned.
- While the tab is visible the queues are read again every 30 s ([`workQueuesRefreshMs`](../lib/workQueues.ts.md)) from the start of the previous attempt; a hidden tab sends nothing (the first read included) and reads at once, when due, on return, with the freshness dot stale until that read succeeds. **Refresh** restarts the schedule and is disabled with `aria-busy` while a read runs; **Retry** stays enabled during a read. Only the latest started read may change the page.
- "Updated {date and time}" is the `asOf` of the last successful read and is not a live region. A failed refresh keeps the figures and that time, turns the dot stale and shows a polite warning "Couldn't refresh. Showing data from …" with **Retry**; the schedule continues and a success clears it. A failed first load is a focused danger alert with **Retry** and no figures. A `403` clears the figures, stops the reads and shows the access-denied alert.
- A routine read neither moves focus nor remounts a focused tile, and changes no live-region text.

## Design deviations (`staff-dashboard.html`, plan 8.5)

Two rows of five tiles instead of six (adds Confirmed, Out for delivery and Cash to record; Refunds split into review and send); "New orders" is "Placed"; no "unassigned" hint, money row, staff sidebar or "Waiting longest" Order list (a per-queue Waiting time table replaces it); a Delivery load disclosure is added; "Updated" shows date and time; Refresh is a button.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/DashboardView.test.tsx`](../../tests/DashboardView.test.tsx.md) and the Ticket 48 browser specs ([ticket-48-e2e.md](../../ticket-48-e2e.md)).
