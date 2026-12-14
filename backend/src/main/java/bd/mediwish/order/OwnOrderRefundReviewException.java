package bd.mediwish.order;

/**
 * Ticket 35 D18 [OD13]: a staff member may not approve or reject a refund request on an Order they placed as its
 * customer; Ticket 36 D9 extends this to recording its Refund. Answered as the bounded {@code 403 ACCESS_DENIED} of a wrong role; it carries no value.
 */
public final class OwnOrderRefundReviewException extends RuntimeException {}
