package bd.mediwish.auth;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class CurrentPasswordAttemptLimitTest {
    private static final UUID USER = UUID.randomUUID();
    private static final Instant START = Instant.parse("2026-10-19T00:00:00Z");
    private static final Duration HOUR = Duration.ofHours(1);

    @Test
    void noRowOrFewerThanTheMaximumAllowsAnotherCheck() {
        assertThat(CurrentPasswordAttemptLimit.allows(null, START, 5, HOUR)).isTrue();
        assertThat(CurrentPasswordAttemptLimit.allows(new CurrentPasswordAttemptLimit(USER, START, 4), START, 5, HOUR))
                .isTrue();
        assertThat(CurrentPasswordAttemptLimit.allows(new CurrentPasswordAttemptLimit(USER, START, 5), START, 5, HOUR))
                .isFalse();
    }

    @Test
    void anExhaustedWindowBlocksUntilItsEndInstant() {
        var exhausted = new CurrentPasswordAttemptLimit(USER, START, 5);
        assertThat(CurrentPasswordAttemptLimit.allows(exhausted, START.plus(HOUR).minusMillis(1), 5, HOUR)).isFalse();
        assertThat(CurrentPasswordAttemptLimit.allows(exhausted, START.plus(HOUR), 5, HOUR)).isTrue();
    }

    @Test
    void aWrongAttemptStartsAWindowIncrementsTheOpenOneAndRestartsAnExpiredOne() {
        var first = CurrentPasswordAttemptLimit.afterWrongAttempt(USER, null, START, HOUR);
        assertThat(first.attempts()).isOne();

        var second = CurrentPasswordAttemptLimit.afterWrongAttempt(USER, first, START.plusSeconds(60), HOUR);
        assertThat(second).isSameAs(first);
        assertThat(second.attempts()).isEqualTo(2);

        var restarted = CurrentPasswordAttemptLimit.afterWrongAttempt(USER, second, START.plus(HOUR), HOUR);
        assertThat(restarted).isNotSameAs(second);
        assertThat(restarted.attempts()).isOne();
        assertThat(CurrentPasswordAttemptLimit.allows(restarted, START.plus(HOUR), 1, HOUR)).isFalse();
    }
}
