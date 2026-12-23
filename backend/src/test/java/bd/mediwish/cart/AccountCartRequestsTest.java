package bd.mediwish.cart;

import bd.mediwish.catalog.InvalidCatalogException;
import bd.mediwish.catalog.PublicCartRequests.Line;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/** Ticket 24 U-B13 and U-B14: strict account cart bodies; every failure is a bounded 400 with nothing echoed. */
class AccountCartRequestsTest {
    private static final String ID = "6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11";
    private static final String MERGE = "0b6c8c0e-1d2f-4a3b-8c4d-5e6f7a8b9c0d";
    private static final String SECRET = "Secretmedicine";
    private final JsonMapper json = JsonMapper.builder().build();

    // U-B13
    @Test
    void aLineCommandCarriesOnlyAnIntegralQuantityFromOneToNinetyNine() {
        assertThat(AccountCartRequests.quantity(json.readTree("{\"quantity\":1}"))).isEqualTo(1);
        assertThat(AccountCartRequests.quantity(json.readTree("{\"quantity\":99}"))).isEqualTo(99);
        for (String body : new String[]{"{\"quantity\":0}", "{\"quantity\":100}", "{\"quantity\":\"2\"}",
                "{\"quantity\":2.0}", "{\"quantity\":null}", "{}", "{\"quantity\":1,\"price\":\"1.00\"}",
                "{\"quantity\":1,\"productId\":\"" + ID + "\"}", "[{\"quantity\":1}]",
                "{\"quantity\":1,\"" + SECRET + "\":1}", "{\"quantity\":\"" + SECRET + "\"}"}) {
            assertInvalid(() -> AccountCartRequests.quantity(json.readTree(body)), body);
        }
        assertInvalid(() -> AccountCartRequests.quantity(null), "no body");
    }

    // U-B14
    @Test
    void aMergeCarriesAMergeIdAndOneToFiftyLines() {
        var one = AccountCartRequests.merge(json.readTree(merge("\"" + MERGE.toUpperCase(Locale.ROOT) + "\"", line(ID, 2))));
        assertThat(one.mergeId()).isEqualTo(UUID.fromString(MERGE));
        assertThat(one.lines()).containsExactly(new Line(UUID.fromString(ID), 2));
        var fifty = AccountCartRequests.merge(json.readTree(merge("\"" + MERGE + "\"", lines(50))));
        assertThat(fifty.lines()).hasSize(50);

        String id = "\"" + MERGE + "\"";
        for (String body : new String[]{
                merge(id), merge(id, lines(51)),
                "{\"lines\":[" + line(ID, 1) + "]}", merge("null", line(ID, 1)), merge("\"merge-1\"", line(ID, 1)),
                merge("5", line(ID, 1)), merge("\"" + SECRET + "\"", line(ID, 1)),
                merge(id, line(ID, 1)).replace("}]}", "}],\"replayed\":false}"),
                "{\"mergeId\":" + id + ",\"userId\":\"" + ID + "\",\"lines\":[" + line(ID, 1) + "]}",
                merge(id, "{\"productId\":\"" + ID + "\",\"quantity\":1,\"price\":\"1.00\"}"),
                merge(id, line(ID, 1), line(ID, 2)), merge(id, line(ID, 1), line(ID.toUpperCase(Locale.ROOT), 2)),
                merge(id, line(ID, 0)),
                "{\"mergeId\":" + id + ",\"lines\":" + line(ID, 1) + "}", "{\"mergeId\":" + id + ",\"lines\":null}",
                "[" + merge(id, line(ID, 1)) + "]", "null", "{}"}) {
            assertInvalid(() -> AccountCartRequests.merge(json.readTree(body)), body);
        }
        assertInvalid(() -> AccountCartRequests.merge(null), "no body");
    }

    /** A bounded refusal whose message and field carry nothing of the input. */
    private static void assertInvalid(ThrowingCallable call, String row) {
        Throwable error = catchThrowable(call);
        assertThat(error).as(row).isInstanceOf(InvalidCatalogException.class);
        assertThat(error.getMessage() + ((InvalidCatalogException) error).field()).as(row)
                .doesNotContainIgnoringCase(SECRET);
    }

    private static String line(String productId, int quantity) {
        return "{\"productId\":\"" + productId + "\",\"quantity\":" + quantity + "}";
    }

    private static String lines(int count) {
        var items = new ArrayList<String>();
        for (int i = 0; i < count; i++) items.add(line(UUID.randomUUID().toString(), 1));
        return String.join(",", items);
    }

    private static String merge(String mergeId, String... lines) {
        return "{\"mergeId\":" + mergeId + ",\"lines\":[" + String.join(",", List.of(lines)) + "]}";
    }
}
