# `src/staffOrders/GuestOrderList.tsx`

Source: [`src/staffOrders/GuestOrderList.tsx`](../../../src/staffOrders/GuestOrderList.tsx)

## Purpose and behavior

`GuestOrderList()` is the `/staff/guest-orders` body (Ticket 44 plan D3-D4, D11-D12, §5 T3; design `agent-docs/ui-design/staff-guest-orders.html`) for Admins and Moderators, read through [`searchGuestOrders`](../lib/staffGuestOrders.ts.md). Guarded by `useSessionRedirect('staff')`; the search is keyed by session generation.

- `h1` "Guest orders", a one-line intro that includes "Finding an order doesn't prove the caller owns it.", then one form: **Checkout mobile** and **Tracking Number** inputs (both `autoComplete="off"`), **Filter** (submit) and **Clear**, and the fixed note "Account orders are never listed here.".
- Filter normalizes both values first ([`normalizeGuestMobile`](../lib/staffGuestOrders.ts.md), [`normalizeTrackingNumber`](../lib/guestTracking.ts.md)). An invalid one shows "Enter a valid mobile number." or "Enter a valid Tracking Number." under its input (`aria-describedby`, `aria-invalid`), moves focus to the first invalid field and sends no request. An empty input is no filter.
- Filters and page live only in component state: a reload shows the full list and nothing reaches the URL. Filter and Clear reset to page 1; Clear also empties the inputs and inline errors. The pager uses the last applied filters, never unsubmitted input. Only the answer for the last request is shown.
- Rows: one table with an sr-only caption and the columns Tracking Number (the row's only link, to `/staff/orders/{id}`, with the placed time under it), Recipient, Checkout mobile (`+880 1711-000000`), Status chip and Total, in a horizontally scrolling `.table-wrap`.
- Pager (whenever Orders match): "Showing {start}–{end} of {total}" in a polite live region and Previous/Next (`usePagerFocus`). Empty: "No guest orders match." with no table or pager. Loading: a status line. Failure: a focused danger alert and **Try again**, which focuses the heading and repeats the same search.

## Design deviations

No Placed column (the time sits under the Tracking Number, as in the Orders queue), no `+880` input prefix (the placeholder shows the form), and no **Verify & regenerate** column or dialog (Ticket 45).

## Verification

[`tests/GuestOrderList.test.tsx`](../../tests/GuestOrderList.test.tsx.md); browser specs `guestOrders*.spec.ts` ([ticket-44-e2e.md](../../ticket-44-e2e.md)).

## Ticket 37

A rejected guest Order shows the **Cancelled** chip (`statusChipClass`, red).

## Ticket 65

The checkout mobile and the Tracking Number filters are typed numeric fields (`digitHandlers`); the filters are normalised after `latinDigits`, so the request body is Latin. Prices and times pass the active locale.
