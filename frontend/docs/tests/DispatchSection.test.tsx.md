# `tests/DispatchSection.test.tsx`

Source: [`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx)

## Purpose

Ticket 40 U-F3 component tests of [`DispatchSection`](../src/staffOrders/DispatchSection.tsx.md) inside `StaffOrderDetail`, with the fake session and a mocked `showModal`: Not assigned and card placement on a Confirmed Order; the required labelled picker with its placeholder; no request without a choice; Back and Escape return focus; the empty-list text; one ready request with the version and person, the polite notice, heading focus, brand chip and History line; `409` stale; lost answers (went through, someone else, still Confirmed); the ineligible warning, the change dialog without the current assignee and its notice and History line; a repeated change that clears the status when it starts, then announces and focuses the heading again; a lost change that went through; Out for delivery with a former user; no card on a Placed Order.

## Ticket 52

`mount` answers the page's customer-messages read with an Order without messages and keeps it out of `requests`, so the request lists below are unchanged by the new section.
