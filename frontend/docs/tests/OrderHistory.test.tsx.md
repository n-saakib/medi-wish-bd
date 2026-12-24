# `tests/OrderHistory.test.tsx`

Source: [`tests/OrderHistory.test.tsx`](../../tests/OrderHistory.test.tsx)

## Purpose

Ticket 33 U-F2: mounted jsdom coverage of [`OrderHistory`](../src/orders/OrderHistory.tsx.md) inside the real providers, with a session source whose `authenticatedFetch` answers from `orderRoutes` (synthetic Orders).

- Loading while the session restores, then `?page=0`; caption and the Order/Status/Total `th scope="col"` headers (labels in `.sr-only`); rows link to `/account/orders/{id}` with the Tracking Number, the Dhaka date ("6 Dec 2026, 3:15 pm"), a "Placed" chip and `৳71.25`; no pager for two Orders.
- In `bn` the row total and the placed date are in Bengali digits.
- The empty state: "No orders yet" and **Start shopping** to `/`, the only primary action.
- 23 Orders: "Page 1 of 2", Previous disabled; Next requests `page=1` while the rows and enabled buttons stay; then "Page 2 of 2", Next disabled and focus on Previous.
- 45 Orders: a late answer for page 3 after Previous does not replace page 1.
- A `500` shows the alert with **Try again** outside it, no table; Try again reloads `page=0`, shows the rows and leaves focus on the `h1`.
- 23 Orders, a failed Next: the alert replaces the table; Try again reads `page=1` again and shows "Page 2 of 2".
- A new session generation (signing in again) discards the earlier session's late answer, and nothing of the list shows while a later sign-out is held; a signed-out visitor goes to `/sign-in` with no request.

- Ticket 30 U-F4: the "Ordered as a guest? Track it here" line links to `/track` below a list and below the empty state, and is absent while loading and when the list failed.

## Ticket 41

Ticket 41 U-F2: Cancelled, Returned, failed and Delivered chips (text and class) in the list, with no tracker and no approval, rejection, reason or refund wording (Ticket 37 U-F4).
