package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 35 U-B1: the section 5.2 arithmetic, the bounds, the floor [OD23], the void rule and the submit outcomes. */
class RefundRulesTest {
    private static final BigDecimal R = RefundRules.NO_COMPLETED_REFUNDS;

    // U-B1: table 5.2 (C, open request) -> refunded, openRefund, refundable, cap
    @Test
    void theBalanceFollowsTheOpenRequest() {
        assertBalance(RefundRules.balance(null, R, null, null), "0.00", "0.00", "0.00");
        assertBalance(RefundRules.balance(d("1040.00"), R, null, null), "0.00", "1040.00", "1040.00");
        // A pending request counts at most C − R; an approved one counts its approved amount.
        assertBalance(RefundRules.balance(d("1040.00"), R, RefundRules.PENDING, d("1040.00")), "1040.00", "0.00",
                "1040.00");
        assertBalance(RefundRules.balance(d("500.00"), R, RefundRules.PENDING, d("1040.00")), "500.00", "0.00",
                "500.00");
        assertBalance(RefundRules.balance(d("1040.00"), R, RefundRules.APPROVED, d("200.00")), "200.00", "840.00",
                "1040.00");
        // A voided collection under a pending request: nothing outstanding, nothing open, nothing refundable.
        assertBalance(RefundRules.balance(null, R, RefundRules.PENDING, d("1040.00")), "0.00", "0.00", "0.00");
        assertThat(RefundRules.balance(d("1.00"), R, null, null).refunded()).isEqualTo("0.00");
        assertThat(RefundRules.balance(d("1040.00"), R, null, null).toString()).isEqualTo("Balance[]");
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

    // U-B1 [OD23]: the floor per source, excess and excessOpened, and approvable at floor − 0.01 / floor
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
    }

    private static void assertBalance(RefundRules.Balance balance, String open, String refundable, String cap) {
        assertThat(balance.refunded()).isEqualTo("0.00");
        assertThat(balance.openRefund()).isEqualTo(open);
        assertThat(balance.refundable()).isEqualTo(refundable);
        assertThat(balance.cap()).isEqualTo(cap);
    }

    private static BigDecimal d(String value) {
        return new BigDecimal(value);
    }
}
