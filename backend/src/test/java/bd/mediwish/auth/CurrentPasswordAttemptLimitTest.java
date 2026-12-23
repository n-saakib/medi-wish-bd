package bd.mediwish.auth;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class CurrentPasswordAttemptLimitTest {
    private static final UUID USER = UUID.randomUUID();
    private static final Instant START = Instant.parse("2026-10-19T00:00:00Z");
    private static final Duration HOUR = Duration.ofHours(1);

    @ParameterizedTest(name = "{0} attempts, {1} ms after the start: {2}")
    @CsvSource({"none, 0, true", "4, 0, true", "5, 0, false", "5, 3599999, false", "5, 3600000, true"})
    void anotherCheckIsAllowedBelowTheMaximumOrAfterTheWindow(String attempts, long elapsed, boolean allowed) {
        var row = attempts.equals("none") ? null
                : new CurrentPasswordAttemptLimit(USER, START, Integer.parseInt(attempts));
        assertThat(CurrentPasswordAttemptLimit.allows(row, START.plusMillis(elapsed), 5, HOUR)).isEqualTo(allowed);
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
