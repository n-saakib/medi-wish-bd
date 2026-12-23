package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.TimeZone;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 U-B1: the section 5.2 arithmetic, the bounds, the floor [OD23], the void rule and the submit outcomes.
 * Ticket 36 U-B1 adds real {@code R}, the unreturned excess (D12), the record floor and bounds (D5) and the money date
 * (D7), run under a non-Dhaka default zone so a default-zone date bug fails on the Bangladesh-zone dev machine.
 */
class RefundRulesTest {
    private static final BigDecimal R = RefundRules.ZERO;
    private static TimeZone previousZone;

    @BeforeAll
    static void utc() {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
    }

    @AfterAll
    static void restoreZone() {
        TimeZone.setDefault(previousZone);
    }

    // U-B1: table 5.2 (C, R, open request) -> refunded, openRefund, refundable, cap. Ticket 36: R is a real sum of the
    // recorded Refunds; an approval alone is never in it.
    @Test
    void theBalanceFollowsTheOpenRequest() {
        var paid = d("1040.00");
        assertBalance("no collection", RefundRules.balance(null, R, null, null), "0.00", "0.00", "0.00", "0.00");
        assertBalance("nothing open", RefundRules.balance(paid, R, null, null), "0.00", "0.00", "1040.00", "1040.00");
        // A pending request counts at most C − R; an approved one counts its approved amount.
        assertBalance("pending", RefundRules.balance(paid, R, RefundRules.PENDING, d("1040.00")), "0.00", "1040.00",
                "0.00", "1040.00");
        assertBalance("pending above C", RefundRules.balance(d("500.00"), R, RefundRules.PENDING, d("1040.00")),
                "0.00", "500.00", "0.00", "500.00");
        assertBalance("approved, not recorded", RefundRules.balance(paid, R, RefundRules.APPROVED, d("200.00")),
                "0.00", "200.00", "840.00", "1040.00");
        // A voided collection under a pending request: nothing outstanding, nothing open, nothing refundable.
        assertBalance("pending, voided", RefundRules.balance(null, R, RefundRules.PENDING, d("1040.00")), "0.00",
                "0.00", "0.00", "0.00");
        assertBalance("recorded 200", RefundRules.balance(paid, d("200.00"), null, null), "200.00", "0.00", "840.00",
                "840.00");
        assertBalance("recorded 450", RefundRules.balance(paid, d("450.00"), null, null), "450.00", "0.00", "590.00",
                "590.00");
        assertBalance("all recorded", RefundRules.balance(paid, paid, null, null), "1040.00", "0.00", "0.00", "0.00");
        assertBalance("pending after 1000", RefundRules.balance(paid, d("1000.00"), RefundRules.PENDING,
                d("1040.00")), "1000.00", "40.00", "0.00", "40.00");

        // After a recorded 200 the cap is 840.00.
        var cap = RefundRules.balance(paid, d("200.00"), null, null).cap();
        assertThat(RefundRules.approvable(d("300.00"), RefundRules.MIN_APPROVAL, cap)).as("300 of 840").isTrue();
        assertThat(RefundRules.approvable(d("841.00"), RefundRules.MIN_APPROVAL, cap)).as("841 of 840").isFalse();

        assertThat(RefundRules.balance(d("1.00"), R, null, null).refunded()).isEqualTo("0.00");
        assertThat(RefundRules.balance(paid, R, null, null).toString()).isEqualTo("Balance[]");
    }

    // U-B1: bounds ৳0.01 (0 refused) and the cap ± 0.01
    @Test
    void anApprovalLiesBetweenTheFloorAndTheCap() {
        BigDecimal cap = d("1040.00");
        BigDecimal min = RefundRules.MIN_APPROVAL;
        assertThat(RefundRules.approvable(d("0.00"), min, cap)).isFalse();
        assertThat(RefundRules.approvable(d("0.01"), min, cap)).isTrue();
        assertThat(RefundRules.approvable(d("1039.99"), min, cap)).isTrue();
        assertThat(RefundRules.approvable(d("1040.00"), min, cap)).isTrue();
        assertThat(RefundRules.approvable(d("1040.01"), min, cap)).isFalse();
        assertThat(RefundRules.approvable(d("-1.00"), min, cap)).isFalse();
        assertThat(RefundRules.approvable(d("0.01"), min, d("0.00"))).as("a cap of 0 leaves only a rejection")
                .isFalse();
    }

    // U-B1 [OD23]: the floor per source, excess and excessOpened, and approvable at floor − 0.01 / floor. Ticket 36
    // U-B1 [D12]: the excess not yet handed back and the floor with R
    @Test
    void theFloorIsTheExcessOnlyForACustomerRequestWithNoExcessRequestOpened() {
        BigDecimal excess = d("248.75");
        assertThat(RefundRules.floor(RefundRules.CUSTOMER, excess, () -> false)).isEqualTo("248.75");
        assertThat(RefundRules.floor(RefundRules.CUSTOMER, excess, () -> true)).isEqualTo("0.01");
        assertThat(RefundRules.floor(RefundRules.CUSTOMER, d("0.00"), () -> false)).isEqualTo("0.01");
        assertThat(RefundRules.floor(RefundRules.EXCESS, excess, () -> false)).isEqualTo("0.01");
        assertThat(RefundRules.floor(RefundRules.EXCESS, excess, () -> true)).isEqualTo("0.01");

        BigDecimal floor = RefundRules.floor(RefundRules.CUSTOMER, excess, () -> false);
        assertThat(RefundRules.approvable(d("248.74"), floor, d("1288.75"))).isFalse();
        assertThat(RefundRules.approvable(d("248.75"), floor, d("1288.75"))).isTrue();
        assertThat(RefundRules.approvable(d("1288.75"), floor, d("1288.75"))).isTrue();

        assertThat(RefundRules.unreturnedExcess(d("60.00"), d("0.00"))).isEqualTo("60.00");
        assertThat(RefundRules.unreturnedExcess(d("60.00"), d("30.00"))).isEqualTo("30.00");
        assertThat(RefundRules.unreturnedExcess(d("60.00"), d("60.00"))).isEqualTo("0.00");
        assertThat(RefundRules.unreturnedExcess(d("60.00"), d("200.00"))).isEqualTo("0.00");
        assertThat(RefundRules.unreturnedExcess(d("0.00"), d("0.00"))).isEqualTo("0.00");
        // C 1,100 (excess 60), no excess request: R 0 -> floor 60; R 30 -> 30; R 60 -> 0.01
        assertThat(RefundRules.floor(RefundRules.CUSTOMER, RefundRules.unreturnedExcess(d("60.00"), R), () -> false))
                .isEqualTo("60.00");
        assertThat(RefundRules.floor(RefundRules.CUSTOMER, RefundRules.unreturnedExcess(d("60.00"), d("30.00")),
                () -> false)).isEqualTo("30.00");
        assertThat(RefundRules.floor(RefundRules.CUSTOMER, RefundRules.unreturnedExcess(d("60.00"), d("60.00")),
                () -> { throw new AssertionError("no excess is left, nothing to ask"); })).isEqualTo("0.01");
    }

    // U-B1: a void needs no approved open amount and no completed refund
    @Test
    void aVoidIsRefusedOnlyByAnApprovedOrCompletedAmount() {
        assertThat(RefundRules.voidAllowed(d("0.00"), R)).isTrue();
        assertThat(RefundRules.voidAllowed(d("0.01"), R)).isFalse();
        assertThat(RefundRules.voidAllowed(d("0.00"), d("0.01"))).isFalse();
    }

    // U-B1: the three submit outcomes
    @Test
    void aSubmitAnswersAnOpenRequestCreatesWhenSomethingIsOutstandingElseNothing() {
        assertThat(RefundRules.submit(true, null, R)).isEqualTo(RefundRules.Submit.EXISTING);
        assertThat(RefundRules.submit(true, d("1040.00"), R)).isEqualTo(RefundRules.Submit.EXISTING);
        assertThat(RefundRules.submit(false, d("0.01"), R)).isEqualTo(RefundRules.Submit.CREATE);
        assertThat(RefundRules.submit(false, null, R)).isEqualTo(RefundRules.Submit.NOTHING);
        assertThat(RefundRules.submit(false, d("0.00"), R)).isEqualTo(RefundRules.Submit.NOTHING);
        assertThat(RefundRules.outstanding(d("1040.00"), R)).isEqualTo("1040.00");
        assertThat(RefundRules.outstanding(null, R)).isEqualTo("0.00");
        // Ticket 36: the next request is C - R, and R = C leaves nothing to request.
        assertThat(RefundRules.submit(false, d("1040.00"), d("200.00"))).isEqualTo(RefundRules.Submit.CREATE);
        assertThat(RefundRules.outstanding(d("1040.00"), d("200.00"))).isEqualTo("840.00");
        assertThat(RefundRules.submit(false, d("1040.00"), d("1040.00"))).isEqualTo(RefundRules.Submit.NOTHING);
    }

    // Ticket 36 U-B1 [D5]: amount bounds 0, 0.001-ish, 0.01, approved, approved + 0.01, and the note below the approval
    @Test
    void anAmountLiesBetweenTheFloorAndTheApprovalAndAShortOneNeedsANote() {
        BigDecimal approved = d("200.00");
        BigDecimal floor = RefundRules.recordFloor(d("0.00"), approved);
        assertThat(RefundRules.recordable(d("0.00"), floor, approved, "why")).isFalse();
        assertThat(RefundRules.recordable(d("0.01"), floor, approved, "why")).isTrue();
        assertThat(RefundRules.recordable(d("0.01"), floor, approved, null)).as("short without a note").isFalse();
        assertThat(RefundRules.recordable(d("199.99"), floor, approved, null)).isFalse();
        assertThat(RefundRules.recordable(d("199.99"), floor, approved, "why")).isTrue();
        assertThat(RefundRules.recordable(d("200.00"), floor, approved, null)).isTrue();
        assertThat(RefundRules.recordable(d("200.00"), floor, approved, "why")).isTrue();
        assertThat(RefundRules.recordable(d("200.01"), floor, approved, "why")).isFalse();
        assertThat(RefundRules.recordable(d("-1.00"), floor, approved, "why")).isFalse();
        // excess 60 with a customer approval of 100: floor 60
        BigDecimal excessFloor = RefundRules.recordFloor(d("60.00"), d("100.00"));
        assertThat(RefundRules.recordable(d("59.99"), excessFloor, d("100.00"), "why")).isFalse();
        assertThat(RefundRules.recordable(d("60.00"), excessFloor, d("100.00"), "why")).isTrue();
        assertThat(RefundRules.recordable(d("60.00"), excessFloor, d("100.00"), null)).isFalse();
        assertThat(RefundRules.recordable(d("100.00"), excessFloor, d("100.00"), null)).isTrue();
        // an excess approval below the excess: only the full amount
        BigDecimal capped = RefundRules.recordFloor(d("60.00"), d("10.00"));
        assertThat(RefundRules.recordable(d("9.99"), capped, d("10.00"), "why")).isFalse();
        assertThat(RefundRules.recordable(d("10.00"), capped, d("10.00"), null)).isTrue();
        // an approval of 0.01 below the excess: the floor is the approval itself
        BigDecimal smallest = RefundRules.recordFloor(d("60.00"), d("0.01"));
        assertThat(RefundRules.recordable(d("0.00"), smallest, d("0.01"), "why")).isFalse();
        assertThat(RefundRules.recordable(d("0.01"), smallest, d("0.01"), null)).isTrue();
    }

    // Ticket 36 U-B1 [D7]: the money date on the Asia/Dhaka calendar, under a UTC default zone
    @Test
    void theMoneyDateIsOnTheDhakaCalendarBetweenTheCollectionAndToday() {
        Instant collected = Instant.parse("2026-12-10T09:00:00Z");
        Instant now = Instant.parse("2026-12-14T09:00:00Z");
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-10"), collected, now)).isTrue();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-14"), collected, now)).isTrue();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-12"), collected, now)).isTrue();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-09"), collected, now)).isFalse();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-15"), collected, now)).isFalse();
        // collected 2026-12-13T18:30Z is 14 Dec 00:30 in Dhaka: 13 Dec is before the collection
        Instant midnight = Instant.parse("2026-12-13T18:30:00Z");
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-13"), midnight, now)).isFalse();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-14"), midnight, now)).isTrue();
        // now 2026-12-14T18:00Z is 15 Dec 00:00 in Dhaka: 15 Dec is today, 16 Dec is tomorrow
        Instant lateNow = Instant.parse("2026-12-14T18:00:00Z");
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-15"), collected, lateNow)).isTrue();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-16"), collected, lateNow)).isFalse();
        // one second earlier is still 14 Dec in Dhaka
        Instant justBefore = Instant.parse("2026-12-14T17:59:59Z");
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-14"), collected, justBefore)).isTrue();
        assertThat(RefundRules.dateAllowed(LocalDate.parse("2026-12-15"), collected, justBefore)).isFalse();
    }

    private static void assertBalance(String row, RefundRules.Balance balance, String refunded, String open,
                                      String refundable, String cap) {
        assertThat(balance.refunded()).as(row).isEqualTo(refunded);
        assertThat(balance.openRefund()).as(row).isEqualTo(open);
        assertThat(balance.refundable()).as(row).isEqualTo(refundable);
        assertThat(balance.cap()).as(row).isEqualTo(cap);
    }

    private static BigDecimal d(String value) {
        return new BigDecimal(value);
    }
}
