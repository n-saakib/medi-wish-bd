package bd.mediwish.order;

/**
 * No Order matches the lookup, answered as one bounded {@code 404 NOT_FOUND}. Ticket 33: the signed-in User has no
 * Order with this id (another User's Order, a guest Order, an unknown id and a malformed id all raise it). Ticket 26:
 * no Order has the requested Tracking Number in the staff notification-status lookup. It carries no value, so the
 * answer never echoes the id or Tracking Number.
 */
public final class OrderNotFoundException extends RuntimeException {}
