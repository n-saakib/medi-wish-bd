# `tests/OrderDetail.test.tsx`

Source: [`tests/OrderDetail.test.tsx`](../../tests/OrderDetail.test.tsx)

## Purpose

Ticket 33 U-F3: mounted jsdom coverage of [`OrderDetail`](../src/orders/OrderDetail.tsx.md) inside the real providers, with `useParams` mocked and a recording `authenticatedFetch`.

- Found: one request to `/api/user/me/orders/{id}`; the **My orders** back link, the Tracking Number heading, "{date} · Cash on Delivery", the "Placed" chip, the line with its `lineMeta` and total, `Delivery৳17.25Total৳71.25`; the "Delivery and history" disclosure closed, holding recipient · mobile, address, city and the Placed `<time>`; no button.
- Not found for a malformed id (no request) and for a `404` (one request, no retry loop): "Order not found" focused, the text and the **My orders** link, no button.
- A failed load shows the alert and only **Try again**, not the not-found view; Try again reads again and shows the Order.
