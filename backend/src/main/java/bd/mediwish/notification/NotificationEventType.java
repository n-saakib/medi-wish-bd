package bd.mediwish.notification;

/**
 * Outbox event types this worker fans out; mirrors {@code ck_outbox_events_type}. A later event adds its constant here,
 * which {@link ChannelRule} and {@link OrderMessages} must then handle (their switches are exhaustive). Stored types not
 * listed here are never selected and stay {@code QUEUED}.
 */
enum NotificationEventType {
    ORDER_PLACED,
    /** Ticket 34: written only for an account Order whose customer has an email at confirmation. */
    ORDER_CONFIRMED
}
