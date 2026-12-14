package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 35 (e2e plan sections 5 and 7): the pure parts of {@link RefundTestApi}: the body builders (the only Q1 to
 * Q4 seam), paths, the log-secret guard, and the A6 and A7 projection checks, which must accept the plan examples and
 * refuse every deviation, since the integration tests rely on them for the shape of every customer and staff body.
 */
class RefundTestApiTest {
    @Test
    void theBodiesCarryExactlyTheContractKeysInOrder() {
        assertThat(RefundTestApi.submitBody("Box arrived damaged")).containsExactly(Map.entry("reason",
                "Box arrived damaged"));
        assertThat(RefundTestApi.approveBody(7, "200.00", "Damage confirmed").keySet())
                .containsExactly("version", "outcome", "amount", "reason");
        assertThat(RefundTestApi.approveBody(7, "200.00", "Damage confirmed")).containsEntry("version", 7L)
                .containsEntry("outcome", "APPROVE").containsEntry("amount", "200.00");
        assertThat(RefundTestApi.rejectBody(7, "Seal intact").keySet()).containsExactly("version", "outcome", "reason");
        assertThat(RefundTestApi.rejectBody(7, "Seal intact")).containsEntry("outcome", "REJECT");
        var body = RefundTestApi.rejectBody(1, "r");
        assertThat(RefundTestApi.with(body, "amount", "1.00").keySet())
                .containsExactly("version", "outcome", "reason", "amount");
        assertThat(RefundTestApi.without(body, "reason").keySet()).containsExactly("version", "outcome");
        assertThat(body.keySet()).as("the copies leave the original").containsExactly("version", "outcome", "reason");
    }

    @Test
    void pathsAndTheTabQueryAreTheContractRoutes() {
        assertThat(RefundTestApi.accountPath("o1")).isEqualTo("/api/user/me/orders/o1/refund-request");
        assertThat(RefundTestApi.GUEST_REFUND).isEqualTo("/api/guest-orders/current/refund-request");
        assertThat(RefundTestApi.reviewPath("o1")).isEqualTo("/api/staff/orders/o1/refund/review");
        assertThat(RefundTestApi.tabQuery(2)).isEqualTo("?refund=PENDING&page=2");
    }

    @Test
    void theLogSecretGuardRefusesAmountsBelowOneHundred() {
        assertThat(RefundTestApi.logSecret(new BigDecimal("1040"))).isEqualTo("1040.00");
        assertThat(RefundTestApi.logSecret(new BigDecimal("100.00"))).isEqualTo("100.00");
        assertThat(RefundTestApi.logSecret(new BigDecimal(RefundTestApi.LOG_EXCESS))).isEqualTo("4271.35");
        for (String small : List.of("99.99", "29.75", "4.00", "0.01")) {
            assertThatThrownBy(() -> RefundTestApi.logSecret(new BigDecimal(small)))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void theCustomerCheckAcceptsThePlanShapes() {
        var rejected = customer("1040.00", true, refund("REJECTED", null, "Box arrived damaged",
                "Seal intact on delivery photo", null));
        assertThat(RefundTestApi.customerPayment(Map.of("payment", rejected))).isSameAs(rejected);
        RefundTestApi.expectCustomer(rejected, "1040.00", true, "REJECTED", null, "Box arrived damaged",
                "Seal intact on delivery photo", null);
        RefundTestApi.customerPayment(Map.of("payment", customer(null, false, null)));
        RefundTestApi.customerPayment(Map.of("payment", customer("1044.00", false,
                refund("REQUESTED", null, null, null, "Seal intact"))));
        RefundTestApi.customerPayment(Map.of("payment", customer("1040.00", false,
                refund("APPROVED", "1030.00", "Box arrived damaged", null, null))));
        // A request that outlived a void (OD17).
        RefundTestApi.customerPayment(Map.of("payment", customer(null, false,
                refund("REQUESTED", null, "Box arrived damaged", null, null))));
    }

    @Test
    void theCustomerCheckRefusesEveryDeviation() {
        var deviations = new ArrayList<Map<String, Object>>();
        var withId = refund("REQUESTED", null, "r", null, null);
        withId.put("id", "x");
        deviations.add(customer("1.00", false, withId));
        var withSource = customer("1.00", false, refund("REQUESTED", null, "r", null, null));
        withSource.put("source", "CUSTOMER");
        deviations.add(withSource);
        deviations.add(customer("1.00", false, refund("APPROVED", null, "r", null, null)));
        deviations.add(customer("1.00", false, refund("REQUESTED", "1.00", "r", null, null)));
        deviations.add(customer("1.00", false, refund("REJECTED", null, "r", null, null)));
        deviations.add(customer("1.00", false, refund("REQUESTED", null, "r", "x", null)));
        deviations.add(customer("1.00", false, refund("REQUESTED", null, "r", null, "earlier")));
        deviations.add(customer("1.00", false, refund("APPROVED", "1.00", null, null, "earlier")));
        deviations.add(customer("1.00", false, refund("PENDING_REVIEW", null, "r", null, null)));
        deviations.add(customer("1.00", true, refund("REQUESTED", null, "r", null, null)));
        deviations.add(customer(null, true, null));
        deviations.add(customer("1", false, null));
        var reordered = new LinkedHashMap<String, Object>();
        reordered.put("canRequestRefund", false);
        reordered.put("paid", null);
        reordered.put("refund", null);
        deviations.add(reordered);
        for (var payment : deviations) {
            assertThatThrownBy(() -> RefundTestApi.customerPayment(Map.of("payment", payment)))
                    .as("deviation %s", payment.keySet()).isInstanceOf(AssertionError.class);
        }
    }

    @Test
    void theStaffCheckAcceptsThePlanExample() {
        var detail = detail(staff("1100.00", "60.00", "60.00", "1040.00", "0.01",
                entry("COLLECTION_EXCESS", "PENDING_REVIEW", "60.00", null, null, null, null)));
        assertThat(RefundTestApi.staffPayment(detail)).containsEntry("openRefund", "60.00");
        assertThat(RefundTestApi.figures(detail)).containsExactly("0.00", "60.00", "1040.00", "0.01", false);
        // A customer request below an unhandled excess carries the floor (Q23).
        RefundTestApi.staffPayment(detail(staff("1044.00", "4.00", "1040.00", "4.00", "4.00",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null))));
        // An approved request: no floor, open = approved amount.
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "1030.00", "10.00", null,
                entry("CUSTOMER", "APPROVED", "1040.00", "r", "1030.00", "d", "2026-12-14T05:00:00Z"))));
        // A pending request that outlived a void: open is capped at C − R = 0.
        RefundTestApi.staffPayment(detail(staff(null, "0.00", "0.00", "0.00", "0.01",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null))));
    }

    @Test
    void theStaffCheckRefusesEveryDeviation() {
        var deviations = new ArrayList<Map<String, Object>>();
        deviations.add(staff("1040.00", "0.00", "1040.00", "1.00", "0.01",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null)));             // refundable
        deviations.add(staff("1040.00", "0.00", "1040.00", "0.00", null,
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null)));             // no floor
        deviations.add(staff("1040.00", "0.00", "0.00", "1040.00", "0.01"));                       // floor, none pending
        deviations.add(staff("1040.00", "0.00", "1040.00", "0.00", "0.01",
                entry("COLLECTION_EXCESS", "PENDING_REVIEW", "1040.00", "r", null, null, null)));    // excess reason
        deviations.add(staff("1040.00", "0.00", "1040.00", "0.00", "0.01",
                entry("CUSTOMER", "WITHDRAWN", "1040.00", "r", null, null, "2026-12-14T05:00:00Z")));
        deviations.add(staff("1040.00", "0.00", "1040.00", "0.00", null,
                entry("CUSTOMER", "APPROVED", "1040.00", "r", null, "d", "2026-12-14T05:00:00Z")));  // no amount
        deviations.add(staff("1044.00", "4.00", "1044.00", "0.00", "3.00",
                entry("CUSTOMER", "PENDING_REVIEW", "1044.00", "r", null, null, null)));             // floor ≠ excess
        var twoOpen = staff("1040.00", "0.00", "1040.00", "0.00", "0.01",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null));
        DiscountTestApi.items(twoOpen, "refunds").add(entry("CUSTOMER", "APPROVED", "1.00", "r", "1.00", "d",
                "2026-12-14T05:00:00Z"));
        deviations.add(twoOpen);
        var notBoolean = staff("1040.00", "0.00", "0.00", "1040.00", null);
        notBoolean.put("ownOrder", "false");
        deviations.add(notBoolean);
        var extra = staff("1040.00", "0.00", "0.00", "1040.00", null);
        extra.put("earlierRejectionReason", null);
        deviations.add(extra);
        var entryExtra = entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null);
        entryExtra.put("earlierRejectionReason", null);
        deviations.add(staff("1040.00", "0.00", "1040.00", "0.00", "0.01", entryExtra));
        for (var payment : deviations) {
            assertThatThrownBy(() -> RefundTestApi.staffPayment(detail(payment))).isInstanceOf(AssertionError.class);
        }
    }

    private static Map<String, Object> customer(String paid, boolean canRequest, Map<String, Object> refund) {
        var payment = new LinkedHashMap<String, Object>();
        payment.put("paid", paid);
        payment.put("canRequestRefund", canRequest);
        payment.put("refund", refund);
        return payment;
    }

    private static Map<String, Object> refund(String state, String amount, String reason, String decisionReason,
                                              String earlier) {
        var refund = new LinkedHashMap<String, Object>();
        refund.put("state", state);
        refund.put("amount", amount);
        refund.put("reason", reason);
        refund.put("decisionReason", decisionReason);
        refund.put("requestedAt", "2026-12-14T04:10:00Z");
        refund.put("earlierRejectionReason", earlier);
        return refund;
    }

    /** A staff payment of a 1040.00 Order collected at {@code collected} (none when null). */
    @SafeVarargs
    private static Map<String, Object> staff(String collected, String excess, String openRefund, String refundable,
                                             String minApproval, Map<String, Object>... refunds) {
        var payment = new LinkedHashMap<String, Object>();
        payment.put("method", "COD");
        payment.put("state", collected == null ? "NOT_COLLECTED" : "COLLECTED");
        payment.put("payable", "1040.00");
        payment.put("collected", collected == null ? "0.00" : collected);
        payment.put("excess", excess);
        var collections = new ArrayList<Map<String, Object>>();
        if (collected != null) {
            var entry = new LinkedHashMap<String, Object>();
            for (String key : CodCollectionTestApi.ENTRY_KEYS) entry.put(key, null);
            entry.put("amount", collected);
            collections.add(entry);
        }
        payment.put("collections", collections);
        payment.put("refunded", "0.00");
        payment.put("openRefund", openRefund);
        payment.put("refundable", refundable);
        payment.put("minApproval", minApproval);
        payment.put("ownOrder", false);
        payment.put("refunds", new ArrayList<>(List.of(refunds)));
        return payment;
    }

    private static Map<String, Object> entry(String source, String state, String requested, String customerReason,
                                             String approved, String decisionReason, String decidedAt) {
        var entry = new LinkedHashMap<String, Object>();
        entry.put("id", "00000000-0000-4000-8000-000000000001");
        entry.put("source", source);
        entry.put("state", state);
        entry.put("requestedAmount", requested);
        entry.put("customerReason", customerReason);
        entry.put("requestedAt", "2026-12-14T04:10:00Z");
        entry.put("approvedAmount", approved);
        entry.put("decisionReason", decisionReason);
        entry.put("decidedBy", decidedAt == null ? null : "moderator");
        entry.put("decidedAt", decidedAt);
        return entry;
    }

    private static Map<String, Object> detail(Map<String, Object> payment) {
        return Map.of("payment", payment, "summary", Map.of("total", "1040.00"));
    }
}
