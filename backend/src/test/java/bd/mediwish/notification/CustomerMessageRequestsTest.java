package bd.mediwish.notification;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.notification.CustomerMessageViews.MessageKey;
import bd.mediwish.order.OrderNotFoundException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 52 U1: the Ticket 33 Order id rule and the strict follow-up body (plan 4.2). */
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
    void oneToEightDistinctKnownPairsAreAccepted() {
        assertThat(parse("{\"messages\":[{\"event\":\"ORDER_CONFIRMED\",\"channel\":\"EMAIL\"}]}"))
                .containsExactly(new MessageKey(NotificationEventType.ORDER_CONFIRMED, NotificationChannel.EMAIL));
        var all = new ArrayList<String>();
        var expected = new ArrayList<MessageKey>();
        for (var event : NotificationEventType.values()) {
            for (var channel : NotificationChannel.values()) {
                all.add("{\"channel\":\"" + channel + "\",\"event\":\"" + event + "\"}");
                expected.add(new MessageKey(event, channel));
            }
        }
        assertThat(CustomerMessageRequests.MAX_MESSAGES).isEqualTo(8);
        assertThat(parse("{\"messages\":[" + String.join(",", all) + "]}")).containsExactlyElementsOf(expected);
    }

    @Test
    void anyOtherBodyIsInvalid() {
        String pair = "{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\"}";
        var nine = new ArrayList<String>();
        for (var event : NotificationEventType.values()) {
            for (var channel : NotificationChannel.values()) {
                nine.add("{\"event\":\"" + event + "\",\"channel\":\"" + channel + "\"}");
            }
        }
        nine.add(pair);
        for (String body : List.of("{}", "[]", "null", "\"x\"", "{\"messages\":null}", "{\"messages\":{}}",
                "{\"messages\":[]}", "{\"messages\":\"ORDER_PLACED\"}", "{\"messages\":[" + pair + "],\"extra\":1}",
                "{\"messages\":[" + String.join(",", nine) + "]}", "{\"messages\":[" + pair + "," + pair + "]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\",\"id\":\"x\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\"}]}", "{\"messages\":[{\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_SHIPPED\",\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"PUSH\"}]}",
                "{\"messages\":[{\"event\":\"order_placed\",\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"sms\"}]}",
                "{\"messages\":[{\"event\":null,\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":1}]}",
                "{\"messages\":[\"ORDER_PLACED/SMS\"]}", "{\"messages\":[null]}")) {
            assertThatThrownBy(() -> parse(body)).as(body).isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> CustomerMessageRequests.followUp(null)).isInstanceOf(InvalidRequestException.class);
    }

    private static List<MessageKey> parse(String body) {
        return CustomerMessageRequests.followUp(JSON.readTree(body));
    }
}
