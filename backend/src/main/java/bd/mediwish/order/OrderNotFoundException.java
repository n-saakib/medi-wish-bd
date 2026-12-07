package bd.mediwish.order;

/**
 * Ticket 33: the signed-in User has no Order with this id. Another User's Order, a guest Order, an unknown id and a
 * malformed id all raise it, so they share one {@code 404 NOT_FOUND} answer. It carries no value.
 */
public final class OrderNotFoundException extends RuntimeException {}
