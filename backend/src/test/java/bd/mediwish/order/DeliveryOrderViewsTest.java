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
    }

    // Ticket 41 U-B5 (D13, contract 4.2)
    @Test
    void aPreviousAttemptHoldsExactlyItsTimeAndNote() {
        var attempt = DeliveryOrderViews.Attempt.of(java.time.Instant.parse("2026-12-10T08:15:00.000001Z"),
                "Nobody home, phone off.");
        JsonNode item = JSON.valueToTree(DeliveryOrderViews.item(header("OUT_FOR_DELIVERY", ReviewState.APPROVED,
                attempt), List.of()));
        assertThat(item.get("previousAttempt").propertyNames()).containsExactly("at", "note");
        assertThat(item.get("previousAttempt").get("at").asString()).isEqualTo("2026-12-10T08:15:00.000001Z");
        assertThat(item.get("previousAttempt").get("note").asString()).isEqualTo("Nobody home, phone off.");
        assertThat(item.get("pickupAllowed").booleanValue()).isFalse();
        for (String status : List.of("DELIVERED", "FAILED_DELIVERY", "RETURNED")) {
            assertThat(DeliveryOrderViews.item(header(status, ReviewState.APPROVED), List.of()).pickupAllowed())
                    .as(status).isFalse();
        }
        var header = header("OUT_FOR_DELIVERY", ReviewState.APPROVED, attempt);
        for (String text : List.of(attempt.toString(), header.toString(),
                DeliveryOrderViews.item(header, List.of()).toString())) {
            assertThat(text).doesNotContain("Nobody", "phone");
        }
    }

    // Ticket 43 U-B5 (D11): the flag is the header's, whatever the status; the status chip still comes from the status.
    @Test
    void theCancellationRequestedFlagIsCarriedFromTheHeader() {
        var requested = new DeliveryOrderViews.Header(ID, "MW-7K3Q-92XD", 4, "OUT_FOR_DELIVERY", ReviewState.APPROVED,
                "Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka", new BigDecimal("67"), null, true);
        var item = DeliveryOrderViews.item(requested, List.of());
        assertThat(item.cancellationRequested()).isTrue();
        assertThat(item.status()).isEqualTo("OUT_FOR_DELIVERY");
        assertThat(JSON.valueToTree(item).get("cancellationRequested").booleanValue()).isTrue();
        assertThat(DeliveryOrderViews.item(header("OUT_FOR_DELIVERY", ReviewState.APPROVED), List.of())
                .cancellationRequested()).isFalse();
    }

    @Test
    void pickupIsAllowedOnlyWhileReadyAndPermitted() {
        assertThat(DeliveryOrderViews.item(header("READY_FOR_DELIVERY", ReviewState.NOT_REQUIRED), List.of())
                .pickupAllowed()).isTrue();
        assertThat(DeliveryOrderViews.item(header("READY_FOR_DELIVERY", ReviewState.PENDING), List.of())
                .pickupAllowed()).isFalse();
        assertThat(DeliveryOrderViews.item(header("OUT_FOR_DELIVERY", ReviewState.APPROVED), List.of())
                .pickupAllowed()).isFalse();
    }

    @Test
    void theTextFormsHoldNoRecipientDataOrContents() {
        var header = header("READY_FOR_DELIVERY", ReviewState.NOT_REQUIRED);
        var line = new DeliveryOrderViews.Line("Napa Extra 500 mg", "Strip of 10 tablets", 2);
        var item = DeliveryOrderViews.item(header, List.of(line));
        for (String text : List.of(header.toString(), item.toString(), line.toString())) {
            assertThat(text).doesNotContain("Rahim", "01711111111", "House 4", "Dhaka", "Napa", "Strip", "67");
        }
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
