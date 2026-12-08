package bd.mediwish.payment;

/** {@code 409 PAYMENT_CHANGED}: the Order is not payable online at the requested amount now. Carries no value, so the answer echoes nothing. */
public final class PaymentChangedException extends RuntimeException {
    PaymentChangedException() {}
}
