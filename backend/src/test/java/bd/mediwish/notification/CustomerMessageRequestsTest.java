package bd.mediwish.notification;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.notification.CustomerMessageViews.MessageKey;
import bd.mediwish.order.OrderNotFoundException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 52 U1 (amended 2026-12-10 after Ticket 41): the Ticket 33 Order id rule, the strict follow-up body of 1 to 200
 * unique {@code (event, channel, occurrence)} triples (plan 4.2), and the bounds of the contract fixture.
 */
class CustomerMessageRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void onlyALowerCaseCanonicalUuidNamesAnOrder() {
        UUID id = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
        assertThat(CustomerMessageRequests.orderId(id.toString())).isEqualTo(id);
        for (String bad : new String[] {id.toString().toUpperCase(), "{" + id + "}", "3f0e3c1a6b0e4a519c392f0b8d1f7a10",
                "3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a1", "not-a-uuid", "", null}) {
            assertThatThrownBy(() -> CustomerMessageRequests.orderId(bad)).as(String.valueOf(bad))
                    .isInstanceOf(OrderNotFoundException.class);
        }
    }

    @Test
    void oneTo200UniqueTriplesOfEveryEventChannelAndOccurrenceAreAccepted() {
        assertThat(CustomerMessageRequests.MAX_MESSAGES).isEqualTo(200);
        assertThat(CustomerMessageRequests.MAX_OCCURRENCE).isEqualTo(200);
        assertThat(parse("{\"messages\":[" + triple("ORDER_CONFIRMED", "EMAIL", "1") + "]}")).as("one triple")
                .containsExactly(key(NotificationEventType.ORDER_CONFIRMED, NotificationChannel.EMAIL, 1));
        var all = new ArrayList<String>();
        var expected = new ArrayList<MessageKey>();
        for (var event : NotificationEventType.values()) {
            for (var channel : NotificationChannel.values()) {
                all.add("{\"occurrence\":1,\"channel\":\"" + channel + "\",\"event\":\"" + event + "\"}");
                expected.add(key(event, channel, 1));
            }
        }
        assertThat(parse("{\"messages\":[" + String.join(",", all) + "]}")).as("every event and channel")
                .containsExactlyElementsOf(expected);
        var most = new ArrayList<String>();
        var mostExpected = new ArrayList<MessageKey>();
        for (int occurrence = 1; occurrence <= 200; occurrence++) {
            most.add(triple("ORDER_OUT_FOR_DELIVERY", "EMAIL", Integer.toString(occurrence)));
            mostExpected.add(key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.EMAIL, occurrence));
        }
        assertThat(parse("{\"messages\":[" + String.join(",", most) + "]}")).as("200 triples")
                .containsExactlyElementsOf(mostExpected);
        assertThat(parse("{\"messages\":[" + triple("ORDER_OUT_FOR_DELIVERY", "SMS", "1") + ","
                + triple("ORDER_OUT_FOR_DELIVERY", "SMS", "2") + "]}")).as("one event and channel, two occurrences")
                .containsExactly(key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 1),
                        key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 2));
    }

    @Test
    void anyOtherBodyIsInvalid() {
        String one = triple("ORDER_PLACED", "SMS", "1");
        var tooMany = new ArrayList<String>();
        for (int occurrence = 1; occurrence <= 200; occurrence++) {
            tooMany.add(triple("ORDER_DELIVERY_FAILED", "SMS", Integer.toString(occurrence)));
        }
        tooMany.add(one);
        var bodies = new ArrayList<>(List.of("{}", "[]", "null", "\"x\"", "{\"messages\":null}", "{\"messages\":{}}",
                "{\"messages\":[]}", "{\"messages\":\"ORDER_PLACED\"}", "{\"messages\":[" + one + "],\"extra\":1}",
                "{\"messages\":[" + String.join(",", tooMany) + "]}", "{\"messages\":[" + one + "," + one + "]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\",\"occurrence\":1,\"id\":\"x\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"occurrence\":1}]}",
                "{\"messages\":[{\"channel\":\"SMS\",\"occurrence\":1}]}",
                "{\"messages\":[" + triple("ORDER_SHIPPED", "SMS", "1") + "]}",
                "{\"messages\":[" + triple("ORDER_PLACED", "PUSH", "1") + "]}",
                "{\"messages\":[" + triple("order_placed", "SMS", "1") + "]}",
                "{\"messages\":[" + triple("ORDER_PLACED", "sms", "1") + "]}",
                "{\"messages\":[{\"event\":null,\"channel\":\"SMS\",\"occurrence\":1}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":null,\"occurrence\":1}]}",
                "{\"messages\":[{\"event\":1,\"channel\":\"SMS\",\"occurrence\":1}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":1,\"occurrence\":1}]}",
                "{\"messages\":[\"ORDER_PLACED/SMS/1\"]}", "{\"messages\":[null]}"));
        for (String occurrence : List.of("0", "-1", "201", "\"1\"", "1.0", "1.5", "true", "null", "4294967297",
                "99999999999999999999", "[1]", "{}", "1e0", "1E2")) {
            bodies.add("{\"messages\":[" + triple("ORDER_PLACED", "SMS", occurrence) + "]}");
        }
        for (String body : bodies) {
            assertThatThrownBy(() -> parse(body)).as(body).isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> CustomerMessageRequests.followUp(null)).isInstanceOf(InvalidRequestException.class);
    }

    @Test
    void theLargestValidBodyFitsTheSharedSixteenKibLimit() throws Exception {
        var bounds = contract().get("bounds");
        var longest = NotificationEventType.ORDER_OUT_FOR_DELIVERY.name();
        for (var event : NotificationEventType.values()) {
            if (event.name().length() > longest.length()) longest = event.name();
        }
        var triples = new ArrayList<String>();
        for (int i = 0; i < CustomerMessageRequests.MAX_MESSAGES; i++) {
            triples.add(triple(longest, "EMAIL", Integer.toString(CustomerMessageRequests.MAX_OCCURRENCE)));
        }
        int bytes = ("{\"messages\":[" + String.join(",", triples) + "]}").getBytes(StandardCharsets.UTF_8).length;
        // A literal: AuthRequestBodyLimitFilter.MAX_BODY_BYTES is package-private in web; its own test pins 16 KiB.
        // 200 triples of 69 bytes, 199 commas and the 15-byte envelope (the size bound, not a unique body).
        assertThat(bytes).isEqualTo(bounds.get("largestFollowUpBytes").asInt()).isEqualTo(14_014)
                .isLessThanOrEqualTo(16 * 1024);
        assertThat(bounds.get("followUpBytes").asInt()).isEqualTo(16 * 1024);
        assertThat(bounds.get("followUpMessages").asInt()).isEqualTo(CustomerMessageRequests.MAX_MESSAGES);
        assertThat(bounds.get("maxOccurrence").asInt()).isEqualTo(CustomerMessageRequests.MAX_OCCURRENCE);
        assertThat(parse(contract().get("followUp").toString()))
                .containsExactly(key(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 1));
    }

    /**
     * D14: the most items one Order can hold within the 200-entry History bound (Ticket 41 C14). History is Placed,
     * Confirmed, Ready, Out (4) plus 2 per failed attempt and retry, so an Order left Out holds 1 placed, 1 confirmed,
     * 99 out-for-delivery and 98 delivery-failed events; each gives its {@link ChannelRule} channels with an email on
     * file. A channel rule that adds a channel, or a different History bound, changes the result and fails this test.
     */
    @Test
    void theReadBoundIsRecomputedFromTheHistoryBoundAndTheChannelRule() throws Exception {
        var bounds = contract().get("bounds");
        int history = bounds.get("historyEntries").asInt();
        int retries = (history - 4) / 2;
        int items = ChannelRule.channels(NotificationEventType.ORDER_PLACED, true).size()
                + ChannelRule.channels(NotificationEventType.ORDER_CONFIRMED, true).size()
                + (retries + 1) * ChannelRule.channels(NotificationEventType.ORDER_OUT_FOR_DELIVERY, true).size()
                + retries * ChannelRule.channels(NotificationEventType.ORDER_DELIVERY_FAILED, true).size()
                // Ticket 39: up to 20 revisions, each with its own ORDER_REVISED notice, outside the History bound.
                + 20 * ChannelRule.channels(NotificationEventType.ORDER_REVISED, true).size();
        assertThat(items).isEqualTo(437).isEqualTo(bounds.get("readItems").asInt());
        assertThat(retries + 1).as("the largest occurrence").isLessThanOrEqualTo(CustomerMessageRequests.MAX_OCCURRENCE);
        assertThat(bounds.get("readBytes").asInt()).isEqualTo(256 * 1024);
    }

    // The event types the follow-up accepts (NotificationEventType mirrors ck_outbox_events_type) and the channels equal
    // the contract fixture's lists, so a later event type must extend the enum, the client labels and the fixture together.
    @Test
    void theEnumsEqualTheContractFixtureLists() throws Exception {
        var contract = contract();
        var events = new ArrayList<String>();
        contract.get("events").forEach(event -> events.add(event.asString()));
        var channels = new ArrayList<String>();
        contract.get("channels").forEach(channel -> channels.add(channel.asString()));

        assertThat(events).hasSize(13)
                .containsExactlyElementsOf(Arrays.stream(NotificationEventType.values()).map(Enum::name).toList());
        assertThat(channels)
                .containsExactlyElementsOf(Arrays.stream(NotificationChannel.values()).map(Enum::name).toList());
    }

    private static JsonNode contract() throws Exception {
        try (var stream = CustomerMessageRequestsTest.class.getResourceAsStream("/contract/customer-messages.json")) {
            assertThat(stream).as("contract fixture").isNotNull();
            return JSON.readTree(stream);
        }
    }

    private static String triple(String event, String channel, String occurrence) {
        return "{\"event\":\"" + event + "\",\"channel\":\"" + channel + "\",\"occurrence\":" + occurrence + "}";
    }

    private static MessageKey key(NotificationEventType event, NotificationChannel channel, int occurrence) {
        return new MessageKey(event, channel, occurrence);
    }

    private static List<MessageKey> parse(String body) {
        return CustomerMessageRequests.followUp(JSON.readTree(body));
    }
}
