# `src/orders/OrderDetail.tsx`

Source: [`src/orders/OrderDetail.tsx`](../../../src/orders/OrderDetail.tsx)

## Purpose and behavior

`OrderDetail()` is the `/account/orders/{orderId}` body (Ticket 33 plan §7.3, `agent-docs/ui-design/order-detail.html`): one of the account's Orders from its stored snapshot, read through [`loadOrderDetail`](../lib/orders.ts.md). The id comes from `useParams`; the view is keyed by session generation and id, so an answer for an earlier session or Order is never shown. Guarded by `useSessionRedirect('account')`.

- Found: a **My orders** back link (`a.orders-link`), the Tracking Number as the `h1`, "{date time} · Cash on Delivery", a "Placed" status chip; one Products card (`aria-label` "Products", as in the design) with a `.line-item.no-thumb` per stored line (name, "{Sale Unit} · {quantity} × {unit price}", line total) and Delivery and Total; a closed `<details class="order-more">` "Delivery and history" with `deliveryContact` ("{recipientName} · {mobile}") and `deliveryAddress` ("{addressLine}, {city}") and one timeline entry "Placed" with `<time dateTime={placedAt}>`. No action button (D8, owner decision OQ2) and no progress tracker (OQ3).
- Not found (a malformed id, with no request, or a `404` for another User's, a guest or no such Order): `h1` "Order not found" (focused), "We couldn't find this order." and the **My orders** link. All not-found causes render the same view.
- Loading: the back link, `h1` "Order details" and the `orders.loadingDetail` status ("Loading your order…", also shown while the session restores). Load failed: the back link, `h1` "Order details", a focused danger alert and **Try again**, which moves focus to the back link (the first node of the loading, failed and found views, so it stays mounted) and reads again.
- Design deviations (plan 7.6): no Cancel, cutoff, refund, revision rows, "Originally …", hotline or thumbnails; "Total" for "Total to pay"; the mobile as stored.

## Ticket 35

`OrderSnapshot` shows a **Paid (cash on delivery)** row under Total when `payment.paid` is not null and takes a `refund` slot after the products card. `OrderView` fills it with [`RefundPanel`](RefundPanel.tsx.md), whose gateway calls `requestRefund` and rereads with `loadOrderDetail`; a success replaces the page's Order, and a `404` while rereading becomes the not found view. The data type is imported as `OrderDetailData` because the component carries the name `OrderDetail`.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/OrderDetail.test.tsx`](../../tests/OrderDetail.test.tsx.md) (U-F3); browser specs `accountOrders*.spec.ts` ([ticket-33-e2e.md](../../ticket-33-e2e.md)).

## Ticket 30 shared snapshot

`OrderSnapshot({ order, focusHeading? })` is exported for the guest tracked view ([`GuestTracking.tsx`](GuestTracking.tsx.md), plan D16). It takes a `TrackedOrder` (the detail without `id`), so both views render one snapshot. With `focusHeading` the Tracking Number `h1` gets `tabIndex=-1` and focus on mount; the account view does not pass it and is unchanged.

## Ticket 37

A rejected Order shows only the **Cancelled** chip (`chip-danger`, via `orderStatusChipClass`); no reason, review or approval wording is shown (OQ4) and there is no action.

## Ticket 41

`OrderSnapshot` renders [`OrderProgress`](OrderProgress.tsx.md) between the status row and the Products card, so the account detail and the guest tracked view show the five-step tracker (hidden for Cancelled and Returned). This supersedes "no progress tracker" above. The chip shows Delivered (success), "Delivery attempt failed" (warn) and Returned (danger) as status text only; no note, assignee or refund wording.

## Ticket 38

The account view shows the cancel control through [`CancelOrder`](CancelOrder.tsx.md): `OrderSnapshot` takes an optional `action` node (the button or support line, shown right of the header beside the status chip; no wrapper when it is null), a `notices` node (shown below the header row) and `headingRef`, which lets the owner focus the Tracking Number heading once the Order is cancelled. `OrderView` sends `cancelOrder` (no version), reloads with `loadOrderDetail` after a `409` or lost answer, and replaces its Order (or shows Order not found on a `404`).


## Ticket 39

`OrderSnapshot` (also used by guest tracking) marks a line with quantity 0 as `.is-removed` with "Removed with your agreement", and a lowered line with "Reduced from {n} with your agreement". Only when the total has dropped below `summary.originalTotal` does the totals block read "Total to pay" and add "Originally ৳ X"; an Order never revised keeps "Total" and no extra line. No note or actor is shown to the customer.

Merge with Ticket 38 (2026-12-13): the found view wraps the snapshot in `CancelOrder` and passes the `RefundPanel` as `refund`; `OrderSnapshot` takes `action`, `notices`, `headingRef` and `refund`. The two never compete: a refundable Order is Delivered (`NONE`, no cancel control), and a cancellable one has no payment.

## Ticket 36

`OrderSnapshot` shows a **Refunded** row after the Paid row only when `payment.refunded` is above zero (a numeric test, so a zero written as `00.00` shows no row). The guest tracked view shares it. Verified by [`tests/RefundPanel.test.tsx`](../../tests/RefundPanel.test.tsx.md).
