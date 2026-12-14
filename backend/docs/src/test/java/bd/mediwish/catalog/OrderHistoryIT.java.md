# `OrderHistoryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderHistoryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderHistoryIT.java)

Ticket 33 IT-1 (I1), real HTTP and PostgreSQL through `CheckoutApi` and `AccountCartApi`:

- **Own Orders only, newest first, paged (C1, C2, C4, C14).** A guest places an Order with mobile X; Customer K registers with X (`register(role, mobile, email)`) and first sees the empty page; K places one Order with a saved address and one typed; a guest places a second Order with X. K's list is exactly K's two Orders, newest first, each item equal to its stored row. After 21 more: pages 0/1 hold 20/3 with `totalItems` 23, their union is the owner's rows in `placed_at DESC, id DESC` order, page 5 is `200` empty, and `01`, `-1`, empty, repeated `page` and `size` are `400`. Reading page 0, placing an Order, then reading page 1 skips none of the earlier Orders.
- **Owner predicate (C5).** Another Customer gets `404` for K's Order id and an empty list (the mutation that drops the owner predicate turns this red).
- **Snapshot (C3).** An Order with a discounted Medicine and an Equipment line through a saved address: its detail equals the placement answer's `placedAt` and `summary`, the stored lines and the saved address; `summary.items` is the sum of the line totals. After the Discount ends, the Product is repriced, renamed and deactivated, and the saved address is edited then deleted, the detail and list bodies are byte-identical.
- **Closure (C9).** With the cart and next body prepared while `ACTIVE`, a `CLOSURE_REQUESTED` account reads byte-identical list and detail, and placement is `409 ACCOUNT_CLOSING`.

- **Confirmed (Ticket 34 C13).** After a Moderator confirms K's Order through the staff route, K's detail and list item read `CONFIRMED`, the list item equal to its stored row.

The static `page` and `detail` assertions (exact keys at every level, Tracking Number format, canonical id) are reused by IT-3 and P-1.

Ticket 37 (cross-33-37): a staff rejection reads back `CANCELLED` in the owner's detail and history, with no review data or reason.

Ticket 38: the `detail` key list gains `cancellation` after `status` (the customer's cancellation option; no `version`); list items are unchanged.

Ticket 39: the exact line keys gain `originalQuantity` and the summary keys `originalTotal`.

Ticket 39: the detail summary is compared with the placement answer plus `originalTotal` (equal to `total` for an unrevised Order).

Ticket 35 (W21): `detail` expects `payment` after `delivery`, and the shared `customerPayment` checks its shape: exactly `paid` (null or scale-2), `canRequestRefund` (boolean, false while nothing is paid or a request is open) and `refund` (null or exactly the six A6 keys).

Ticket 36 W20: `customerPayment` pins the keys `paid, refunded, canRequestRefund, refund`, a scale-2 `refunded`, the refund keys ending in `refundedOn`, state `REFUNDED` allowed, `refundedOn` set exactly when `REFUNDED`, a non-null `amount` when `APPROVED`, a scale-2 `amount` no larger than `refunded` when `REFUNDED`, and `canRequestRefund` false only while a request is `REQUESTED` or `APPROVED`.
