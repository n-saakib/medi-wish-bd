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

/** Ticket 34 U-B1: the queue's two query keys, the Order id path segment and the confirm body (contract 4.1, 4.4). */
class StaffOrderRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    // U-B1
    @Test
    void theQueueTakesOnlyAKnownStatusAndACanonicalPage() {
        assertThat(StaffOrderRequests.queue(query())).isEqualTo(new StaffOrderRequests.Queue(null, 0));
        assertThat(StaffOrderRequests.queue(query("status", "PLACED")))
                .isEqualTo(new StaffOrderRequests.Queue("PLACED", 0));
        assertThat(StaffOrderRequests.queue(query("status", "CONFIRMED", "page", "3")))
                .isEqualTo(new StaffOrderRequests.Queue("CONFIRMED", 3));
        assertThat(StaffOrderRequests.queue(query("page", "999999999")).page()).isEqualTo(999_999_999);

        for (String[] bad : new String[][] {{"status", "placed"}, {"status", ""}, {"status", "ALL"},
                {"status", "DELIVERED"}, {"page", "-1"}, {"page", "01"}, {"page", ""}, {"page", "1000000000"},
                {"page", "1.0"}, {"size", "50"}, {"sort", "placedAt"}, {"trackingNumber", "MW-7K3Q-92XD"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        var repeated = new LinkedMultiValueMap<String, String>();
        repeated.put("status", List.of("PLACED", "PLACED"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).isInstanceOf(InvalidRequestException.class);
        var pages = new LinkedMultiValueMap<String, String>();
        pages.put("page", List.of("0", "1"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(pages)).isInstanceOf(InvalidRequestException.class);
    }

    // U-B1
    @Test
    void onlyALowerCaseCanonicalUuidNamesAnOrder() {
        UUID id = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
        assertThat(StaffOrderRequests.orderId(id.toString())).isEqualTo(id);
        for (String bad : new String[] {id.toString().toUpperCase(), "not-a-uuid", "notification-status",
                "MW-7K3Q-92XD", "3f0e3c1a6b0e4a519c392f0b8d1f7a10", "{" + id + "}", id + " ", ""}) {
            assertThatThrownBy(() -> StaffOrderRequests.orderId(bad)).as(bad)
                    .isInstanceOf(OrderNotFoundException.class);
        }
    }

    // U-B1
    @Test
    void theConfirmBodyIsExactlyOneNonNegativeIntegerVersion() {
        assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":0}"))).isZero();
        assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":7}"))).isEqualTo(7);
        assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":9007199254740991}")))
                .isEqualTo(9_007_199_254_740_991L);

        for (String bad : new String[] {"{}", "[]", "null", "0", "\"0\"", "{\"version\":\"0\"}",
                "{\"version\":-1}", "{\"version\":1.5}", "{\"version\":1.0}", "{\"version\":null}",
                "{\"version\":true}", "{\"version\":9007199254740992}", "{\"version\":1e3}",
                "{\"version\":123456789012345678901234567890}", "{\"version\":0,\"status\":\"CONFIRMED\"}",
                "{\"Version\":0}", "{\"version\":{}}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.confirmVersion(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.confirmVersion(null)).isInstanceOf(InvalidRequestException.class);
    }

    private static LinkedMultiValueMap<String, String> query(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }
}
