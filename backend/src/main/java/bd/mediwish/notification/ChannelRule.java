package bd.mediwish.notification;

import java.util.List;

/**
 * Which channels an event is delivered on (E11, D4): SMS to the Order's delivery mobile always; email only when the
 * Order's owning account has an email at fan-out. Guests get SMS only. No setting or preference is consulted, and every
 * event type includes SMS, so no supported event can stay without a delivery.
 */
final class ChannelRule {
    private ChannelRule() {}

    static List<NotificationChannel> channels(NotificationEventType type, boolean ownerHasEmail) {
        return switch (type) {
            case ORDER_PLACED -> ownerHasEmail ? List.of(NotificationChannel.SMS, NotificationChannel.EMAIL)
                    : List.of(NotificationChannel.SMS);
        };
    }
}
