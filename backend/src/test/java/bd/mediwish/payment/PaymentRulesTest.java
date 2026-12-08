package bd.mediwish.payment;

import bd.mediwish.order.PaymentMethod;
import bd.mediwish.payment.PaymentRules.Decision;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 27 U-B1: payability, the decision for one request in the order of impl 4.5, and the public state. */
class PaymentRulesTest {
    private static final BigDecimal TOTAL = new BigDecimal("117.20");
    private static final String SAME = PaymentRules.fingerprint(TOTAL);
    private static final String OTHER = PaymentRules.fingerprint(new BigDecimal("117.21"));

    @Test
    void onlyAnOnlineOrderInAPayableStatusAtTheSameAmountIsEligible() {
        for (PaymentMethod method : PaymentMethod.values()) {
            for (String status : new String[] {"PLACED", "CONFIRMED", "CANCELLED", "DELIVERED", "OTHER"}) {
                boolean payable = method == PaymentMethod.ONLINE && (status.equals("PLACED") || status.equals("CONFIRMED"));
                assertThat(PaymentRules.eligible(order(method, status), TOTAL)).as(method + " " + status)
                        .isEqualTo(payable);
            }
        }
        var online = order(PaymentMethod.ONLINE, "PLACED");
        assertThat(PaymentRules.eligible(online, new BigDecimal("117.2"))).isTrue();
        assertThat(PaymentRules.eligible(online, new BigDecimal("117.21"))).isFalse();
        assertThat(PaymentRules.eligible(online, new BigDecimal("117.19"))).isFalse();
        assertThat(PaymentRules.payableAmount(online)).isEqualByComparingTo(TOTAL);
    }

    @Test
    void aKnownKeyIsJudgedFirstByItsFingerprintAndThenByItsState() {
        for (boolean eligible : new boolean[] {true, false}) {
            for (boolean liveOther : new boolean[] {true, false}) {
                var live = liveOther ? Optional.of(attempt(AttemptState.OPEN, SAME)) : Optional.<StoredAttempt>empty();
                for (AttemptState state : AttemptState.values()) {
                    var mine = attempt(state, SAME);
                    Decision expected = switch (state) {
                        case INITIATING, UNKNOWN -> Decision.REPLAY;
                        case NOT_OPENED -> Decision.UNAVAILABLE;
                        case OPEN -> eligible ? Decision.REPLAY : Decision.CHANGED;
                    };
                    assertThat(PaymentRules.decide(Optional.of(mine), live, eligible, SAME))
                            .as(state + " eligible=" + eligible + " liveOther=" + liveOther).isEqualTo(expected);
                    assertThat(PaymentRules.decide(Optional.of(attempt(state, OTHER)), live, eligible, SAME))
                            .isEqualTo(Decision.CONFLICT);
                }
            }
        }
    }

    @Test
    void aNewKeyMeetsALiveAttemptBeforeEligibility() {
        for (AttemptState state : new AttemptState[] {AttemptState.INITIATING, AttemptState.OPEN, AttemptState.UNKNOWN}) {
            var live = Optional.of(attempt(state, OTHER));
            assertThat(PaymentRules.decide(Optional.empty(), live, true, SAME)).isEqualTo(Decision.IN_PROGRESS);
            // A stale amount does not hide the "don't pay again" signal.
            assertThat(PaymentRules.decide(Optional.empty(), live, false, SAME)).isEqualTo(Decision.IN_PROGRESS);
        }
        assertThat(PaymentRules.decide(Optional.empty(), Optional.empty(), true, SAME)).isEqualTo(Decision.NEW);
        assertThat(PaymentRules.decide(Optional.empty(), Optional.empty(), false, SAME)).isEqualTo(Decision.CHANGED);
    }

    @Test
    void thePublicStateIsOpenOrVerifyingAndNotOpenedHasNone() {
        assertThat(PaymentRules.publicState(AttemptState.OPEN)).isEqualTo("OPEN");
        assertThat(PaymentRules.publicState(AttemptState.INITIATING)).isEqualTo("VERIFYING");
        assertThat(PaymentRules.publicState(AttemptState.UNKNOWN)).isEqualTo("VERIFYING");
        assertThatThrownBy(() -> PaymentRules.publicState(AttemptState.NOT_OPENED))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(AttemptState.NOT_OPENED.live()).isFalse();
        assertThat(AttemptState.INITIATING.live() && AttemptState.OPEN.live() && AttemptState.UNKNOWN.live()).isTrue();
    }

    static PayableOrder order(PaymentMethod method, String status) {
        return new PayableOrder(UUID.randomUUID(), status, method, TOTAL, "Rahim Uddin", "01712345678", "House 12",
                "Dhaka", 2, null);
    }

    private static StoredAttempt attempt(AttemptState state, String fingerprint) {
        return new StoredAttempt(UUID.randomUUID(), UUID.randomUUID(), fingerprint, TOTAL, state,
                state == AttemptState.OPEN ? "https://gateway.example.test/session" : null);
    }
}
