# `PaymentGateway.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentGateway.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentGateway.java)

Ticket 27. The port `PaymentService` calls: `open(GatewayRequest)` returns a `GatewayResult` and never throws for a gateway problem. The only production implementation is `SslCommerzGateway`; tests point it at a controlled stub.
