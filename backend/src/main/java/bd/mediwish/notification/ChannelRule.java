package bd.mediwish.notification;

import java.util.List;

/**
 * Which channels an event is delivered on (E11, D4). No setting or preference is consulted. {@code ORDER_PLACED},
 * Ticket 37's {@code ORDER_REJECTED}, Ticket 40's {@code ORDER_OUT_FOR_DELIVERY} and Ticket 41's
 * {@code ORDER_DELIVERED}, {@code ORDER_DELIVERY_FAILED} and {@code ORDER_RETURNED} (OD1), Ticket 38's
 * {@code ORDER_CANCELLED}, Ticket 39's {@code ORDER_REVISED}, Ticket 35's {@code REFUND_REQUESTED},
 * {@code REFUND_APPROVED} and {@code REFUND_REJECTED} (OD7) and Ticket 36's {@code REFUND_COMPLETED}: SMS to the
 * Order's delivery mobile always, and email only when the Order's owning account has an email at fan-out (guests get
 * SMS only; a guest checkout email is not used). {@code ORDER_CONFIRMED} (Ticket 34): email only; its row is written
 * only when the customer has an email. Rule: every type yields at least one channel for each Order its row is written
 * for, so no written event can stay without a delivery.
 */
final class ChannelRule {
    private ChannelRule() {}

    static List<NotificationChannel> channels(NotificationEventType type, boolean ownerHasEmail) {
        return switch (type) {
            case ORDER_PLACED, ORDER_REJECTED, ORDER_OUT_FOR_DELIVERY, ORDER_DELIVERED, ORDER_DELIVERY_FAILED,
                 ORDER_RETURNED, ORDER_CANCELLED, ORDER_REVISED, REFUND_REQUESTED, REFUND_APPROVED, REFUND_REJECTED,
                 REFUND_COMPLETED -> ownerHasEmail
                    ? List.of(NotificationChannel.SMS, NotificationChannel.EMAIL)
                    : List.of(NotificationChannel.SMS);
            case ORDER_CONFIRMED -> List.of(NotificationChannel.EMAIL);
        };
    }
}
