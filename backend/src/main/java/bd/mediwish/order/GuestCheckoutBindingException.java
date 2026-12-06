package bd.mediwish.order;

/** A guest placement without exactly one usable {@code MW_GUEST_CHECKOUT} cookie ({@code 403 ACCESS_DENIED}). */
public final class GuestCheckoutBindingException extends RuntimeException {
    GuestCheckoutBindingException() {}
}
