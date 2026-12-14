package bd.mediwish.notification;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 U1 (new 2026-12-10 after Ticket 41): the event types the follow-up accepts ({@link NotificationEventType},
 * which mirrors {@code ck_outbox_events_type}) and the channels equal the contract fixture's lists, so a later event
 * type must extend the enum, the client labels and the fixture together (Ticket 38 added {@code ORDER_CANCELLED},
 * Ticket 39 {@code ORDER_REVISED}, Ticket 35 {@code REFUND_REQUESTED}, {@code REFUND_APPROVED} and
 * {@code REFUND_REJECTED} and Ticket 36 {@code REFUND_COMPLETED}: thirteen in all).
 */
class NotificationEventTypeParityTest {
    @Test
    void theEnumsEqualTheContractFixtureLists() throws Exception {
        var contract = CustomerMessageRequestsTest.contract();
        var events = new ArrayList<String>();
        contract.get("events").forEach(event -> events.add(event.asString()));
        var channels = new ArrayList<String>();
        contract.get("channels").forEach(channel -> channels.add(channel.asString()));

        assertThat(events).hasSize(13)
                .containsExactlyElementsOf(Arrays.stream(NotificationEventType.values()).map(Enum::name).toList());
        assertThat(channels)
                .containsExactlyElementsOf(Arrays.stream(NotificationChannel.values()).map(Enum::name).toList());
    }
}
