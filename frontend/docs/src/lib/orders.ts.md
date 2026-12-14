# `src/lib/orders.ts`

Source: [`src/lib/orders.ts`](../../../src/lib/orders.ts)

## Purpose

The Ticket 33 Order history API boundary (plan §4, D14): the signed-in account's Order list and one Order's details, read through the session's `authenticatedFetch` (Bearer; a `401` stays the session's expiry). Responses are untrusted and projected strictly; nothing here logs or stores a body.

## Interface

- Types `OrderListItem`, `OrderPage` (`items`, `page`, `size`, `totalItems`), `OrderLine`, `OrderDetail` (with the shared `OrderSummary` and `CheckoutAddress` shapes), `TrackedOrder` (`OrderDetail` without `id`, Ticket 30) and `OrderDetailResult` = `found{order}` | `notFound`.
- `maxDetailBytes` (64 KiB), exported for the Ticket 30 tracked-Order read.
- `isOrderId(value)` — a lower-case canonical UUID, as the API prints Order ids. `isCount`, `isInstant`, `isTrackingNumber`, `isOrderStatus` and `projectDelivery` are exported for the staff boundary [`staffOrders.ts`](staffOrders.ts.md); `OrderStatus` is `PLACED` | `CONFIRMED`.
- `loadOrderPage(session, page)` — `GET /api/user/me/orders?page={page}`; only the page number is in the query. A page answer for another page number, or whose item count is not `min(size, max(0, totalItems − page × size))` (count and page are read in one snapshot), is `INVALID_RESPONSE`; an empty page past the last Order is accepted.
- `loadOrderDetail(session, orderId)` — a malformed id is `notFound` without a request; otherwise `GET /api/user/me/orders/{orderId}` (the opaque id, never a Tracking Number). details for another id are `INVALID_RESPONSE`; `404` is `notFound` after its body is read to the end through the bounded `boundedError` reader and discarded (an unread body leaves the request unfinished, holding its connection; browser tools never see it complete, so a navigation away loses it); other failures keep only their code and status. The success body may be up to 64 KiB (50 lines can pass the default 16 KiB).
- `projectOrderPage(body)` — exact keys (the exported `keys` of [`addresses.ts`](addresses.ts.md)); at most `size` items; each item has exact keys, a lower-case UUID, a Tracking Number (`trackingNumberPattern`), status `PLACED` or `CONFIRMED` (Ticket 34), a `placedAt` of at most 40 characters that `Date.parse` reads (0, 3 or 6 fraction digits) and a 2-decimal `total`.
- `projectOrderDetail(body)` and, for Ticket 30 (plan D11, D16), `projectTrackedOrder(body)` share one private core projection; the first requires an `id` (a lower-case UUID), the second exactly the same keys without `id` (an `id` is refused). Both: exact keys at every level; status `PLACED` or `CONFIRMED` (Ticket 34, `isOrderStatus`; so a tracked guest Order may be Confirmed) and payment `COD` only (another value is an invalid response until its ticket extends the projection); 1–50 lines with name ≤ 160 and Sale Unit ≤ 80 characters, quantity 1–99 and 2-decimal money (Ticket 39 widens the line and summary keys, see below); the summary through the exported `projectSummary` of [`checkout.ts`](checkout.ts.md); the delivery snapshot through the exported `safeText` of [`addresses.ts`](addresses.ts.md) (recipient ≤ 100, address ≤ 200, city ≤ 60) and an 11-digit mobile.

## Ticket 35

`OrderDetail` (and so `TrackedOrder`) gains `payment: CustomerPayment` (A6), after `delivery`: `{paid, canRequestRefund, refund}` with `refund` null or `{state, amount, reason, decisionReason, requestedAt, earlierRejectionReason}`. `projectOrderDetail`/`projectTrackedOrder` check the exact keys and these consistency rules in BigInt minor units: `canRequestRefund` needs `paid` and no open request (`refund` null or `REJECTED`); `APPROVED` holds `amount` (above zero and at most `paid`) and nothing else does; `decisionReason` exists exactly for `REJECTED`; `earlierRejectionReason` only beside `REQUESTED` with a null `reason` (an excess request opened by a rejection); `paid: null` stays allowed with `REQUESTED` or `REJECTED` (a request that outlived a void). Reasons obey the `noteText` rules (at most 500 units, no control characters). `trackedOrderKeys` gains `payment`, so the guest read is refused without it.

`requestRefund(session, orderId, reason)` posts `{reason}` to `/api/user/me/orders/{id}/refund-request`, reads the answer with the 64 KiB `maxDetailBytes` bound and refuses another Order's id. It is never retried here: the server answers a repeat with the open request, so the dialog may send again. `lib/orders.ts` keeps a local `minorUnits` because importing `staffOrders.ts` would be circular.

## Verification

[`tests/orders.test.ts`](../../tests/orders.test.ts.md) (U-F1).

## Ticket 37

`OrderStatus` adds `CANCELLED` (a rejected Order). The account list and detail, the tracked Order and the staff guest search (through `isOrderStatus`) accept it; Customer views show only "Cancelled", never the reason or the review (OQ4). `orderStatusChipClass(status)` is the shared customer status chip class (`chip chip-danger` for `CANCELLED`, `chip chip-info` otherwise) used by the account list and detail.

## Ticket 40

`OrderStatus` and `isOrderStatus` accept `READY_FOR_DELIVERY` and `OUT_FOR_DELIVERY`, so the customer list, detail and guest tracking show both statuses (`orders.status.*`). `isCount`, `isOrderId`, `isTrackingNumber` and `projectDelivery` are reused by [`deliveryOrders.ts`](deliveryOrders.ts.md). Verified in [`tests/orders.test.ts`](../../tests/orders.test.ts.md).

## Ticket 41

`OrderStatus` and `isOrderStatus` also accept `FAILED_DELIVERY`, `DELIVERED` and `RETURNED` (D20), so the account list and detail, guest tracking and the staff guest search show them. `orderStatusChipClass` is `chip chip-success` for Delivered, `chip chip-warn` for a failed attempt, `chip chip-danger` for Cancelled and Returned and `chip chip-info` otherwise (the chip holds its text). `progressSteps(status)` is the pure tracker rule (D21, OD7): five `done`/`current`/`todo` states, the status's own step current (Placed 1 ... Out for delivery and Failed 4), all five `done` for Delivered, and `null` (no tracker) for Cancelled and Returned. Verified in [`tests/orders.test.ts`](../../tests/orders.test.ts.md).

## Ticket 38

`OrderDetail` and `TrackedOrder` gain `cancellation` (`SELF_SERVICE` | `SUPPORT` | `NONE`, type `CancellationOption`; D3), placed after `status`, and never a `version` (D5). The projection requires the key and refuses an option that cannot fit the status (finished Orders `NONE`; Placed, Confirmed and Ready `SELF_SERVICE` or `SUPPORT`; the rest `SUPPORT`). `cancelOrder(session, orderId)` is `POST /api/user/me/orders/{orderId}/cancel` with the body `{}` and answers `OrderDetailResult`: `404` (or a malformed id, without a request) is `notFound`, the `200` detail must be this Order's, other refusals (a `409 STALE_UPDATE` included) keep only code and status. Never retried here. Verified in [`tests/orders.test.ts`](../../tests/orders.test.ts.md). `OrderStatus` and `isOrderStatus` now live in [`orderStatus.ts`](orderStatus.ts.md) and are re-exported here unchanged, so [`checkout.ts`](checkout.ts.md) no longer imports this module (no import cycle).


## Ticket 39

`OrderLine` gains `originalQuantity` and `OrderDetail.summary` is a `RevisedSummary` (`OrderSummary` plus `originalTotal`, `total` is never above `originalTotal`). The order-view projections (`projectOrderDetail`, `projectTrackedOrder`) read exactly five summary keys and exact line keys; a line has `quantity` from 0 to `originalQuantity` (1 to 99) and a removed line's `lineTotal` is `0.00` (`revisedQuantityFits`). The placement summary in `checkout.ts` stays the four money keys and ignores any other. `moneyMinor` moved here from `staffOrders.ts` (which re-exports it) so both modules share it.

Merge with Ticket 38 (2026-12-13): `OrderDetail` and `TrackedOrder` carry `cancellation` after `status` and `payment` last; the projection checks both (`trackedOrderKeys` has nine keys), and `cancelOrder` and `requestRefund` sit side by side.

## Ticket 36

`CustomerPayment` (A4) becomes `{paid, refunded, canRequestRefund, refund}`: `refunded` is the 2-decimal total already returned; `CustomerRefundState` gains `REFUNDED`, and `refund` gains a last key `refundedOn` (a `YYYY-MM-DD` calendar date by the shared `isCalendarDate` of [`discounts.ts`](discounts.ts.md), which refuses month 13 or day 00 without throwing, or null). The projection keeps the Ticket 35 rules and adds, in BigInt minor units: `refunded` above zero needs `paid` and is at most `paid`; `canRequestRefund` needs `paid` above `refunded` and no open request (`refund` null, `REJECTED` or `REFUNDED`); an `APPROVED` amount is at most `paid` less `refunded`; `REFUNDED` holds `refundedOn` (and only it does), an `amount` above zero and at most `refunded`. Account and tracked views share it. Verified by [`tests/orders.test.ts`](../../tests/orders.test.ts.md), [`tests/guestTracking.test.ts`](../../tests/guestTracking.test.ts.md) and [`tests/refundContract.test.ts`](../../tests/refundContract.test.ts.md).

## Ticket 43

Plan section 10.3 (C15). `CancellationOption` gains `REQUESTED`. `cancellationFits` accepts `SELF_SERVICE` or `SUPPORT` before dispatch, `SUPPORT` or `REQUESTED` while Out for delivery or Failed delivery, and `NONE` once finished; the customer and guest projections carry no reason or note. Verified by [`orders.test.ts`](../../tests/orders.test.ts.md) and [`guestTracking.test.ts`](../../tests/guestTracking.test.ts.md) (U-F4).
