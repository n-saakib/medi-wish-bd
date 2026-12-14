package bd.mediwish.notification;

/**
 * Outbox event types this worker fans out; mirrors {@code ck_outbox_events_type}. A later event adds its constant here,
 * which {@link ChannelRule} and {@link OrderMessages} must then handle (their switches are exhaustive). Stored types not
 * listed here are never selected and stay {@code QUEUED}.
 */
enum NotificationEventType {
    ORDER_PLACED,
    /** Ticket 34: written only for an account Order whose customer has an email at confirmation. */
    ORDER_CONFIRMED,
    /** Ticket 37: written by every rejection; channels as {@code ORDER_PLACED}, the reason read at send time. */
    ORDER_REJECTED,
    /**
     * Ticket 40: written by every pickup (Ticket 41: and every retry, so an Order may hold several); channels as
     * {@code ORDER_PLACED}, the cash to collect is the Order total.
     */
    ORDER_OUT_FOR_DELIVERY,
    /** Ticket 41: written by Delivered; channels as {@code ORDER_PLACED}, the Tracking Number only. */
    ORDER_DELIVERED,
    /** Ticket 41: written by every failed attempt (either actor, one per attempt); the Tracking Number only, no note. */
    ORDER_DELIVERY_FAILED,
    /** Ticket 41: written by Returned; channels as {@code ORDER_PLACED}, the Tracking Number only, no refund wording. */
    ORDER_RETURNED,
    /**
     * Ticket 38: written by every customer, guest or staff support cancellation (not by a Ticket 37 rejection); channels
     * as {@code ORDER_PLACED}, the Tracking Number only, never the staff reason.
     */
    ORDER_CANCELLED,
    /**
     * Ticket 39: written by every accepted support-agreed revision (one per revision, so an Order may hold several);
     * channels as {@code ORDER_PLACED}, the Tracking Number only, never the note or the changes.
     */
    ORDER_REVISED,
    /**
     * Ticket 35: written by a customer's refund request only (an excess request writes none, OD18), keyed to the
     * request; channels as {@code ORDER_PLACED}, the Tracking Number only.
     */
    REFUND_REQUESTED,
    /** Ticket 35: written by every approval; channels as {@code ORDER_PLACED}, the approved amount read at send time. */
    REFUND_APPROVED,
    /** Ticket 35: written by every rejection; channels as {@code ORDER_PLACED}, the staff reason read at send time. */
    REFUND_REJECTED,
    /**
     * Ticket 36: written by every recorded Refund, keyed to its request; channels as {@code ORDER_PLACED}, the Tracking
     * Number and the Refund's amount read at send time, never the reference, note or date.
     */
    REFUND_COMPLETED
}
