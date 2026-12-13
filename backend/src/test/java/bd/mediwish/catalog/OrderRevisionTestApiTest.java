package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * U-T1 (Ticket 39): the pure parts of {@link OrderRevisionTestApi} (body and change shapes, the route, the agreement
 * note, money text). The seeder's end state and the {@code moneyFingerprint} rule need the database and are asserted
 * by {@code OrderRevisionIT.theSeederAndTheFingerprintHoldTheirEndStates}.
 */
class OrderRevisionTestApiTest {
    @Test
    void theBodyCarriesExactlyVersionChangesAndNoteInOrder() {
        var changes = List.of(OrderRevisionTestApi.change(1, 2));
        assertThat(OrderRevisionTestApi.body(7L, changes, "Synthetic note")).containsExactly(
                Map.entry("version", 7L), Map.entry("changes", changes), Map.entry("note", "Synthetic note"));
        var nulls = OrderRevisionTestApi.body(null, null, null);
        assertThat(nulls).containsOnlyKeys("version", "changes", "note");
        assertThat(nulls.values()).containsOnlyNulls();
    }

    @Test
    void aChangeCarriesExactlyLineAndQuantityInOrder() {
        assertThat(OrderRevisionTestApi.change(3, 0)).containsExactly(Map.entry("line", 3), Map.entry("quantity", 0));
        var odd = OrderRevisionTestApi.change("1", 2.5);
        assertThat(odd).containsEntry("line", "1").containsEntry("quantity", 2.5);
    }

    @Test
    void changesAreListedInLineOrder() {
        assertThat(OrderRevisionTestApi.changes(Map.of(3, 1, 1, 0, 2, 5))).extracting(change -> change.get("line"))
                .containsExactly(1, 2, 3);
        assertThat(OrderRevisionTestApi.to(2, 1, 4, 0)).containsEntry(2, 1).containsEntry(4, 0).hasSize(2);
    }

    @Test
    void theRouteIsTheStaffReviseRoute() {
        assertThat(OrderRevisionTestApi.route("abc")).isEqualTo("/api/staff/orders/abc/revise");
    }

    @Test
    void agreementNotesAreSyntheticDistinctAndWithinTheBound() {
        String first = OrderRevisionTestApi.syntheticAgreementNote();
        String second = OrderRevisionTestApi.syntheticAgreementNote();
        assertThat(first).startsWith("Synthetic").isNotEqualTo(second).isNotBlank().hasSizeLessThanOrEqualTo(500);
        assertThat(first).doesNotContainPattern("[\\p{Cntrl}&&[^\\n]]");
    }

    @Test
    void moneyIsText() {
        assertThat(OrderRevisionTestApi.text(new BigDecimal("27"))).isEqualTo("27.00");
        assertThat(OrderRevisionTestApi.money("54.00")).isEqualByComparingTo("54");
        assertThatThrownBy(() -> OrderRevisionTestApi.text(new BigDecimal("1.005")))
                .isInstanceOf(ArithmeticException.class);
    }

    @Test
    void theContractKeySetsMatchSectionFourOfTheImplementationPlan() {
        assertThat(OrderRevisionTestApi.STAFF_LINE_KEYS).containsExactly("line", "name", "genericName", "saleUnit",
                "quantity", "originalQuantity", "unitPrice", "lineTotal", "originalLineTotal", "requiresReview");
        assertThat(OrderRevisionTestApi.CUSTOMER_LINE_KEYS).containsExactly("name", "saleUnit", "quantity",
                "originalQuantity", "unitPrice", "lineTotal");
        assertThat(OrderRevisionTestApi.SUMMARY_KEYS).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        assertThat(OrderRevisionTestApi.REVISION_KEYS).containsExactly("revision", "at", "actor", "note", "changes");
        assertThat(OrderRevisionTestApi.CHANGE_KEYS).containsExactly("line", "from", "to");
        assertThat(OrderRevisionTestApi.STAFF_KEYS).containsSubsequence("version", "revision")
                .containsSubsequence("history", "revisions");
        assertThat(OrderRevisionTestApi.CUSTOMER_FORBIDDEN_KEYS).contains("note", "actor", "revisions", "requestId");
    }
}
