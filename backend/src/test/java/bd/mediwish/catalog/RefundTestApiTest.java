package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 35 and 36 (e2e plan sections 5 and 12): the pure parts of {@link RefundTestApi}: the body builders (the only
 * Q1 to Q4 seam), paths, the log-secret guard, the Dhaka date helpers, and the A4 and A5 projection checks, which must
 * accept the plan examples and refuse every deviation, since the integration tests rely on them for the shape of every
 * customer and staff body. Ticket 36 rows: {@code COMPLETED} entries with their {@code refund} object, {@code refunded}
 * as the sum of the Refunds, {@code minApproval} while an entry is open (the D5 record floor while approved), the
 * customer {@code REFUNDED} state with {@code refundedOn}, and the new forbidden keys.
 */
class RefundTestApiTest {
    private static final String RECORDED_AT = "2026-12-14T05:02:11.123456Z";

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
    void theRecordBodyCarriesExactlyTheFiveContractKeysInOrder() {
        var body = RefundTestApi.recordBody(9, "200.00", "2026-12-13", "Cash receipt 0142", null);
        assertThat(body.keySet()).containsExactly("version", "amount", "refundedOn", "reference", "note");
        assertThat(body).containsEntry("version", 9L).containsEntry("amount", "200.00")
                .containsEntry("refundedOn", "2026-12-13").containsEntry("reference", "Cash receipt 0142")
                .containsEntry("note", null);
        assertThat(RefundTestApi.without(body, "note").keySet()).containsExactly("version", "amount", "refundedOn",
                "reference");
        assertThat(RefundTestApi.with(body, "state", "COMPLETED").keySet()).containsExactly("version", "amount",
                "refundedOn", "reference", "note", "state");
        assertThat(RefundTestApi.recordBody(1, "1.00", "2026-12-13", "r", "n")).containsEntry("note", "n");
    }

    @Test
    void pathsAndTheTabQueriesAreTheContractRoutes() {
        assertThat(RefundTestApi.accountPath("o1")).isEqualTo("/api/user/me/orders/o1/refund-request");
        assertThat(RefundTestApi.GUEST_REFUND).isEqualTo("/api/guest-orders/current/refund-request");
        assertThat(RefundTestApi.reviewPath("o1")).isEqualTo("/api/staff/orders/o1/refund/review");
        assertThat(RefundTestApi.recordPath("o1")).isEqualTo("/api/staff/orders/o1/refund/record");
        assertThat(RefundTestApi.tabQuery(2)).isEqualTo("?refund=PENDING&page=2");
        assertThat(RefundTestApi.sendTabQuery(2)).isEqualTo("?refund=APPROVED&page=2");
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
    void theSyntheticReferenceIsShortAndFresh() {
        String first = RefundTestApi.syntheticRefundReference();
        assertThat(first).matches("Synthetic cash ref [0-9a-f]{6}");
        assertThat(RefundTestApi.syntheticRefundReference()).isNotEqualTo(first);
    }

    @Test
    void theDhakaDateIsTheCalendarDateAtPlusSix() {
        assertThat(RefundTestApi.dhakaDate(Instant.parse("2026-12-13T17:59:59Z"))).isEqualTo(LocalDate.of(2026, 12, 13));
        assertThat(RefundTestApi.dhakaDate(Instant.parse("2026-12-13T18:00:00Z"))).isEqualTo(LocalDate.of(2026, 12, 14));
        assertThat(RefundTestApi.dhakaDate(Instant.parse("2026-12-14T18:00:00Z"))).isEqualTo(LocalDate.of(2026, 12, 15));
        assertThat(RefundTestApi.DHAKA.getId()).isEqualTo("Asia/Dhaka");
    }

    @Test
    void theMidnightGuardHandsTodayToTheCheckAndPropagatesItsFailure() throws Exception {
        var seen = new ArrayList<LocalDate>();
        RefundTestApi.withinDhakaDay(seen::add);
        assertThat(seen).singleElement().isIn(RefundTestApi.dhakaToday(), RefundTestApi.dhakaToday().minusDays(1));
        assertThatThrownBy(() -> RefundTestApi.withinDhakaDay(today -> { throw new IllegalStateException("x"); }))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void theTicketThirtySixConstantsAreWidened() {
        assertThat(RefundTestApi.EVENT_TYPES).containsExactly("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED",
                "REFUND_COMPLETED");
        assertThat(RefundTestApi.CUSTOMER_PAYMENT_KEYS).containsExactly("paid", "refunded", "canRequestRefund",
                "refund");
        assertThat(RefundTestApi.CUSTOMER_REFUND_KEYS).containsExactly("state", "amount", "reason", "decisionReason",
                "requestedAt", "earlierRejectionReason", "refundedOn");
        assertThat(RefundTestApi.REFUND_ENTRY_KEYS).endsWith("decidedAt", "refund");
        assertThat(RefundTestApi.REFUND_RECORD_KEYS).containsExactly("amount", "refundedOn", "reference", "note",
                "recordedBy", "recordedAt");
        assertThat(RefundTestApi.CUSTOMER_FORBIDDEN_KEYS).contains("reference", "note", "recordedBy", "recordedAt");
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
    void theCustomerCheckAcceptsARefundedOrder() {
        var refunded = customer("1040.00", "200.00", true,
                refund("REFUNDED", "200.00", "Box arrived damaged", null, null, "2026-12-13"));
        assertThat(RefundTestApi.customerPayment(Map.of("payment", refunded))).isSameAs(refunded);
        RefundTestApi.expectCustomer(refunded, "1040.00", "200.00", true, "REFUNDED", "200.00", "Box arrived damaged",
                null, null, "2026-12-13");
        // The second cycle: an open request beside a refunded figure, within paid - refunded.
        RefundTestApi.customerPayment(Map.of("payment", customer("1040.00", "200.00", false,
                refund("APPROVED", "300.00", "Again", null, null, null))));
        // Fully refunded: nothing left to ask for.
        RefundTestApi.customerPayment(Map.of("payment", customer("1040.00", "1040.00", false,
                refund("REFUNDED", "590.00", "Again", null, null, "2026-12-14"))));
        // An excess Refund carries no reason.
        RefundTestApi.customerPayment(Map.of("payment", customer("1100.00", "60.00", true,
                refund("REFUNDED", "60.00", null, null, null, "2026-12-14"))));
        assertThat(RefundTestApi.customerPayment(Map.of("payment", customer("1040.00", false, null))))
                .containsEntry("refunded", "0.00");
    }

    @Test
    void expectCustomerWithoutAFigureMeansNothingRefundedYet() {
        var payment = customer("1040.00", false, refund("REQUESTED", null, "r", null, null));
        RefundTestApi.expectCustomer(payment, "1040.00", false, "REQUESTED", null, "r", null, null);
        assertThatThrownBy(() -> RefundTestApi.expectCustomer(customer("1040.00", "5.00", false, null), "1040.00",
                false, null, null, null, null, null)).isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> RefundTestApi.expectCustomer(
                customer("1040.00", "200.00", true, refund("REFUNDED", "200.00", "r", null, null, "2026-12-13")),
                "1040.00", "200.00", true, "REFUNDED", "200.00", "r", null, null, "2026-12-12"))
                .isInstanceOf(AssertionError.class);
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
        reordered.put("refunded", "0.00");
        reordered.put("refund", null);
        deviations.add(reordered);
        var withoutRefunded = new LinkedHashMap<String, Object>();
        withoutRefunded.put("paid", null);
        withoutRefunded.put("canRequestRefund", false);
        withoutRefunded.put("refund", null);
        deviations.add(withoutRefunded);                                                   // the 35 shape
        deviations.add(customer("1040.00", "1.0", false, null));                           // not scale 2
        deviations.add(customer("1040.00", "1040.01", false, null));                       // refunded > paid
        deviations.add(customer(null, "1.00", false, null));                               // refunded without paid
        deviations.add(customer("1040.00", "200.00", false,
                refund("REFUNDED", "200.00", "r", null, null, null)));                     // REFUNDED without a date
        deviations.add(customer("1040.00", "200.00", false,
                refund("APPROVED", "100.00", "r", null, null, "2026-12-13")));             // a date without REFUNDED
        deviations.add(customer("1040.00", "200.00", false,
                refund("REFUNDED", null, "r", null, null, "2026-12-13")));                 // REFUNDED without an amount
        deviations.add(customer("1040.00", "200.00", false,
                refund("REFUNDED", "200.01", "r", null, null, "2026-12-13")));             // more than refunded
        deviations.add(customer("1040.00", "200.00", false,
                refund("REFUNDED", "200.00", "r", null, null, "13-12-2026")));             // not a date
        deviations.add(customer("1040.00", "1040.00", true,
                refund("REFUNDED", "1040.00", "r", null, null, "2026-12-13")));            // nothing left to ask for
        deviations.add(customer("1040.00", "200.00", false,
                refund("APPROVED", "840.01", "r", null, null, null)));                     // above paid - refunded
        deviations.add(customer("1040.00", "200.00", true,
                refund("APPROVED", "100.00", "r", null, null, null)));                     // open request
        for (String key : List.of("reference", "note", "recordedBy", "recordedAt")) {
            var leaking = refund("REFUNDED", "200.00", "r", null, null, "2026-12-13");
            leaking.put(key, "x");
            deviations.add(customer("1040.00", "200.00", true, leaking));
        }
        for (var payment : deviations) {
            assertThatThrownBy(() -> RefundTestApi.customerPayment(Map.of("payment", payment)))
                    .as("deviation %s", payment).isInstanceOf(AssertionError.class);
        }
    }

    @Test
    void theStaffCheckAcceptsThePlanExample() {
        var detail = detail(staff("1100.00", "60.00", "0.00", "60.00", "1040.00", "0.01",
                entry("COLLECTION_EXCESS", "PENDING_REVIEW", "60.00", null, null, null, null)));
        assertThat(RefundTestApi.staffPayment(detail)).containsEntry("openRefund", "60.00");
        assertThat(RefundTestApi.figures(detail)).containsExactly("0.00", "60.00", "1040.00", "0.01", false);
        // A customer request below an unhandled excess carries the floor (Q23).
        RefundTestApi.staffPayment(detail(staff("1044.00", "4.00", "0.00", "1040.00", "4.00", "4.00",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null))));
        // A pending request that outlived a void: open is capped at C - R = 0.
        RefundTestApi.staffPayment(detail(staff(null, "0.00", "0.00", "0.00", "0.00", "0.01",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null))));
        // Nothing open, nothing refunded: no floor.
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "0.00", "0.00", "1040.00", null)));
    }

    @Test
    void anApprovedEntryCarriesTheRecordFloorFromAnySource() {
        // No excess: the floor is 0.01 and open is the approved amount.
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "0.00", "1030.00", "10.00", "0.01",
                entry("CUSTOMER", "APPROVED", "1040.00", "r", "1030.00", "d", "2026-12-14T05:00:00Z"))));
        // Excess 60, approved 100: the floor is the unreturned excess (D5, D12).
        RefundTestApi.staffPayment(detail(staff("1100.00", "60.00", "0.00", "100.00", "1000.00", "60.00",
                entry("CUSTOMER", "APPROVED", "1040.00", "r", "100.00", "d", "2026-12-14T05:00:00Z"))));
        // Approved below the excess: the floor is the approval (record in full).
        RefundTestApi.staffPayment(detail(staff("1100.00", "60.00", "0.00", "10.00", "1090.00", "10.00",
                entry("COLLECTION_EXCESS", "APPROVED", "60.00", null, "10.00", "d", "2026-12-14T05:00:00Z"))));
        // An excess approval at the excess.
        RefundTestApi.staffPayment(detail(staff("1100.00", "60.00", "0.00", "60.00", "1040.00", "60.00",
                entry("COLLECTION_EXCESS", "APPROVED", "60.00", null, "60.00", "d", "2026-12-14T05:00:00Z"))));
        // After a Refund the unreturned excess shrinks: excess 60, refunded 60, approved 100 -> 0.01.
        RefundTestApi.staffPayment(detail(staff("1100.00", "60.00", "60.00", "100.00", "940.00", "0.01",
                completed("COLLECTION_EXCESS", "60.00", null, "60.00", "60.00", "2026-12-14", "r", null),
                entry("CUSTOMER", "APPROVED", "1040.00", "r", "100.00", "d", "2026-12-14T05:00:00Z"))));
    }

    @Test
    void aCompletedEntryCarriesItsRefundAndNothingIsOpen() {
        var detail = detail(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "Cash receipt 0142", null)));
        assertThat(RefundTestApi.staffPayment(detail)).containsEntry("refunded", "200.00");
        assertThat(RefundTestApi.figures(detail)).containsExactly("200.00", "0.00", "840.00", null, false);
        // A short Refund carries its note; the rest of the approval closed.
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "250.00", "0.00", "790.00", null,
                completed("CUSTOMER", "1040.00", "r", "300.00", "250.00", "2026-12-13", "ref", "Accepted at the counter"))));
        // Two cycles: a completed entry beside an open pending request for C - R.
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "200.00", "840.00", "0.00", "0.01",
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null),
                entry("CUSTOMER", "PENDING_REVIEW", "840.00", "again", null, null, null))));
        // The money date may equal the Dhaka date of the entry time (05:02Z is 11:02 on the 14th).
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-14", "ref", null))));
        // The Dhaka date of 18:30Z is the next day, so a money date of that day is not after the entry time.
        var late = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-15", "ref", null);
        object(late.get("refund")).put("recordedAt", "2026-12-14T18:30:00Z");
        RefundTestApi.staffPayment(detail(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, late)));
    }

    @Test
    void theStaffCheckRefusesEveryDeviation() {
        var deviations = new ArrayList<Map<String, Object>>();
        deviations.add(staff("1040.00", "0.00", "0.00", "0.00", "1.00", "0.01",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null)));             // refundable
        deviations.add(staff("1040.00", "0.00", "0.00", "1040.00", "0.00", null,
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null)));             // no floor
        deviations.add(staff("1040.00", "0.00", "0.00", "0.00", "1040.00", "0.01"));               // floor, none open
        deviations.add(staff("1040.00", "0.00", "0.00", "1040.00", "0.00", "0.01",
                entry("COLLECTION_EXCESS", "PENDING_REVIEW", "1040.00", "r", null, null, null)));    // excess reason
        deviations.add(staff("1040.00", "0.00", "0.00", "0.00", "1040.00", "0.01",
                entry("CUSTOMER", "WITHDRAWN", "1040.00", "r", null, null, "2026-12-14T05:00:00Z")));
        deviations.add(staff("1040.00", "0.00", "0.00", "1040.00", "0.00", "0.01",
                entry("CUSTOMER", "APPROVED", "1040.00", "r", null, "d", "2026-12-14T05:00:00Z"))); // no amount
        deviations.add(staff("1044.00", "4.00", "0.00", "1044.00", "0.00", "3.00",
                entry("CUSTOMER", "PENDING_REVIEW", "1044.00", "r", null, null, null)));             // floor not 0.01/excess
        var twoOpen = staff("1040.00", "0.00", "0.00", "1040.00", "0.00", "0.01",
                entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null));
        DiscountTestApi.items(twoOpen, "refunds").add(entry("CUSTOMER", "APPROVED", "1.00", "r", "1.00", "d",
                "2026-12-14T05:00:00Z"));
        deviations.add(twoOpen);
        var notBoolean = staff("1040.00", "0.00", "0.00", "0.00", "1040.00", null);
        notBoolean.put("ownOrder", "false");
        deviations.add(notBoolean);
        var extra = staff("1040.00", "0.00", "0.00", "0.00", "1040.00", null);
        extra.put("earlierRejectionReason", null);
        deviations.add(extra);
        var entryExtra = entry("CUSTOMER", "PENDING_REVIEW", "1040.00", "r", null, null, null);
        entryExtra.put("earlierRejectionReason", null);
        deviations.add(staff("1040.00", "0.00", "0.00", "1040.00", "0.00", "0.01", entryExtra));
        for (var payment : deviations) {
            assertThatThrownBy(() -> RefundTestApi.staffPayment(detail(payment))).isInstanceOf(AssertionError.class);
        }
    }

    @Test
    void theStaffCheckRefusesEveryTicketThirtySixDeviation() {
        var deviations = new ArrayList<Map<String, Object>>();
        // Approved: no floor, a wrong floor, or the pending rule applied to an approval.
        deviations.add(staff("1040.00", "0.00", "0.00", "1030.00", "10.00", null,
                entry("CUSTOMER", "APPROVED", "1040.00", "r", "1030.00", "d", "2026-12-14T05:00:00Z")));
        deviations.add(staff("1100.00", "60.00", "0.00", "100.00", "1000.00", "0.01",
                entry("CUSTOMER", "APPROVED", "1040.00", "r", "100.00", "d", "2026-12-14T05:00:00Z")));  // expects 60.00
        deviations.add(staff("1100.00", "60.00", "0.00", "10.00", "1090.00", "60.00",
                entry("COLLECTION_EXCESS", "APPROVED", "60.00", null, "10.00", "d", "2026-12-14T05:00:00Z"))); // expects 10.00
        // A completed entry: no refund object, a floor, counted as open, a missing approval column.
        var noObject = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null);
        noObject.put("refund", null);
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, noObject));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", "0.01",
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null)));
        deviations.add(staff("1040.00", "0.00", "200.00", "200.00", "640.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null)));
        var noApproval = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null);
        noApproval.put("approvedAmount", null);
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, noApproval));
        var noReason = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null);
        noReason.put("decisionReason", null);
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, noReason));
        // A refund object on an entry that is not completed.
        var early = entry("CUSTOMER", "APPROVED", "1040.00", "r", "200.00", "d", "2026-12-14T05:00:00Z");
        early.put("refund", refundObject("200.00", "2026-12-13", "ref", null));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", "0.01", early));
        // The refunded figure: not the sum, above the collection, above the approval.
        deviations.add(staff("1040.00", "0.00", "199.99", "0.00", "840.01", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null)));
        deviations.add(staff("1040.00", "0.00", "0.00", "0.00", "1040.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null)));
        deviations.add(staff("1040.00", "0.00", "1050.00", "0.00", "0.00", null,
                completed("CUSTOMER", "1050.00", "r", "1050.00", "1050.00", "2026-12-13", "ref", null)));
        deviations.add(staff("1040.00", "0.00", "200.01", "0.00", "839.99", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.01", "2026-12-13", "ref", null)));
        // The refund object: order, extra key, missing key, bad date, date after the entry time, blank evidence.
        var reordered = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null);
        var swapped = new LinkedHashMap<String, Object>();
        swapped.put("refundedOn", "2026-12-13");
        swapped.put("amount", "200.00");
        swapped.put("reference", "ref");
        swapped.put("note", null);
        swapped.put("recordedBy", "moderator");
        swapped.put("recordedAt", RECORDED_AT);
        reordered.put("refund", swapped);
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, reordered));
        var withExtra = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null);
        object(withExtra.get("refund")).put("state", "x");
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, withExtra));
        var missing = completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", null);
        object(missing.get("refund")).remove("recordedBy");
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null, missing));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "13-12-2026", "ref", null)));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-15", "ref", null)));  // after 14th
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", " ", null)));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "r".repeat(101), null)));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", "n".repeat(501))));
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.00", "2026-12-13", "ref", "  ")));
        deviations.add(staff("1040.00", "0.00", "250.00", "0.00", "790.00", null,
                completed("CUSTOMER", "1040.00", "r", "300.00", "250.00", "2026-12-13", "ref", null))); // short, no note
        deviations.add(staff("1040.00", "0.00", "200.00", "0.00", "840.00", null,
                completed("CUSTOMER", "1040.00", "r", "200.00", "200.0", "2026-12-13", "ref", null)));  // not scale 2
        for (var payment : deviations) {
            assertThatThrownBy(() -> RefundTestApi.staffPayment(detail(payment))).as("deviation %s", payment)
                    .isInstanceOf(AssertionError.class);
        }
    }

    private static Map<String, Object> customer(String paid, boolean canRequest, Map<String, Object> refund) {
        return customer(paid, "0.00", canRequest, refund);
    }

    private static Map<String, Object> customer(String paid, String refunded, boolean canRequest,
                                                Map<String, Object> refund) {
        var payment = new LinkedHashMap<String, Object>();
        payment.put("paid", paid);
        payment.put("refunded", refunded);
        payment.put("canRequestRefund", canRequest);
        payment.put("refund", refund);
        return payment;
    }

    private static Map<String, Object> refund(String state, String amount, String reason, String decisionReason,
                                              String earlier) {
        return refund(state, amount, reason, decisionReason, earlier, null);
    }

    private static Map<String, Object> refund(String state, String amount, String reason, String decisionReason,
                                              String earlier, String refundedOn) {
        var refund = new LinkedHashMap<String, Object>();
        refund.put("state", state);
        refund.put("amount", amount);
        refund.put("reason", reason);
        refund.put("decisionReason", decisionReason);
        refund.put("requestedAt", "2026-12-14T04:10:00Z");
        refund.put("earlierRejectionReason", earlier);
        refund.put("refundedOn", refundedOn);
        return refund;
    }

    /** A staff payment of a 1040.00 Order collected at {@code collected} (none when null), with {@code refunded} given. */
    @SafeVarargs
    private static Map<String, Object> staff(String collected, String excess, String refunded, String openRefund,
                                             String refundable, String minApproval, Map<String, Object>... refunds) {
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
        payment.put("refunded", refunded);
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
        entry.put("refund", null);
        return entry;
    }

    /** A {@code COMPLETED} entry: approved {@code approved}, recorded {@code amount} on {@code refundedOn}. */
    private static Map<String, Object> completed(String source, String requested, String customerReason,
                                                 String approved, String amount, String refundedOn, String reference,
                                                 String note) {
        var entry = entry(source, "COMPLETED", requested, "CUSTOMER".equals(source) ? customerReason : null,
                approved, "d", "2026-12-14T05:00:00Z");
        entry.put("refund", refundObject(amount, refundedOn, reference, note));
        return entry;
    }

    private static Map<String, Object> refundObject(String amount, String refundedOn, String reference, String note) {
        var record = new LinkedHashMap<String, Object>();
        record.put("amount", amount);
        record.put("refundedOn", refundedOn);
        record.put("reference", reference);
        record.put("note", note);
        record.put("recordedBy", "moderator");
        record.put("recordedAt", RECORDED_AT);
        return record;
    }

    private static Map<String, Object> object(Object value) { return DiscountTestApi.object(value); }

    private static Map<String, Object> detail(Map<String, Object> payment) {
        return Map.of("payment", payment, "summary", Map.of("total", "1040.00"));
    }
}
