# `GatewayResult.java`

Source: [`src/main/java/bd/mediwish/payment/GatewayResult.java`](../../../../../../../src/main/java/bd/mediwish/payment/GatewayResult.java)

Ticket 27. Sealed outcome of one session request (D8, D15): `Opened(gatewayUrl, sessionKey)` (its `toString` hides both), `Refused()` (the gateway definitively created no session) and `Unknown()` (the request may have reached the gateway without a usable answer).
