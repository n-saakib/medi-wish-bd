# `tests/RefundPanel.test.tsx`

Source: [`tests/RefundPanel.test.tsx`](../../tests/RefundPanel.test.tsx)

Ticket 35 U-F2 for [`RefundPanel`](../src/orders/RefundPanel.tsx.md), mounted through the account `OrderDetail` and the guest `TrackedOrderView`: visibility (nothing for an unpaid Order or when the server does not allow a request), the Paid row, one secondary **Request a refund**, one chip per request state with its reasons, the earlier rejection line, dialog validation and focus, Close and Escape, the stripped body, the polite "sent" status and chip focus, one request for a double press, a `200` carrying another request or reason (A9), `409` and `404` rereads, a `400` field error, kept dialogs after a network failure, a server error or an unreadable answer (a danger alert, with a second press sending again), the not found view, and the guest CSRF header and `401` end. Dialogs are jsdom stand-ins for `showModal` and `close`.

Merge with Ticket 38 (2026-12-13): the account and guest fixtures are Delivered with `cancellation` `NONE`, and the polite result is read from the refund section's own status region, since the cancel control mounts another one.

## Ticket 36

Fixtures carry `refunded` and `refundedOn`. New cases: the `REFUNDED` chip "Refunded · ৳20.00" with "Sent on 13 Dec 2026" and the Refunded totals row; Request a refund beside a refunded request only while paid cash is left; no Refunded row until something was refunded (also when zero is written `00.00`).
