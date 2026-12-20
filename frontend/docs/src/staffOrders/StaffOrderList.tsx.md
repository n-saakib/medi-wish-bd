# `src/staffOrders/StaffOrderList.tsx`

Source: [`src/staffOrders/StaffOrderList.tsx`](../../../src/staffOrders/StaffOrderList.tsx)

## Purpose and behavior

`StaffOrderList()` is the `/staff/orders` body (Ticket 34 plan §7.1, `agent-docs/ui-design/staff-orders.html`) for Admins and Moderators, read through [`loadStaffOrderPage`](../lib/staffOrders.ts.md). Guarded by `useSessionRedirect('staff')`; the queue is keyed by session generation.

- `h1` "Orders" and a `pill-tabs` group of **Placed**, **Confirmed** and **All** buttons with `aria-pressed`. The tab and page live only in component state (D16): a reload opens Placed page 1 and the URL has no query. A tab change clears the rows and reads page 1 (pressing the current tab reads it again).
- Rows: one table with an sr-only caption per tab and the columns Order (the Tracking Number as the row's only link, to `/staff/orders/{id}`, with the placed time under it), Type, Status chip, Review chip, Payment ("COD") and Total.
- Pager (whenever Orders exist): "Showing {start}–{end} of {total}" in a polite live region (or "No orders on this page." past the end) and Previous/Next, disabled at the ends. A page turn keeps the rows and pager mounted (`usePagerFocus`).
- Empty: one per-tab sentence; no table or pager. Loading: a status line. Failure: a focused danger alert and **Try again**, which focuses the heading and reads the same tab and page again; no rows or empty state.
- Only the answer for the last request is shown.

## Design deviations

No per-row "Open" button and no separate Placed column: the Tracking Number is the one link and the placed time sits under it. Payment shows "COD", as in the design's table.

## Ticket 35

The pill tabs are Placed, Review, Confirmed, Ready, Failed delivery, Cash to record, **Refunds**, Failed messages and All. Refunds reads `?refund=PENDING`, shows the caption "Orders with a refund request to review, longest-waiting request first" and, when empty, "No refund requests are waiting for a decision." (worded for Ticket 35 in the style of Cash to record; the wording lives in `staffOrders.caption.REFUNDS` and `staffOrders.empty.REFUNDS`).

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx.md) (U-F2); browser specs `staffOrders*.spec.ts` ([ticket-34-e2e.md](../../ticket-34-e2e.md)).

## Ticket 37

The tabs are **Placed**, **Review**, **Confirmed**, **All**. Review lists pending, not-cancelled Orders oldest first ("Orders waiting for review, oldest first"; empty: "No orders waiting for review."). Status and review chips use `statusChipClass`/`reviewChipClass` (Cancelled and Rejected red, Approved green, Review pending amber), each with its text so status is never shown by colour alone.

## Ticket 40

Tabs are Placed, Review, Confirmed, **Ready** (`READY_FOR_DELIVERY`, caption "Orders ready for delivery, newest first", empty "No orders ready for delivery.") and All. Ready and Out for delivery chips use `chip-brand`.

## Ticket 41

A **Failed delivery** tab (`FAILED_DELIVERY`) sits after **Ready** (before Ticket 42's **Cash to record**, Ticket 52's **Failed messages** and **All**); caption "Orders whose delivery failed, oldest order first", empty "No failed deliveries.". Failed delivery and Cancelled chips are `chip-danger`, Delivered `chip-success`, Returned plain.

## Ticket 52

The tab row is Placed, Review, Confirmed, Ready, Failed delivery, **Failed messages**, All. Failed messages reads `?messages=FAILED&page=` (caption "Orders with a customer message to follow up, newest first"; empty "No failed customer messages."). Rows, pager, loading and failure with Try again are the other tabs'.

## Ticket 42

The tab list gains **Cash to record** between Failed delivery and Failed messages, so the row is Placed, Review, Confirmed, Ready, Failed delivery, Cash to record, Failed messages, All. It reads `?collection=DUE&page={page}` ("Delivered orders with no cash collection recorded, oldest order first"; empty: "No delivered orders are waiting for a cash record."). Verified by [`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx.md) (U-F4).
## Ticket 38

The Review cell shows no chip for a Cancelled Order whose review state is Pending (D16).

## Ticket 36

The tab **Refunds to send** follows Refunds. It reads `?refund=APPROVED`, shows the caption "Orders with an approved refund not yet recorded, oldest approval first" and, when empty, "No approved refunds are waiting to be recorded."; any status is accepted. Verified by [`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx.md).

## Ticket 43

Plan section 10.1 (C13). A row whose item has `cancellationRequested` shows the warning chip **Cancel requested** after the status chip in the Status cell. Verified by [`StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx.md) (U-F3).

## Ticket 48

Plan D16. `StaffOrderList({ initialFilter })` takes the tab the Dashboard's `/staff/orders?tab=…` link named (`PLACED` by default). `Queue` starts on it only while `useSearchParams().has('tab')` is true; the hook, not `window.location`, is read because it already reports the new address when a `next/link` navigation first renders the queue. The first tab change replaces the address with the bare `/staff/orders` (`window.history.replaceState`), so a later remount or reload starts on Placed and the address never names another tab. Verified by [`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx.md) (U-F4).
