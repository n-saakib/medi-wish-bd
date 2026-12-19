# `tests/StaffOrderList.test.tsx`

Source: [`tests/StaffOrderList.test.tsx`](../../tests/StaffOrderList.test.tsx)

## Purpose

Ticket 34 U-F2: [`StaffOrderList`](../src/staffOrders/StaffOrderList.tsx.md) through the session provider with a restored Admin session and a recording queue server. Covers the Placed page 1 opening (query, `aria-pressed`, caption, the six column names, one Tracking Number link per row, cell text, "Showing 1–20 of 23", Previous disabled), Next and Previous, the Confirmed and All tabs (guest, Confirmed, Review pending; `?page=0` for All), the three per-tab empty sentences with no table or pager, a failed load as one focused alert with **Try again** (same query again, heading focused), only the last tab's answer shown, and a Customer sent to `/account` without a request.

**Ticket 37.** Tab order Placed, Review, Confirmed, All; the Review query, caption, empty state and failure with Try again; Approved, Rejected and Cancelled chips on All.

## Ticket 40

The tab row is Placed, Review, Confirmed, Ready, All.

## Ticket 41 (U-F4)

The tab row is Placed, Review, Confirmed, Ready, Failed delivery, All (before Tickets 52 and 42). The Failed delivery tab reads `?status=FAILED_DELIVERY`, shows its caption, danger chips and empty text, and refuses an item of another status; Delivered and Returned chips under All.

## Ticket 52

The tab row is Placed, Review, Confirmed, Ready, Failed delivery, Failed messages, All; the Failed delivery test checks the last three tabs. A new test reads the Failed messages tab with `messages=FAILED`, checks its caption, rows and pager, and the empty text "No failed customer messages.". `mount` passes the query parameters to the answer.

## Ticket 42

U-F4: the tab order ends `Failed delivery, Cash to record, Failed messages, All` (the Failed delivery test now checks the last four tabs); the Cash to record tab requests `?collection=DUE&page=0`, shows its caption and Delivered rows, shows the empty text, and refuses an item that is not Delivered.
## Ticket 38

Adds the check that a Cancelled Order with a pending review shows no Review pending chip (D16).

## Ticket 35

The tab order gains **Refunds** after Cash to record (three earlier tab-order tests updated), and a Refunds block (U-F4) checks `?refund=PENDING`, the caption, any status in the list, the kept filter when paging and the empty text.

## Ticket 36

The tab order gains **Refunds to send** after Refunds; its own cases check `?refund=APPROVED`, the caption, any status and the empty text.

## Ticket 43

U-F3: the **Cancel requested** chip beside the status chip on a flagged row only.

## Ticket 48 (U-F4, D16)

The `next/navigation` mock gains `useSearchParams`; `mount` takes an optional `initialFilter`. New cases: a tab change replaces the URL with the bare `/staff/orders`, a bare search opens Placed, and the Customer path still goes to `/account`. Red until the `initialFilter` prop exists.

Ticket 48 fix: the Dashboard drill-down `beforeEach` uses a block body, because an arrow that returned the `replaceState` spy made vitest run it as the hook's cleanup.
