package bd.mediwish.notification;

import org.junit.jupiter.api.Test;

import static bd.mediwish.notification.NotificationChannel.EMAIL;
import static bd.mediwish.notification.NotificationChannel.SMS;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 U-N7, Ticket 34 U-B4, Ticket 37 U-B5, Ticket 40, Ticket 41 U-B8, Ticket 38 U-B6 and Ticket 39 U-B9: channels per event;
 * no preference is consulted.
 */
class ChannelRuleTest {
    // U-N7
    @Test
    void smsAlwaysAndEmailOnlyWhenTheOwnerHasOne() {
        // A guest Order and an account without email both reach fan-out as ownerHasEmail = false.
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_PLACED, false)).containsExactly(SMS);
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_PLACED, true)).containsExactly(SMS, EMAIL);
    }

    // U-B5
    @Test
    void aRejectionNoticeUsesTheOrderPlacedChannels() {
        for (boolean ownerHasEmail : new boolean[] {false, true}) {
            assertThat(ChannelRule.channels(NotificationEventType.ORDER_REJECTED, ownerHasEmail))
                    .isEqualTo(ChannelRule.channels(NotificationEventType.ORDER_PLACED, ownerHasEmail));
        }
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_REJECTED, false)).containsExactly(SMS);
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_REJECTED, true)).containsExactly(SMS, EMAIL);
    }

    // Ticket 40
    @Test
    void anOutForDeliveryNoticeUsesTheOrderPlacedChannels() {
        for (boolean ownerHasEmail : new boolean[] {false, true}) {
            assertThat(ChannelRule.channels(NotificationEventType.ORDER_OUT_FOR_DELIVERY, ownerHasEmail))
                    .isEqualTo(ChannelRule.channels(NotificationEventType.ORDER_PLACED, ownerHasEmail));
        }
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_OUT_FOR_DELIVERY, false)).containsExactly(SMS);
    }

    // Ticket 38 U-B6 (D12)
    @Test
    void aCancellationNoticeUsesTheOrderPlacedChannels() {
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_CANCELLED, false)).containsExactly(SMS);
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_CANCELLED, true)).containsExactly(SMS, EMAIL);
    }

    // Ticket 39 U-B9 (A5)
    @Test
    void aRevisionNoticeUsesTheOrderPlacedChannels() {
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_REVISED, false)).containsExactly(SMS);
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_REVISED, true)).containsExactly(SMS, EMAIL);
    }

    // Ticket 41 U-B8 (OD1)
    @Test
    void theDeliveryOutcomeNoticesUseTheOrderPlacedChannels() {
        for (var type : new NotificationEventType[] {NotificationEventType.ORDER_DELIVERED,
                NotificationEventType.ORDER_DELIVERY_FAILED, NotificationEventType.ORDER_RETURNED}) {
            assertThat(ChannelRule.channels(type, false)).as(type.name()).containsExactly(SMS);
            assertThat(ChannelRule.channels(type, true)).as(type.name()).containsExactly(SMS, EMAIL);
        }
    }

    // Ticket 35 U-B8 (OD7), Ticket 36 U-B8 (D14): the refund notices use the ORDER_PLACED channels, so a guest gets SMS only.
    @Test
    void theRefundNoticesUseTheOrderPlacedChannels() {
        for (var type : new NotificationEventType[] {NotificationEventType.REFUND_REQUESTED,
                NotificationEventType.REFUND_APPROVED, NotificationEventType.REFUND_REJECTED,
                NotificationEventType.REFUND_COMPLETED}) {
            assertThat(ChannelRule.channels(type, false)).as(type.name()).containsExactly(SMS);
            assertThat(ChannelRule.channels(type, true)).as(type.name()).containsExactly(SMS, EMAIL);
        }
    }

    // U-B4
    @Test
    void anOrderConfirmationIsEmailOnly() {
        // The row is written only when the customer has an email; the rule itself does not depend on the flag.
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_CONFIRMED, true)).containsExactly(EMAIL);
        assertThat(ChannelRule.channels(NotificationEventType.ORDER_CONFIRMED, false)).containsExactly(EMAIL);
    }

    /** Ticket 26 section 2.4 as changed by Ticket 34 D9: at least one channel for every Order a row is written for. */
    // U-B4
    @Test
    void everyEventTypeYieldsAChannelForTheOrdersItsRowIsWrittenFor() {
        for (var type : NotificationEventType.values()) {
            boolean[] written = switch (type) {
                case ORDER_PLACED -> new boolean[] {false, true};   // every placed Order, guest or account
                case ORDER_CONFIRMED -> new boolean[] {true};       // only an account Order whose customer has an email
                case ORDER_REJECTED -> new boolean[] {false, true}; // every rejected Order, guest or account
                case ORDER_OUT_FOR_DELIVERY -> new boolean[] {false, true}; // every pickup and retry
                case ORDER_DELIVERED, ORDER_DELIVERY_FAILED, ORDER_RETURNED -> new boolean[] {false, true}; // Ticket 41
                case ORDER_CANCELLED -> new boolean[] {false, true}; // Ticket 38: every cancellation, guest or account
                // Ticket 39: every revision, guest or account; Ticket 35 and Ticket 36: account and guest Orders
                // alike (excess creation and withdrawal write no row).
                case ORDER_REVISED, REFUND_REQUESTED, REFUND_APPROVED, REFUND_REJECTED, REFUND_COMPLETED ->
                        new boolean[] {false, true};
            };
            for (boolean ownerHasEmail : written) {
                assertThat(ChannelRule.channels(type, ownerHasEmail)).as(type + " " + ownerHasEmail).isNotEmpty();
            }
        }
    }
}
