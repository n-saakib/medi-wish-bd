package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 41 U-41-F5: the pure parts of {@link DeliveryOutcomeTestApi} (bodies and the outcome item check). */
class DeliveryOutcomeTestApiTest {
    @Test
    void bodiesCarryExactlyTheContractKeys() {
        assertThat(DeliveryOutcomeTestApi.versionBody(8)).isEqualTo(Map.of("version", 8L));
        assertThat(DeliveryOutcomeTestApi.failedBody(8, "Gate locked.")).containsExactly(Map.entry("version", 8L),
                Map.entry("note", "Gate locked."));
        assertThat(DeliveryOutcomeTestApi.failedBody(8, null)).containsOnlyKeys("version", "note");
    }

    @Test
    void theOutcomeItemCheckAcceptsEveryStatusAndABoundedPreviousAttempt() {
        for (String status : List.of("READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED",
                "RETURNED")) {
            var item = item(status, status.equals("READY_FOR_DELIVERY"));
            assertThat(DeliveryOutcomeTestApi.expectOutcomeItem(item)).as(status).containsEntry("status", status);
        }
        var attempted = item("OUT_FOR_DELIVERY", false);
        attempted.put("previousAttempt", attempt("2026-12-10T08:15:00.000001Z", "Gate locked."));
        assertThat(DeliveryOutcomeTestApi.expectOutcomeItem(attempted)).containsKey("previousAttempt");

        var unknown = item("CANCELLED", false);
        assertThatThrownBy(() -> DeliveryOutcomeTestApi.expectOutcomeItem(unknown)).isInstanceOf(AssertionError.class);
        var allowed = item("DELIVERED", true);
        assertThatThrownBy(() -> DeliveryOutcomeTestApi.expectOutcomeItem(allowed)).isInstanceOf(AssertionError.class);
        var blank = item("OUT_FOR_DELIVERY", false);
        blank.put("previousAttempt", attempt("2026-12-10T08:15:00Z", " "));
        assertThatThrownBy(() -> DeliveryOutcomeTestApi.expectOutcomeItem(blank)).isInstanceOf(AssertionError.class);
        var extra = item("OUT_FOR_DELIVERY", false);
        var withActor = attempt("2026-12-10T08:15:00Z", "x");
        withActor.put("actor", "dp");
        extra.put("previousAttempt", withActor);
        assertThatThrownBy(() -> DeliveryOutcomeTestApi.expectOutcomeItem(extra)).isInstanceOf(AssertionError.class);
        var missing = item("OUT_FOR_DELIVERY", false);
        missing.remove("previousAttempt");
        assertThatThrownBy(() -> DeliveryOutcomeTestApi.expectOutcomeItem(missing)).isInstanceOf(AssertionError.class);
    }

    private static Map<String, Object> attempt(String at, String note) {
        var attempt = new LinkedHashMap<String, Object>();
        attempt.put("at", at);
        attempt.put("note", note);
        return attempt;
    }

    private static Map<String, Object> item(String status, boolean pickupAllowed) {
        var line = new LinkedHashMap<String, Object>();
        line.put("name", "Synthetic");
        line.put("saleUnit", "1 piece");
        line.put("quantity", 2);
        var item = new LinkedHashMap<String, Object>();
        item.put("id", "3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
        item.put("trackingNumber", "MW-7K3Q-92XD");
        item.put("version", 3);
        item.put("status", status);
        item.put("pickupAllowed", pickupAllowed);
        item.put("recipientName", "Synthetic Recipient");
        item.put("mobile", "01700000000");
        item.put("addressLine", "House 4, Road 2");
        item.put("city", "Dhaka");
        item.put("lines", List.of(line));
        item.put("cashToCollect", "67.25");
        item.put("previousAttempt", null);
        item.put("cancellationRequested", false);
        return item;
    }
}
