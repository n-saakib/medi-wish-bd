# `OrderNotFoundException.java`

Source: [`src/main/java/bd/mediwish/order/OrderNotFoundException.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderNotFoundException.java)

Public, field-less signal that the signed-in User has no Order with the requested id: another User's Order, a guest Order, an unknown id and a malformed id all raise it. `ApiExceptionHandler` maps it to the existing `404 NOT_FOUND` envelope, so the four cases answer identically apart from `requestId`. It carries no value or message, so nothing about the id reaches a log.
