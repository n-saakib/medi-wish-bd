# `src/lib/staffOrders.ts`

Source: [`src/lib/staffOrders.ts`](../../../src/lib/staffOrders.ts)

## Purpose

The Ticket 34 staff Order API boundary (plan §4): the queue, one Order's details and Confirm order, through the session's `authenticatedFetch` (Bearer; a `401` stays the session's expiry). Responses are untrusted and projected strictly; nothing here logs or stores a body or an id.

## Interface

- Types `StaffOrderFilter` (`PLACED` | `CONFIRMED` | `ALL`), `OrderType`, `ReviewState`, `StaffOrderItem`, `StaffOrderPage`, `StaffOrderLine`, `StaffOrderEvent` (`status`, `at`, `actor` — a staff username, or null for the placement and a deleted actor), `StaffOrderDetail` and `StaffOrderDetailResult` = `found{order}` | `notFound`.
- `loadStaffOrderPage(session, filter, page)` — `GET /api/staff/orders?status={status}&page={page}`, with no `status` key for `ALL`. A page answer for another page number, an item count other than `min(size, max(0, totalItems − page × size))`, or (on a status tab) an item of another status is `INVALID_RESPONSE`.
- `loadStaffOrderDetail(session, orderId)` — a malformed id is `notFound` without a request (`isOrderId` of [`orders.ts`](orders.ts.md)); otherwise `GET /api/staff/orders/{orderId}`. `404` is `notFound` after its body is read through `boundedError`; details for another id are `INVALID_RESPONSE`; other failures keep only code and status. The success body may be up to 128 KiB: fifty lines with maximum-length 3-byte UTF-8 names, generic names and sale units reach about 74 KB.
- `confirmStaffOrder(session, orderId, version)` — `POST /api/staff/orders/{orderId}/confirm` with `Content-Type: application/json` and exactly `{"version": n}`; the `200` answer is read as a detail of that Order. Refusals keep only code and status (every refused confirm is `409 STALE_UPDATE`, plan D7). Never retried: a lost answer may have committed.
- `projectStaffOrderPage(body)` — exact page and item keys; at most `size` items; a lower-case UUID, a Tracking Number, an instant, `GUEST`/`ACCOUNT`, `PLACED`/`CONFIRMED`, `PENDING`/`NOT_REQUIRED`, `paymentMethod` `COD` or `ONLINE` (Ticket 27) and a 2-decimal total.
- `projectStaffOrderDetail(body)` — exact keys at every level; a non-negative `version`; payment exactly `{method: COD | ONLINE, state: NOT_COLLECTED}` (nothing records an online collection before Ticket 28); 1–50 lines (name ≤ 160, generic name null or ≤ 200, Sale Unit ≤ 80, quantity 1–99, money, boolean `requiresReview`); the summary through `projectSummary` and the delivery snapshot through `projectDelivery`; 1–50 history entries (exact keys, known status, instant, actor null or ≤ 50) starting with `PLACED`. No customer profile field is accepted.

## Verification

[`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) (U-F1).
