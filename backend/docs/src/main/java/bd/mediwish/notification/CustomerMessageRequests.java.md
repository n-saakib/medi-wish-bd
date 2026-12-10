# `CustomerMessageRequests.java`

Source: [`src/main/java/bd/mediwish/notification/CustomerMessageRequests.java`](../../../../../../../src/main/java/bd/mediwish/notification/CustomerMessageRequests.java)

Ticket 52 input parsing for [`StaffCustomerMessagesController`](StaffCustomerMessagesController.java.md), local to the `notification` package (the `order` parsers are package-private).

- `orderId(raw)`: the Ticket 33 rule, a lower-case canonical UUID; anything else throws `OrderNotFoundException`, the same `404` as the staff detail.
- `followUp(body)`: exactly `{"messages":[{"event":"…","channel":"…"}, …]}`, an array of 1 to `MAX_MESSAGES` (4 event types × 2 channels = 8) objects with exactly `event` and `channel`, both JSON strings naming a `NotificationEventType` and `NotificationChannel` constant (parsed with those enums, so there is no second list of types), no pair repeated. Anything else (missing or extra keys, empty or oversized array, `null`, numbers, lower case, unknown types, non-object items) throws `InvalidRequestException` (`400 INVALID_REQUEST`, nothing echoed). Returns the `MessageKey`s in request order.

Unit test: [`CustomerMessageRequestsTest`](../../../../../test/java/bd/mediwish/notification/CustomerMessageRequestsTest.java.md).
