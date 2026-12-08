package bd.mediwish.payment;

/** {@code 409 PAYMENT_IN_PROGRESS}: another attempt key's Payment Attempt is live for this Order. Carries no value, so the answer echoes nothing. */
public final class PaymentInProgressException extends RuntimeException {
    PaymentInProgressException() {}
}
