# `PaymentUnavailableException.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentUnavailableException.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentUnavailableException.java)

Ticket 27. `503 PAYMENT_UNAVAILABLE`: the gateway definitively opened no session for this attempt (row `NOT_OPENED`), on the first answer and on every replay of that key. The Order stays saved; a new key may try again. Carries no value.
