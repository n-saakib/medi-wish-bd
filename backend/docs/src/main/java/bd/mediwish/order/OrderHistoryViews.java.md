# `OrderHistoryViews.java`

Source: [`src/main/java/bd/mediwish/order/OrderHistoryViews.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderHistoryViews.java)

The Ticket 33 Customer projection, as records Jackson serializes in declaration order (the JSON key order of contract 4.2 and 4.3):

- `OrderPage(items, page, size, totalItems)` — the catalog page shape.
- `OrderListItem(id, trackingNumber, status, placedAt, total)` — `total` is `original_total` (Ticket 39 adds a revised total).
- `OrderDetail(id, trackingNumber, status, paymentMethod, placedAt, lines, summary, delivery)`; `withLines` adds the lines read after the Order.
- `OrderLine(name, saleUnit, quantity, unitPrice, lineTotal)`.
- `Summary(items, saving, deliveryFee, total)` — exactly the placement answer's `summary`.
- `Delivery(recipientName, mobile, addressLine, city)` — the delivery snapshot, shown only in the owner's detail.

Money is `setScale(2, UNNECESSARY).toPlainString()` (`money`); `placedAt` is `Instant.toString()` (0, 3 or 6 fraction digits). There is no `actions` field (OQ2). Covered by `OrderHistoryViewsTest` (U-B4).

## Ticket 30 guest views

`TrackedOrder(trackingNumber, status, paymentMethod, placedAt, lines, summary, delivery)` is the guest answer: `TrackedOrder.of(detail)` drops only the Order id, so a guest never sees an internal id. `GuestCredential(id, verifier, version)` is the server-side lookup row; its `toString` redacts all values. Neither carries the password, verifier or version in a response.

Ticket 38 (plan 4.3, D3): `OrderDetail` and `TrackedOrder` gain `cancellation` right after `status` (`SELF_SERVICE`, `SUPPORT` or `NONE`), filled by `withCancellation(option)` from the current cutoff; `withLines` keeps it. No `version` is exposed (D5). The new `Locked(status, version)` record carries what the cancel lock read.

Ticket 39: `OrderLine` gains `originalQuantity` (after `quantity`) and `Summary` gains `originalTotal` (last); `OrderLine.of` takes the original quantity and `Summary.of` the original total. Customer and guest views carry no note, actor or revision list.

Ticket 35 (A6):

- `OrderDetail` and `TrackedOrder` end with `payment` (`CustomerPayment`); `OrderDetail.withPayment`.
- `CustomerPayment(paid, canRequestRefund, refund)`: `paid` is the active collection at scale 2 or null; `canRequestRefund` is true when something is outstanding (C − R > 0) and the shown request is not `REQUESTED` or `APPROVED`; `NONE` is `(null, false, null)`.
- `CustomerRefund(state, amount, reason, decisionReason, requestedAt, earlierRejectionReason)`: `PENDING_REVIEW` shows as `REQUESTED`; `amount` only when `APPROVED`, `decisionReason` only when `REJECTED`, `earlierRejectionReason` only when `REQUESTED` [OD22].
- The text forms hold only the request flag or the state, never an amount or a reason.

Merge with Ticket 38 (2026-12-13): `OrderDetail` is `(id, trackingNumber, status, cancellation, paymentMethod, placedAt, lines, summary, delivery, payment)` and `TrackedOrder` the same without `id`; `withLines`, `withCancellation` and `withPayment` each keep the other fields.

Ticket 36 (A4): `CustomerPayment` is `{paid, refunded, canRequestRefund, refund}` (`refunded` is `R`, always present, `"0.00"` for none) and `CustomerRefund` gains `refundedOn` last. A stored `COMPLETED` request is shown as `REFUNDED` with the Refund's amount (not the approval) and its money date (`YYYY-MM-DD`); `refundedOn` is `null` in every other state. `canRequestRefund` holds while no request is open and C - R > 0, so it returns after a partial Refund. The text forms still print nothing but the state and the flag.
