package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 42 U-42-F5 backend part: the pure parts of {@link CodCollectionTestApi} (bodies, amount and time text, and the
 * C4 payment check with its D12 consistency rules). The check must accept the two plan examples and refuse every
 * deviation, since the integration tests rely on it for the shape of every staff detail.
 */
class CodCollectionTestApiTest {
    @Test
    void theRecordBodyAlwaysCarriesTheFourContractKeysInOrder() {
        assertThat(CodCollectionTestApi.recordBody(12, "316.00", "2026-12-10T08:15:00Z", null))
                .containsExactly(Map.entry("version", 12L), Map.entry("amount", "316.00"),
                        Map.entry("collectedAt", "2026-12-10T08:15:00Z"), entryWithNull("note"));
        assertThat(CodCollectionTestApi.recordBody(0, "1", "2026-12-10T08:15:00Z", "Note").keySet())
                .containsExactly("version", "amount", "collectedAt", "note");
        assertThat(CodCollectionTestApi.voidBody(13, "Typed 3160 instead of 316.").keySet())
                .containsExactly("version", "reason");
    }

    @Test
    void amountsAndTimesAreSentAsTheClientDoes() {
        assertThat(CodCollectionTestApi.text(new BigDecimal("316"))).isEqualTo("316.00");
        assertThat(CodCollectionTestApi.text(new BigDecimal("0.5"))).isEqualTo("0.50");
        assertThat(CodCollectionTestApi.text(new BigDecimal("99999999999.99"))).isEqualTo("99999999999.99");
        assertThatThrownBy(() -> CodCollectionTestApi.text(new BigDecimal("1.234")))
                .isInstanceOf(ArithmeticException.class);
        assertThat(CodCollectionTestApi.minuteText(Instant.parse("2026-12-10T08:15:42.123456Z")))
                .isEqualTo("2026-12-10T08:15:00Z");
        assertThat(CodCollectionTestApi.collectionPath("o1")).isEqualTo("/api/staff/orders/o1/collection");
        assertThat(CodCollectionTestApi.voidPath("o1")).isEqualTo("/api/staff/orders/o1/collection/void");
    }

    @Test
    void thePaymentCheckAcceptsTheNotCollectedAndTheCorrectedExamples() {
        assertThat(CodCollectionTestApi.expectPayment(detail(notCollected()))).containsEntry("state", "NOT_COLLECTED");
        var corrected = CodCollectionTestApi.expectPayment(detail(corrected()));
        assertThat(corrected).containsEntry("state", "COLLECTED").containsEntry("collected", "320.00")
                .containsEntry("excess", "4.00");
        assertThat(CodCollectionTestApi.collectedText(detail(corrected()))).isEqualTo("320.00");
        assertThat(CodCollectionTestApi.entries(detail(corrected()))).hasSize(2);
        var shortfall = corrected();
        shortfall.put("collected", "300.00");
        shortfall.put("excess", "0.00");
        entries(shortfall).get(1).put("amount", "300.00");
        assertThat(CodCollectionTestApi.expectPayment(detail(shortfall))).containsEntry("excess", "0.00");
    }

    @Test
    void thePaymentCheckRefusesEveryDeviationFromTheContract() {
        refused(notCollected(), payment -> payment.remove("excess"));
        refused(notCollected(), payment -> payment.put("extra", true));
        refused(notCollected(), payment -> payment.remove("refunds"));
        refused(notCollected(), payment -> {
            // Ticket 42's six keys alone
            List.of("refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds")
                    .forEach(payment::remove);
        });
        refused(notCollected(), payment -> payment.put("method", "ONLINE"));
        refused(notCollected(), payment -> payment.put("payable", "315.00"));
        refused(notCollected(), payment -> payment.put("collected", "10.00"));
        refused(notCollected(), payment -> payment.put("state", "COLLECTED"));
        refused(notCollected(), payment -> payment.put("excess", "1.00"));
        refused(notCollected(), payment -> payment.put("payable", "316"));
        refused(corrected(), payment -> payment.put("state", "NOT_COLLECTED"));
        refused(corrected(), payment -> payment.put("collected", "3160.00"));
        refused(corrected(), payment -> payment.put("excess", "0.00"));
        refused(corrected(), payment -> entries(payment).get(0).put("voidedAt", null));
        refused(corrected(), payment -> entries(payment).get(0).put("voidReason", null));
        refused(corrected(), payment -> entries(payment).get(1).put("voidedBy", "admin.x"));
        refused(corrected(), payment -> entries(payment).get(1).remove("note"));
        refused(corrected(), payment -> entries(payment).get(1).put("amount", "0.00"));
        refused(corrected(), payment -> entries(payment).get(1).put("amount", "320"));
        refused(corrected(), payment -> entries(payment).get(1).put("recordedAt", "2026-12-10T10:00:00Z"));
        refused(corrected(), payment -> {
            // two active entries
            entries(payment).get(0).put("voidedAt", null);
            entries(payment).get(0).put("voidedBy", null);
            entries(payment).get(0).put("voidReason", null);
        });
        var detail = detail(notCollected());
        detail.put("summary", new LinkedHashMap<>(Map.of("total", "999.00")));
        assertThatThrownBy(() -> CodCollectionTestApi.expectPayment(detail)).isInstanceOf(AssertionError.class);
    }

    private static void refused(Map<String, Object> payment, Consumer<Map<String, Object>> change) {
        change.accept(payment);
        assertThatThrownBy(() -> CodCollectionTestApi.expectPayment(detail(payment))).isInstanceOf(AssertionError.class);
    }

    private static Map.Entry<String, Object> entryWithNull(String key) {
        return new java.util.AbstractMap.SimpleEntry<>(key, null);
    }

    private static Map<String, Object> detail(Map<String, Object> payment) {
        var detail = new LinkedHashMap<String, Object>();
        detail.put("payment", payment);
        detail.put("summary", new LinkedHashMap<>(Map.of("total", "316.00")));
        return detail;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> entries(Map<String, Object> payment) {
        return (List<Map<String, Object>>) payment.get("collections");
    }

    private static Map<String, Object> notCollected() {
        var payment = new LinkedHashMap<String, Object>();
        payment.put("method", "COD");
        payment.put("state", "NOT_COLLECTED");
        payment.put("payable", "316.00");
        payment.put("collected", "0.00");
        payment.put("excess", "0.00");
        payment.put("collections", new ArrayList<Map<String, Object>>());
        // Ticket 35 A7 (W21): the refund keys follow; expectPayment checks only their presence and order.
        payment.put("refunded", "0.00");
        payment.put("openRefund", "0.00");
        payment.put("refundable", "0.00");
        payment.put("minApproval", null);
        payment.put("ownOrder", false);
        payment.put("refunds", new ArrayList<Map<String, Object>>());
        return payment;
    }

    /** The plan's C4 example: a voided mistake, then a corrected record. */
    private static Map<String, Object> corrected() {
        var payment = notCollected();
        payment.put("state", "COLLECTED");
        payment.put("collected", "320.00");
        payment.put("excess", "4.00");
        var mistake = new LinkedHashMap<String, Object>();
        mistake.put("amount", "3160.00");
        mistake.put("collectedAt", "2026-12-10T08:15:00Z");
        mistake.put("recordedAt", "2026-12-10T11:02:10.000001Z");
        mistake.put("actor", "moderator.m");
        mistake.put("note", "Customer paid in full.");
        mistake.put("voidedAt", "2026-12-10T11:05:00.000001Z");
        mistake.put("voidedBy", "admin.x");
        mistake.put("voidReason", "Typed 3160 instead of 316.");
        var fixed = new LinkedHashMap<String, Object>();
        fixed.put("amount", "320.00");
        fixed.put("collectedAt", "2026-12-10T08:15:00Z");
        fixed.put("recordedAt", "2026-12-10T11:06:00.000001Z");
        fixed.put("actor", "admin.x");
        fixed.put("note", "Customer gave Tk 320, no change returned.");
        fixed.put("voidedAt", null);
        fixed.put("voidedBy", null);
        fixed.put("voidReason", null);
        payment.put("collections", new ArrayList<>(List.of(mistake, fixed)));
        return payment;
    }
}
