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
    /** Ticket 40: written by every pickup; channels as {@code ORDER_PLACED}, the cash to collect is the Order total. */
    ORDER_OUT_FOR_DELIVERY
}
