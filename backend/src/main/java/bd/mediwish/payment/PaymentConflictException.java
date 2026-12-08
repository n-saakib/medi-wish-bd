package bd.mediwish.payment;

/** {@code 409 PAYMENT_CONFLICT}: this attempt key was already used with another amount. Carries no value, so the answer echoes nothing. */
public final class PaymentConflictException extends RuntimeException {
    PaymentConflictException() {}
}
