package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.json.JsonMapper;

import java.util.Arrays;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 33 U-B1 and U-B2: the history's {@code page} key and the detail path's Order id (contract 4.4). Ticket 38 U-B2:
 * the cancellation body is exactly {@code {}}. Ticket 35 U-B2: the refund request body (A2, T37-REASON).
 */
class OrderHistoryRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    // Ticket 38 U-B2 (D5)
    @Test
    void theCancellationBodyIsExactlyAnEmptyObject() {
        OrderHistoryRequests.cancel(JSON.readTree("{}"));
        OrderHistoryRequests.cancel(JSON.readTree(" { } "));
        for (String bad : new String[] {"{\"version\":1}", "{\"reason\":\"x\"}", "{\"x\":true}", "[]", "null",
                "\"\"", "0"}) {
            assertThatThrownBy(() -> OrderHistoryRequests.cancel(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> OrderHistoryRequests.cancel(null)).isInstanceOf(InvalidRequestException.class);
    }

    // U-B1
    @Test
    void pageIsAbsentOrOneCanonicalNumberUpToNineDigits() {
        assertThat(OrderHistoryRequests.page(new LinkedMultiValueMap<>())).isZero();
        assertThat(OrderHistoryRequests.page(query("page", "0"))).isZero();
        assertThat(OrderHistoryRequests.page(query("page", "1"))).isOne();
        assertThat(OrderHistoryRequests.page(query("page", "999999999"))).isEqualTo(999_999_999);
    }

    // U-B1
    @Test
    void anyOtherPageValueOrKeyIsAnInvalidRequest() {
        for (String bad : new String[] {"-1", "01", "1.0", " 1", "1 ", "1e3", "abc", "", "1000000000", "+1", "٣"}) {
            assertThatThrownBy(() -> OrderHistoryRequests.page(query("page", bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> OrderHistoryRequests.page(query("page", (String) null)))
                .isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> OrderHistoryRequests.page(query("page", "0", "1")))
                .isInstanceOf(InvalidRequestException.class);
        for (String key : new String[] {"userId", "size", "sort", "Page"}) {
            assertThatThrownBy(() -> OrderHistoryRequests.page(query(key, "0"))).as(key)
                    .isInstanceOf(InvalidRequestException.class);
            var withPage = query("page", "0");
            withPage.add(key, "0");
            assertThatThrownBy(() -> OrderHistoryRequests.page(withPage)).as(key + " beside page")
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // U-B2
    @Test
    void anOrderIdIsALowerCaseCanonicalUuidAndAnythingElseIsNotFound() {
        String id = "3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c";
        assertThat(OrderHistoryRequests.orderId(id)).isEqualTo(UUID.fromString(id));
        for (String bad : new String[] {id.toUpperCase(), "{" + id + "}", id.replace("-", ""), id.substring(1),
                id + "0", "", "..", "not-a-uuid", " " + id, id.replace("-4e8a-", "-4e8a")}) {
            assertThatThrownBy(() -> OrderHistoryRequests.orderId(bad)).as(bad)
                    .isInstanceOf(OrderNotFoundException.class);
        }
        assertThatThrownBy(() -> OrderHistoryRequests.orderId(null)).isInstanceOf(OrderNotFoundException.class);
    }

    private static MultiValueMap<String, String> query(String key, String... values) {
        var query = new LinkedMultiValueMap<String, String>();
        query.put(key, Arrays.asList(values));
        return query;
    }

    // Ticket 35 U-B2 (A2, T37-REASON)
    @Test
    void theRefundBodyIsExactlyOneStrippedReason() {
        var json = JsonMapper.builder().build();
        assertThat(OrderHistoryRequests.refundReason(json.readTree("{\"reason\":\"  Wrong strip\\n \"}")))
                .isEqualTo("Wrong strip");
        assertThat(OrderHistoryRequests.refundReason(json.readTree("{\"reason\":\"a\\nb\"}"))).isEqualTo("a\nb");
        assertThat(OrderHistoryRequests.refundReason(json.readTree("{\"reason\":\"" + "n".repeat(500) + "\"}")))
                .hasSize(500);
        for (String bad : new String[] {"{}", "[]", "null", "\"x\"", "{\"reason\":null}", "{\"reason\":7}",
                "{\"reason\":\"\"}", "{\"reason\":\" \\n \"}", "{\"reason\":\"" + "n".repeat(501) + "\"}",
                "{\"reason\":\"a\\rb\"}", "{\"reason\":\"a\\u0000b\"}", "{\"reason\":\"a\\ud800b\"}",
                "{\"reason\":\"x\",\"amount\":\"1.00\"}", "{\"Reason\":\"x\"}"}) {
            assertThatThrownBy(() -> OrderHistoryRequests.refundReason(json.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> OrderHistoryRequests.refundReason(null)).isInstanceOf(InvalidRequestException.class);
    }
}
