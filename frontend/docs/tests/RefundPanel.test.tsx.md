# `tests/RefundPanel.test.tsx`

Source: [`tests/RefundPanel.test.tsx`](../../tests/RefundPanel.test.tsx)

Ticket 35 U-F2 for [`RefundPanel`](../src/orders/RefundPanel.tsx.md), mounted through the account `OrderDetail` and the guest `TrackedOrderView`: visibility (nothing for an unpaid Order or when the server does not allow a request), the Paid row, one secondary **Request a refund**, one chip per request state with its reasons, the earlier rejection line with its line feed kept, dialog validation and focus, Close and Escape, the stripped body, the polite "sent" status and chip focus, one request for a double press (and a dialog the browser closes meanwhile is reopened), a `200` carrying another reason or an already answered request (A9), a `404` reread on the account and a `409` reread on the guest view, a `409` reread showing nothing paid keeping only the stale alert, a `400` field error, kept dialogs after a network failure or a server error (a danger alert, with a second press sending again), the not found view, and the guest CSRF header and `401` end. Dialogs are jsdom stand-ins for `showModal` and `close`.

Merge with Ticket 38 (2026-12-13): the account and guest fixtures are Delivered with `cancellation` `NONE`, and the polite result is read from the refund section's own status region, since the cancel control mounts another one.

## Ticket 36

Fixtures carry `refunded` and `refundedOn`. New cases: the `REFUNDED` chip "Refunded · ৳20.00" with "Sent on 13 Dec 2026" and the Refunded totals row; no Refunded row until something was refunded (also when zero is written `00.00`).
