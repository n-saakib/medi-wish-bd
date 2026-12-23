# `tests/StaffOrderList.test.tsx`

Source: [`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx)

## Purpose

Tickets 34 U-F2, 35, 36, 37, 38, 40, 41, 42, 43, 48 and 52: [`StaffOrderList`](../src/staffOrders/StaffOrderList.tsx.md) through the session provider with a restored Admin session and a recording queue server.

## Covers

- The Placed page 1 opening: query, `aria-pressed`, caption, column names, one Tracking Number link per row, cell text, the range, Previous disabled, no change to the address, and nothing rendered as soon as a sign-out starts.
- Paging with the tab's filter kept (on Refunds).
- Every tab in turn: its query, pressed state and empty sentence with no table or pager, then its caption.
- A failed load on the Review tab as one focused alert with **Try again** (same query again, heading focused).
- The tab order and the Review queue with its pending chips.
- One table of rows for Type, Status and Review cells and chip classes, with no Review pending chip on a Cancelled Order, and the All caption.
- Only the last tab's answer shown, and a Customer sent to `/account` without a request.
- The **Cancel requested** chip on a flagged row only.
- The Dashboard drill-down: opening on the named tab, replacing the address on a tab change, and Placed after the queue remounts.

What each tab sends and which statuses it accepts are tested in [`staffOrders.test.ts`](staffOrders.test.ts.md), as is the drill-down parameter reading.
