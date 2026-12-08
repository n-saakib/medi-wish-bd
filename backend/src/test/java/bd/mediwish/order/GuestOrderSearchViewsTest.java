package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 44 U1: the search result's exact JSON keys (D7) with 2-decimal money and no credential or customer field. */
class GuestOrderSearchViewsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void theItemAndPageKeysAreExactlyTheContract() {
        var item = GuestOrderSearchViews.Item.of(UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10"),
                "MW-7K3Q-92XD", Instant.parse("2026-12-08T04:42:10.123456Z"), "Nusrat Jahan", "01711000000",
                "CONFIRMED", new BigDecimal("1480"));
        JsonNode json = JSON.valueToTree(new GuestOrderSearchViews.Page(List.of(item), 0, 20, 1));

        assertThat(keys(json)).containsExactly("items", "page", "size", "totalItems");
        JsonNode first = json.get("items").get(0);
        assertThat(keys(first)).containsExactly("id", "trackingNumber", "placedAt", "recipientName", "mobile",
                "status", "total");
        assertThat(first.get("placedAt").asString()).isEqualTo("2026-12-08T04:42:10.123456Z");
        assertThat(first.get("total").asString()).isEqualTo("1480.00");
        assertThat(first.get("mobile").asString()).isEqualTo("01711000000");
    }

    private static List<String> keys(JsonNode node) {
        return new ArrayList<>(node.propertyNames());
    }
}
