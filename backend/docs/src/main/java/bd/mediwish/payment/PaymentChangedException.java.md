# `PaymentChangedException.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentChangedException.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentChangedException.java)

Ticket 27. `409 PAYMENT_CHANGED`: the Order is not payable online at the requested amount now (COD, a status outside `PLACED`/`CONFIRMED`, or a different amount). Also answers an `OPEN` replay that is no longer payable. Carries no value.
