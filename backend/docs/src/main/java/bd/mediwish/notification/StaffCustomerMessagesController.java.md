# `StaffCustomerMessagesController.java`

Source: [`src/main/java/bd/mediwish/notification/StaffCustomerMessagesController.java`](../../../../../../../src/main/java/bd/mediwish/notification/StaffCustomerMessagesController.java)

Ticket 52 staff routes, Admin and Moderator (see [`SecurityConfiguration`](../web/SecurityConfiguration.java.md#ticket-52-customer-messages)):

- `GET /api/staff/orders/{orderId}/customer-messages`: the [`CustomerMessageViews`](CustomerMessageViews.java.md) body `{"items":[…],"totalItems":n}`, each item carrying its `occurrence`; a query string is ignored.
- `POST /api/staff/orders/{orderId}/customer-messages/follow-up` (JSON only, Bearer, CSRF-exempt, 16 KiB limit after authorization): parses the Order id first (malformed is the detail's `404`), then the `(event, channel, occurrence)` body (1–200 triples) with [`CustomerMessageRequests`](CustomerMessageRequests.java.md), and records the follow-up with the principal's `userId` as actor; answers `200` with the refreshed body. A non-JSON body is `415`, a bad body `400`, an unknown Order `404`.

Both answers are `no-store` (`RequestCorrelationFilter`) and carry no contact data: the alert's mobile comes from the already-loaded detail (D11). Admin and Moderator receive identical bodies. Unit test: [`StaffCustomerMessagesControllerTest`](../../../../../test/java/bd/mediwish/notification/StaffCustomerMessagesControllerTest.java.md).
