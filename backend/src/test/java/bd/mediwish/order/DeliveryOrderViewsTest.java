package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 D14: the exact delivery item keys in contract order, {@code pickupAllowed} from status and review only,
 * the cash to collect as a two-decimal string, and text forms that leave recipient data and contents out. Ticket 41
 * U-B5: {@code previousAttempt} is the last key, {@code null} or exactly {@code at} and {@code note}, and no text form
 * holds the note. Ticket 43 U-B5: {@code cancellationRequested} follows {@code previousAttempt} and is carried from the
 * header as stored (the repository decides it).
 */
class DeliveryOrderViewsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");

    @Test
    void theJsonHoldsExactlyTheContractKeys() {
        JsonNode item = JSON.valueToTree(DeliveryOrderViews.item(header("READY_FOR_DELIVERY", ReviewState.APPROVED),
                List.of(new DeliveryOrderViews.Line("Napa Extra 500 mg", "Strip of 10 tablets", 2))));
        assertThat(item.propertyNames()).containsExactly("id", "trackingNumber", "version", "status",
                "pickupAllowed", "recipientName", "mobile", "addressLine", "city", "lines", "cashToCollect",
                "previousAttempt", "cancellationRequested");
        assertThat(item.get("previousAttempt").isNull()).isTrue();
        assertThat(item.get("cancellationRequested").isBoolean()).isTrue();
        assertThat(item.get("cancellationRequested").booleanValue()).isFalse();
        assertThat(item.get("lines").get(0).propertyNames()).containsExactly("name", "saleUnit", "quantity");
        assertThat(item.get("cashToCollect").asString()).isEqualTo("67.00");
        assertThat(item.get("version").isIntegralNumber()).isTrue();
        assertThat(item.get("pickupAllowed").booleanValue()).isTrue();
        JsonNode page = JSON.valueToTree(new DeliveryOrderViews.Page(List.of(), 0, 20, 0));
        assertThat(page.propertyNames()).containsExactly("items", "page", "size", "totalItems");

        // Ticket 41 U-B5 (D13, contract 4.2), Ticket 43 U-B5 (D11): a previous attempt is exactly its time and note; the
        // cancellation flag is the header's, and the status still comes from the status.
        JsonNode again = JSON.valueToTree(DeliveryOrderViews.item(new DeliveryOrderViews.Header(ID, "MW-7K3Q-92XD", 4,
                "OUT_FOR_DELIVERY", ReviewState.APPROVED, "Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka",
                new BigDecimal("67"), attempt(), true), List.of()));
        assertThat(again.get("previousAttempt").propertyNames()).containsExactly("at", "note");
        assertThat(again.get("previousAttempt").get("at").asString()).isEqualTo("2026-12-10T08:15:00.000001Z");
        assertThat(again.get("previousAttempt").get("note").asString()).isEqualTo("Nobody home, phone off.");
        assertThat(again.get("cancellationRequested").booleanValue()).isTrue();
        assertThat(again.get("status").asString()).isEqualTo("OUT_FOR_DELIVERY");
        assertThat(again.get("pickupAllowed").booleanValue()).isFalse();

        JsonNode pending = JSON.valueToTree(DeliveryOrderViews.item(header("READY_FOR_DELIVERY", ReviewState.PENDING),
                List.of()));
        assertThat(pending.get("pickupAllowed").booleanValue()).as("a pending review").isFalse();
    }

    @Test
    void theTextFormsHoldNoRecipientDataOrContents() {
        var header = header("READY_FOR_DELIVERY", ReviewState.NOT_REQUIRED, attempt());
        var line = new DeliveryOrderViews.Line("Napa Extra 500 mg", "Strip of 10 tablets", 2);
        var item = DeliveryOrderViews.item(header, List.of(line));
        for (Object shown : List.of(header, item, line, attempt())) {
            assertThat(shown.toString()).as(shown.getClass().getSimpleName()).doesNotContain("Rahim",
                    "01711111111", "House 4", "Dhaka", "Napa", "Strip", "67", "Nobody", "phone");
        }
    }

    private static DeliveryOrderViews.Attempt attempt() {
        return DeliveryOrderViews.Attempt.of(java.time.Instant.parse("2026-12-10T08:15:00.000001Z"),
                "Nobody home, phone off.");
    }

    private static DeliveryOrderViews.Header header(String status, ReviewState review) {
        return header(status, review, null);
    }

    private static DeliveryOrderViews.Header header(String status, ReviewState review,
                                                    DeliveryOrderViews.Attempt previousAttempt) {
        return new DeliveryOrderViews.Header(ID, "MW-7K3Q-92XD", 4, status, review, "Rahim Uddin", "01711111111",
                "House 4, Road 2", "Dhaka", new BigDecimal("67"), previousAttempt, false);
    }
}
