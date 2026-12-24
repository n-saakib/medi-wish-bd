# `tests/OrderDetail.test.tsx`

Source: [`tests/OrderDetail.test.tsx`](../../tests/OrderDetail.test.tsx)

## Purpose

Ticket 33 U-F3: mounted jsdom coverage of [`OrderDetail`](../src/orders/OrderDetail.tsx.md) inside the real providers, with `useParams` mocked and a recording `authenticatedFetch`.

- Found: one request to `/api/user/me/orders/{id}`; the **My orders** back link, the Tracking Number heading, the Products card's `aria-label`, "{date} · Cash on Delivery", the "Placed" chip, the line with its `lineMeta` and total, `Delivery৳17.25Total৳71.25`; the "Delivery and history" disclosure closed, holding recipient · mobile, address, city and the Placed `<time>`; only **Cancel order**; the Placed tracker states and no removed line.
- In `bn` the Delivery Fee and the total are in Bengali digits.
- Not found for a malformed id (no request) and for a `404` (one request, no retry loop): "Order not found" focused, the text and the **My orders** link, no button.
- A failed load shows the "Order details" heading, the alert and only **Try again**, not the not-found view; Try again reads again, shows the Order and leaves focus on the back link.
- A new session generation (a `SignInAgain` helper button, excluded from the button checks) discards the earlier session's late `404`; while a later sign-out is held, nothing of the details shows.
- A changed `orderId` without a remount (a `NavigateWithin` helper, as browser Back or Forward) drops the earlier Order at once, shows the "Order details" heading with "Loading your order…" and then the new Order; this guards the id half of the view's key.
- A signed-out visitor is sent to `/sign-in` with no request.

## Ticket 41

Ticket 41 U-F2: the tracker per status (states, status text, `ol.progress` with `role="list"`, five labelled steps, one `aria-current`, hidden words, none once Delivered, none for Cancelled and Returned, above the Products card). A Confirmed Order offers only **Cancel order**; a Cancelled Order (also a rejected one, Ticket 37 U-F4) is a danger chip with no action and no approval, rejection, reason or refund wording; a Returned Order is a danger chip with no refund wording.

## Ticket 39

A revised Order shows a removed and a reduced line, "Total to pay" and "Originally"; an unrevised Order keeps "Total" and no marker.
