# `GuestOrderSearchController.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderSearchController.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderSearchController.java)

Ticket 44 staff route `POST /api/staff/guest-orders/search` (JSON only), authorized in [`SecurityConfiguration`](../web/SecurityConfiguration.java.md) for Moderator and Admin. POST keeps the mobile and Tracking Number out of URLs, access logs and browser history. It parses the body with [`GuestOrderSearchRequests`](GuestOrderSearchRequests.java.md) and answers with [`GuestOrderSearchService`](GuestOrderSearchService.java.md); it adds no log statement.

Covered by `GuestOrderSearchSecurityTest` and `GuestOrderSearchIT`.
