package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import org.springframework.util.LinkedMultiValueMap;
import tools.jackson.databind.json.JsonMapper;

import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 40: the delivery list's exact query (contract 4.5) and the pickup body. Ticket 41 U-B2: the delivered body is
 * exactly the version; the failed body is the version and a note under the reason rule.
 */
class DeliveryOrderRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void theListTakesExactlyARequiredStatusAndAnOptionalCanonicalPage() {
        assertThat(DeliveryOrderRequests.list(query("status", "READY_FOR_DELIVERY")))
                .isEqualTo(new DeliveryOrderRequests.Query("READY_FOR_DELIVERY", 0));
        assertThat(DeliveryOrderRequests.list(query("status", "OUT_FOR_DELIVERY", "page", "3")))
                .isEqualTo(new DeliveryOrderRequests.Query("OUT_FOR_DELIVERY", 3));
        for (String outcome : new String[] {"FAILED_DELIVERY", "DELIVERED", "RETURNED"}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.list(query("status", outcome))).as(outcome)
                    .isInstanceOf(InvalidRequestException.class);
        }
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

    // Ticket 41 U-B2 (D5): one row or two per parser shows it is wired to the staff rule, whose version and note
    // tables are in StaffOrderRequestsTest.
    @Test
    void theThreeCommandBodiesFollowTheStaffVersionAndNoteRules() {
        assertThat(DeliveryOrderRequests.pickupVersion(JSON.readTree("{\"version\":7}"))).isEqualTo(7);
        assertThat(DeliveryOrderRequests.deliveredVersion(JSON.readTree("{\"version\":8}"))).isEqualTo(8);
        assertThat(DeliveryOrderRequests.failedBody(JSON.readTree("{\"version\":8,\"note\":\" Gate locked.\\n \"}")))
                .isEqualTo(new StaffOrderRequests.Failed(8, "Gate locked."));
        for (String bad : new String[] {"{\"version\":-1}", "{\"version\":7,\"deliveryPersonId\":\"x\"}"}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.pickupVersion(JSON.readTree(bad))).as("pickup " + bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"{\"version\":-1}", "{\"version\":8,\"note\":\"x\"}"}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.deliveredVersion(JSON.readTree(bad))).as("delivered " + bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"{\"version\":8}", "{\"version\":8,\"note\":\"  \"}"}) {
            assertThatThrownBy(() -> DeliveryOrderRequests.failedBody(JSON.readTree(bad))).as("failed " + bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    private static LinkedMultiValueMap<String, String> query(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }
}
