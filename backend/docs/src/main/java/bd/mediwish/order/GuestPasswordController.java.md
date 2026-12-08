# `GuestPasswordController.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordController.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordController.java)

Ticket 45 staff route `POST /api/staff/orders/{orderId}/guest-password` (JSON only), authorized in [`SecurityConfiguration`](../web/SecurityConfiguration.java.md) for Moderator and Admin. The Order is named only by its UUID, so no mobile or Tracking Number reaches a URL or log. `regenerate` takes the actor from the principal's user id, parses the path with [`StaffOrderRequests.orderId`](StaffOrderRequests.java.md) (a malformed id is the same `404` as an unknown Order) and the body with [`GuestPasswordRequests`](GuestPasswordRequests.java.md), and answers with [`GuestPasswordService`](GuestPasswordService.java.md). It adds no log statement and no error code.

Covered by `GuestPasswordSecurityTest` and `GuestPasswordRegenerationIT`.
