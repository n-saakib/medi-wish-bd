package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import org.springframework.util.LinkedMultiValueMap;
import tools.jackson.databind.json.JsonMapper;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 40: the delivery list's exact query (contract 4.5), the Order id segment and the pickup body. */
class DeliveryOrderRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void theListTakesExactlyARequiredStatusAndAnOptionalCanonicalPage() {
        assertThat(DeliveryOrderRequests.list(query("status", "READY_FOR_DELIVERY")))
                .isEqualTo(new DeliveryOrderRequests.Query("READY_FOR_DELIVERY", 0));
        assertThat(DeliveryOrderRequests.list(query("status", "OUT_FOR_DELIVERY", "page", "3")))
                .isEqualTo(new DeliveryOrderRequests.Query("OUT_FOR_DELIVERY", 3));
        assertThat(DeliveryOrderRequests.list(query("status", "OUT_FOR_DELIVERY", "page", "999999999")).page())
                .isEqualTo(999_999_999);

        for (String[] bad : new String[][] {{}, {"page", "0"}, {"status", ""}, {"status", "ready_for_delivery"},
                {"status", "PLACED"}, {"status", "CONFIRMED"}, {"status", "CANCELLED"},
                {"status", "READY_FOR_DELIVERY", "page", "-1"}, {"status", "READY_FOR_DELIVERY", "page", "abc"},
                {"status", "READY_FOR_DELIVERY", "page", "01"}, {"status", "READY_FOR_DELIVERY", "page", ""},
                {"status", "READY_FOR_DELIVERY", "page", "1000000000"},
                {"status", "READY_FOR_DELIVERY", "size", "20"}, {"status", "READY_FOR_DELIVERY", "review", "PENDING"}}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.list(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String key : new String[] {"status", "page"}) {
            var repeated = query("status", "READY_FOR_DELIVERY");
            repeated.put(key, List.of(key.equals("status") ? "READY_FOR_DELIVERY" : "0", "1"));
            assertThatThrownBy(() -> DeliveryOrderRequests.list(repeated)).as(key)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    @Test
    void theOrderIdIsALowerCaseCanonicalUuidElseNotFound() {
        String id = "3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10";
        assertThat(DeliveryOrderRequests.orderId(id)).isEqualTo(UUID.fromString(id));
        for (String bad : new String[] {id.toUpperCase(), id.replace("-", ""), "abc", ""}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.orderId(bad)).as(bad)
                    .isInstanceOf(OrderNotFoundException.class);
        }
    }

    @Test
    void thePickupBodyIsExactlyTheVersion() {
        assertThat(DeliveryOrderRequests.pickupVersion(JSON.readTree("{\"version\":7}"))).isEqualTo(7);
        for (String bad : new String[] {"{}", "{\"version\":-1}", "{\"version\":\"7\"}",
                "{\"version\":7,\"deliveryPersonId\":\"x\"}", "[]", "null"}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.pickupVersion(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    private static LinkedMultiValueMap<String, String> query(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }
}
