# `tests/StaffOrderList.test.tsx`

Source: [`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx)

## Purpose

Ticket 34 U-F2: [`StaffOrderList`](../src/staffOrders/StaffOrderList.tsx.md) through the session provider with a restored Admin session and a recording queue server. Covers the Placed page 1 opening (query, `aria-pressed`, caption, the six column names, one Tracking Number link per row, cell text, "Showing 1–20 of 23", Previous disabled), Next and Previous, the Confirmed and All tabs (guest, Confirmed, Review pending; `?page=0` for All), the three per-tab empty sentences with no table or pager, a failed load as one focused alert with **Try again** (same query again, heading focused), only the last tab's answer shown, and a Customer sent to `/account` without a request.

**Ticket 37.** Tab order Placed, Review, Confirmed, All; the Review query, caption, empty state and failure with Try again; Approved, Rejected and Cancelled chips on All.

## Ticket 40

The tab row is Placed, Review, Confirmed, Ready, All.

## Ticket 41 (U-F4)

The tab row is Placed, Review, Confirmed, Ready, Failed delivery, All. The Failed delivery tab reads `?status=FAILED_DELIVERY`, shows its caption, danger chips and empty text, and refuses an item of another status; Delivered and Returned chips under All.

## Ticket 42

U-F4: the tab order ends `Failed delivery, Cash to record, All`; the Cash to record tab requests `?collection=DUE&page=0`, shows its caption and Delivered rows, shows the empty text, and refuses an item that is not Delivered.
