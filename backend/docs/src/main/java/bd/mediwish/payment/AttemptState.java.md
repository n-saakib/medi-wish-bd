# `AttemptState.java`

Source: [`src/main/java/bd/mediwish/payment/AttemptState.java`](../../../../../../../src/main/java/bd/mediwish/payment/AttemptState.java)

Ticket 27. The stored Payment Attempt state (D8): `INITIATING` (row committed; the gateway call is in flight or its process died), `OPEN` (the gateway answered a session URL), `UNKNOWN` (the request may have reached the gateway without a usable answer) and `NOT_OPENED` (the gateway definitively created no session). `live()` is true for the first three; `uk_payment_attempts_live` allows at most one live attempt per Order. There is no time rule: an old `INITIATING` row is still answered `VERIFYING` (Ticket 29 reconciles).
