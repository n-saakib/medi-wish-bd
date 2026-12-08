package bd.mediwish.notification;

/** Delivery states; mirrors {@code ck_notification_deliveries_state}. {@code SENT}, {@code FAILED} and {@code UNKNOWN} are terminal. */
enum DeliveryState {
    PENDING,
    SENDING,
    SENT,
    FAILED,
    UNKNOWN
}
