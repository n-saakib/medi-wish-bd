package bd.mediwish.notification;

import org.junit.jupiter.api.Test;

import java.util.List;

import static bd.mediwish.notification.NotificationChannel.EMAIL;
import static bd.mediwish.notification.NotificationChannel.SMS;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 U-N7, Ticket 34 U-B4, Ticket 37 U-B5, Ticket 40, Ticket 41 U-B8, Ticket 38 U-B6, Ticket 39 U-B9,
 * Ticket 35 U-B8 and Ticket 36 U-B8: channels per event; no preference is consulted.
 */
class ChannelRuleTest {
    private record Row(NotificationEventType type, List<NotificationChannel> withoutEmail,
                       List<NotificationChannel> withEmail) {}

    // A guest Order and an account without email both reach fan-out as ownerHasEmail = false. A confirmation is email
    // only: its row is written only when the customer has an email, and the rule does not depend on the flag.
    @Test
    void everyEventTypeHasItsChannelsWithAndWithoutAnEmail() {
        var rows = List.of(
                new Row(NotificationEventType.ORDER_PLACED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_CONFIRMED, List.of(EMAIL), List.of(EMAIL)),
                new Row(NotificationEventType.ORDER_REJECTED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_OUT_FOR_DELIVERY, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_DELIVERED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_DELIVERY_FAILED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_RETURNED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_CANCELLED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.ORDER_REVISED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.REFUND_REQUESTED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.REFUND_APPROVED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.REFUND_REJECTED, List.of(SMS), List.of(SMS, EMAIL)),
                new Row(NotificationEventType.REFUND_COMPLETED, List.of(SMS), List.of(SMS, EMAIL)));
        assertThat(rows).extracting(Row::type).containsExactly(NotificationEventType.values());

        for (var row : rows) {
            assertThat(ChannelRule.channels(row.type(), false)).as("%s without an email", row.type())
                    .isEqualTo(row.withoutEmail());
            assertThat(ChannelRule.channels(row.type(), true)).as("%s with an email", row.type())
                    .isEqualTo(row.withEmail());
        }
    }
}
