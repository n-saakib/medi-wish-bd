# `OrderNotFoundException.java`

Source: [`src/main/java/bd/mediwish/order/OrderNotFoundException.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderNotFoundException.java)

Ticket 26: no Order has the requested Tracking Number. `ApiExceptionHandler` maps it to `404 NOT_FOUND` with the bounded three-field envelope; the Tracking Number is not echoed.
