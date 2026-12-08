package bd.mediwish.payment;

/** {@code 503 PAYMENT_UNAVAILABLE}: the gateway definitively opened no session for this attempt. Carries no value, so the answer echoes nothing. */
public final class PaymentUnavailableException extends RuntimeException {
    PaymentUnavailableException() {}
}
