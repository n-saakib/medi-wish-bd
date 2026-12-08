# `OrderNotFoundException.java`

Source: [`src/main/java/bd/mediwish/order/OrderNotFoundException.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderNotFoundException.java)

Public, field-less signal that no Order matches a lookup. `ApiExceptionHandler` maps it to the existing `404 NOT_FOUND` three-field envelope. It carries no value or message, so nothing about the id or Tracking Number reaches a response or a log.

- **Ticket 33:** the signed-in User has no Order with the requested id: another User's Order, a guest Order, an unknown id and a malformed id all raise it, so the four cases answer identically apart from `requestId`.
- **Ticket 26:** no Order has the requested Tracking Number on the staff notification-status read; the Tracking Number is not echoed.
