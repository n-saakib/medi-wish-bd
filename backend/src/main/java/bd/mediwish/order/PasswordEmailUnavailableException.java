package bd.mediwish.order;

/**
 * Ticket 32: the guest password email cannot be sent for this Order now: the Admin option is off or the Order has no
 * checkout email ({@code 409 PASSWORD_EMAIL_UNAVAILABLE}). Nothing was written.
 */
public final class PasswordEmailUnavailableException extends RuntimeException {
    PasswordEmailUnavailableException() {}
}
