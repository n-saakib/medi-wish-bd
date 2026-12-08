package bd.mediwish.notification;

import org.junit.jupiter.api.Test;

import static bd.mediwish.notification.NotificationChannel.EMAIL;
import static bd.mediwish.notification.NotificationChannel.SMS;
import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 26 U-N7: channels per event; no preference is consulted. */
class ChannelRuleTest {
    // U-N7
    @Test
    void smsAlwaysAndEmailOnlyWhenTheOwnerHasOne() {
        // A guest Order and an account without email both reach fan-out as ownerHasEmail = false.
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_PLACED, false)).containsExactly(SMS);
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_PLACED, true)).containsExactly(SMS, EMAIL);
    }

    @Test
    void everyEventTypeIncludesSms() {
        for (var type : NotificationEventType.values()) {
            assertThat(ChannelRule.channels(type, false)).as(type.name()).contains(SMS);
            assertThat(ChannelRule.channels(type, true)).as(type.name()).contains(SMS);
        }
    }
}
