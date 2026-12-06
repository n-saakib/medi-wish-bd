package bd.mediwish.order;

/** A Product, price, offer, total or account cart differs from what the shopper reviewed; nothing was written. */
public final class CheckoutChangedException extends RuntimeException {
    CheckoutChangedException() {}
}
