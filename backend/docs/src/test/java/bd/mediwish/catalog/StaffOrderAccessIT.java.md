# `StaffOrderAccessIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java)

Ticket 34 IT-34-04 (R1, tags `integration`, `regression`):

- **Projection (C3).** For an account Order whose owner has an email, a saved address and another Order, the detail, queue and confirm answers contain no owner user id, username, email, saved-address label or line, other Order, placement id or request fingerprint (nor the profile mobile when it differs from the delivery mobile); Admin's bodies equal Moderator's.
- **Actors (C10).** Customer and Delivery Person get `403` and anonymous `401` on all three routes, with no write. A Moderator demoted through `PUT /api/admin/users/{id}/roles` gets `401` on the next call; signed in again as Customer, `403`.
- **No widened access (C11).** A Moderator still gets `403` on pricing, Discount reads and creates, and user administration.
- **Route inventory (V3).** The handler paths under `/api/staff/orders` are exactly `POST …/notification-status` and the three Ticket 34 routes.
- **Logs (4.6).** After reads, a bad query, a Tracking Number as id, stale and successful confirms, the captured output holds the status log line but no Order id, Tracking Number or delivery value.

Ticket 45 widens the route inventory (V3): the handler paths under `/api/staff/orders` are exactly five, the fifth being `POST …/{orderId}/guest-password`.

Ticket 37 widens the route inventory (V3) to exactly seven: Ticket 45's five plus `POST …/{orderId}/approve` and `POST …/{orderId}/reject`.

Ticket 40 widens the route inventory (V3) to exactly nine under `/api/staff/orders`: Ticket 37's seven plus `POST …/{orderId}/ready` and `POST …/{orderId}/assignment` (`theStaffOrderRoutesAreExactlyTheNineKnownOnes`). A second check pins the other dispatch routes to exactly `GET /api/staff/delivery-people`, `GET /api/delivery/orders` and `POST /api/delivery/orders/{orderId}/pickup`; there is no unassign, back-to-Confirmed or staff pickup route.

Ticket 41 widens the route inventory with `POST …/{orderId}/retry`, `…/returned` and `…/failed`; the delivery routes add `POST /api/delivery/orders/{orderId}/delivered` and `…/failed`. No staff delivered and no assignee retry or return route exists.

Ticket 52 adds `GET …/{orderId}/customer-messages` and `POST …/{orderId}/customer-messages/follow-up`; there is no resend route.

Ticket 42 (W17) adds `POST /api/staff/orders/{orderId}/collection` and `…/collection/void`; there is no collection edit and no delivery-person collection route. With all three, the inventory (V3) is sixteen under `/api/staff/orders`: Ticket 40's nine, Ticket 41's three, Ticket 52's two and Ticket 42's two.

Ticket 38 widens the route inventory to exactly seventeen (`theStaffOrderRoutesAreExactlyTheSeventeenKnownOnes`) with `POST …/{orderId}/cancel`, the staff support cancellation.

Ticket 39 (tests first): the route inventory gains `POST /api/staff/orders/{orderId}/revise` (Moderator and Admin; no customer or guest revision route, `@cross-34-39`).

Ticket 35 (W21): the `/api/staff/orders` inventory gains `POST …/{orderId}/refund/review`; with Ticket 38's cancel it was eighteen routes (nineteen once merged with Ticket 39's `revise`). The customer and guest Order routes are exactly the known reads plus Ticket 38's `POST /api/user/me/orders/{orderId}/cancel` and `POST /api/guest-orders/current/cancel`, then `POST /api/user/me/orders/{orderId}/refund-request` and `POST /api/guest-orders/current/refund-request`.

Ticket 36 (test-first): `POST {orderId}/refund/record` joins the list; there is no correction, delete or void of a record. With Ticket 39's `revise` and Ticket 35's `refund/review` the merged `/api/staff/orders` handler inventory is twenty routes.

Ticket 43 (tests first): the route inventory gains `POST /api/staff/orders/{orderId}/cancellation-request` and `.../cancellation-request/notes` (Moderator and Admin; no customer, guest or delivery-person route, `@cross-08-43`); with Ticket 36's record and these two the inventory is exactly twenty-two routes (`theStaffOrderRoutesAreExactlyTheTwentyTwoKnownOnes`; Ticket 43's denied paths are `CancellationRequestSecurityIT`).
