# `GuestPasswordEmailRequests.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordEmailRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordEmailRequests.java)

Ticket 32 strict body of the guest-password email send: exactly `commandId` (a UUID in either case), `trackingNumber` and `password`, read as [`GuestOrderRequests`](GuestOrderRequests.java.md) reads a lookup (canonical password, no echo). No address key is accepted: `email`, `to` or any other extra key is `400 INVALID_REQUEST` (R1). `Send.toString` shows only the command id.

Covered by `GuestPasswordEmailRequestsTest` and `CheckoutControllerTest`.
