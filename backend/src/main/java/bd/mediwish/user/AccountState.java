package bd.mediwish.user;

/**
 * The account states: {@code ACTIVE} (Ticket 11), {@code CLOSURE_REQUESTED} (Ticket 46: closing, with unfinished work)
 * and the terminal {@code CLOSED} (Ticket 47: profile, address book, cart and credentials removed; nothing leaves it).
 */
public enum AccountState {
    ACTIVE, CLOSURE_REQUESTED, CLOSED
}
