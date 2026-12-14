# `tests/OrderDetail.test.tsx`

Source: [`tests/OrderDetail.test.tsx`](../../tests/OrderDetail.test.tsx)

## Purpose

Ticket 33 U-F3: mounted jsdom coverage of [`OrderDetail`](../src/orders/OrderDetail.tsx.md) inside the real providers, with `useParams` mocked and a recording `authenticatedFetch`.

- Found: one request to `/api/user/me/orders/{id}`; the **My orders** back link, the Tracking Number heading, the Products card's `aria-label`, "{date} · Cash on Delivery", the "Placed" chip, the line with its `lineMeta` and total, `Delivery৳17.25Total৳71.25`; the "Delivery and history" disclosure closed, holding recipient · mobile, address, city and the Placed `<time>`; no button.
- Not found for a malformed id (no request) and for a `404` (one request, no retry loop): "Order not found" focused, the text and the **My orders** link, no button.
- Loading shows the "Order details" heading and the "Loading your order…" status. A failed load shows that heading, the alert and only **Try again**, not the not-found view; Try again reads again, shows the Order and leaves focus on the back link.
- A new session generation (a `SignInAgain` helper button, excluded from the button checks) discards the earlier session's late `404`.
- A changed `orderId` without a remount (a `NavigateWithin` helper, as browser Back or Forward) drops the earlier Order at once, shows loading and then the new Order; this guards the id half of the view's key.
- A signed-out visitor is sent to `/sign-in` with no request.

## Ticket 34

U-F4: a Confirmed Order shows the "Confirmed" chip and still no action.

**Ticket 37 (U-F4).** A rejected Order shows only the red Cancelled chip, no action and no review wording.

## Ticket 41

Ticket 41 U-F2: the tracker per status (states, status text, `ol.progress` with `role="list"`, five labelled steps, one `aria-current`, hidden words, none once Delivered, none for Cancelled and Returned, above the Products card) and the Returned danger chip.

## Ticket 38

Fixtures carry `cancellation` through `optionFor`; the Placed and Confirmed Orders expect the **Cancel order** action.


## Ticket 39

A revised Order shows a removed and a reduced line, "Total to pay" and "Originally"; an unrevised Order keeps "Total" and no marker.
