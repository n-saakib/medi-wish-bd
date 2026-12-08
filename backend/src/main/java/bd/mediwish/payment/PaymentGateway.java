package bd.mediwish.payment;

/**
 * The payment gateway port (D14). {@link SslCommerzGateway} is the only implementation; tests point it at controlled
 * stubs. {@link #open} never throws for a gateway or transport failure: it classifies it.
 */
interface PaymentGateway {
    GatewayResult open(GatewayRequest request);
}
