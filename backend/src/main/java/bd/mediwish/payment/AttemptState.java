package bd.mediwish.payment;

/**
 * The stored state of a Payment Attempt (Ticket 27 D8). {@code INITIATING}: committed, the gateway call is in flight or
 * its process died. {@code OPEN}: the gateway answered with a session URL. {@code UNKNOWN}: the request may have reached
 * the gateway without a usable answer. {@code NOT_OPENED}: the gateway definitively created no session. The first three
 * are live: at most one per Order ({@code uk_payment_attempts_live}).
 */
enum AttemptState {
    INITIATING, OPEN, UNKNOWN, NOT_OPENED;

    boolean live() {
        return this != NOT_OPENED;
    }
}
