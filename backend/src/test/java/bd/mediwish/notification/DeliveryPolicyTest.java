package bd.mediwish.notification;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 26 U-N1 to U-N6: the bounded retry rule with the default settings (5 attempts, 30 s base). */
class DeliveryPolicyTest {
    private static final Instant NOW = Instant.parse("2026-12-07T10:00:00.123456Z");
    private final DeliveryPolicy policy = new DeliveryPolicy(5, Duration.ofSeconds(30));

    // U-N1
    @Test
    void acceptedEndsSentWithoutOutcomeOrDueTime() {
        assertThat(DeliveryPolicy.sent()).isEqualTo(new DeliveryPolicy.Transition(DeliveryState.SENT, null, null));
    }

    // U-N2
    @Test
    void aFinalOutcomeFailsAtOnceOnAnyAttempt() {
        for (var outcome : EnumSet.of(OutcomeCode.REJECTED, OutcomeCode.NO_RECIPIENT, OutcomeCode.LOCAL_FAILURE)) {
            for (int attempt = 1; attempt <= 7; attempt++) {
                assertThat(policy.after(outcome, attempt, NOW)).as(outcome + " at " + attempt)
                        .isEqualTo(new DeliveryPolicy.Transition(DeliveryState.FAILED, outcome, null));
            }
        }
    }

    // U-N3
    @Test
    void aRetryableOutcomeWaitsFourTimesLongerEachAttemptUpToOneHour() {
        Duration[] waits = {Duration.ofSeconds(30), Duration.ofMinutes(2), Duration.ofMinutes(8), Duration.ofMinutes(32)};
        for (int attempt = 1; attempt <= 4; attempt++) {
            assertThat(policy.after(OutcomeCode.PROVIDER_UNAVAILABLE, attempt, NOW)).as("attempt " + attempt)
                    .isEqualTo(new DeliveryPolicy.Transition(DeliveryState.PENDING, OutcomeCode.PROVIDER_UNAVAILABLE,
                            NOW.plus(waits[attempt - 1])));
        }
        assertThat(DeliveryPolicy.BACKOFF_FACTOR).isEqualTo(4);
        assertThat(DeliveryPolicy.MAX_BACKOFF).isEqualTo(Duration.ofHours(1));
        var large = new DeliveryPolicy(100, Duration.ofSeconds(30));
        assertThat(large.backoff(5)).isEqualTo(Duration.ofHours(1));
        assertThat(large.backoff(99)).isEqualTo(Duration.ofHours(1));
        assertThat(large.after(OutcomeCode.PROVIDER_UNAVAILABLE, 60, NOW).nextAttemptAt()).isEqualTo(NOW.plusSeconds(3600));
    }

    // U-N4
    @Test
    void aRetryableOutcomeAtTheLastAttemptFails() {
        assertThat(policy.after(OutcomeCode.PROVIDER_UNAVAILABLE, 5, NOW)).isEqualTo(
                new DeliveryPolicy.Transition(DeliveryState.FAILED, OutcomeCode.PROVIDER_UNAVAILABLE, null));
    }

    // U-N5
    @Test
    void anUnknownOutcomeRetriesBelowTheLastAttemptAndEndsUnknownAtIt() {
        for (var outcome : EnumSet.of(OutcomeCode.PROVIDER_UNKNOWN, OutcomeCode.INTERRUPTED)) {
            assertThat(policy.after(outcome, 4, NOW)).as(outcome.name()).isEqualTo(
                    new DeliveryPolicy.Transition(DeliveryState.PENDING, outcome, NOW.plus(Duration.ofMinutes(32))));
            assertThat(policy.after(outcome, 5, NOW)).as(outcome.name())
                    .isEqualTo(new DeliveryPolicy.Transition(DeliveryState.UNKNOWN, outcome, null));
        }
    }

    // U-N6
    @Test
    void noOutcomeIsPendingAtOrPastTheLastAttemptOrDueInThePast() {
        for (var outcome : OutcomeCode.values()) {
            for (int attempt = 1; attempt <= 8; attempt++) {
                var next = policy.after(outcome, attempt, NOW);
                assertThat(next.outcome()).isEqualTo(outcome);
                if (attempt >= 5) assertThat(next.state()).as(outcome + " at " + attempt).isNotEqualTo(DeliveryState.PENDING);
                if (next.state() == DeliveryState.PENDING) {
                    assertThat(next.nextAttemptAt()).as(outcome + " at " + attempt).isAfter(NOW);
                } else {
                    assertThat(next.nextAttemptAt()).as(outcome + " at " + attempt).isNull();
                }
                assertThat(next.state()).isNotIn(DeliveryState.SENDING, DeliveryState.SENT);
            }
        }
    }
}
