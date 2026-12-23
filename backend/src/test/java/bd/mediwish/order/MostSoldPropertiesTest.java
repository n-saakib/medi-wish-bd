package bd.mediwish.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.time.LocalTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 49 U-B3 (E2E-49-03; implementation plan D12): the rules that run in the compact constructor of
 * {@code MostSoldProperties}, so a bad {@code app.most-sold.*} value fails binding and the start, with no Spring
 * context. {@code run-at} is a whole-minute {@code LocalTime}; {@code check-interval} is a positive {@code Duration} of
 * at most one hour, and {@code run-at} is no later than midnight minus {@code check-interval}. A refusal is a {@link RuntimeException} (binding wraps it) whose message never echoes the value.
 *
 * <p>Assumption (lives in {@link #properties} only): the record is {@code MostSoldProperties(LocalTime runAt,
 * Duration checkInterval, boolean workerEnabled)}. Defaults ({@code 03:00}, {@code PT5M}) live in
 * {@code application.yaml}. Written test-first.
 */
@DisplayName("UT-49-03a Most Sold properties")
class MostSoldPropertiesTest {
    private static MostSoldProperties properties(LocalTime runAt, Duration checkInterval) {
        return new MostSoldProperties(runAt, checkInterval, true);
    }

    @ParameterizedTest
    @CsvSource({"03:00, PT5M", "00:00, PT1S", "23:00, PT1H", "23:59, PT1M", "04:30, PT30S"})
    void acceptsAWholeMinuteRunAtAndAnIntervalUpToOneHour(String runAt, String interval) {
        var accepted = properties(LocalTime.parse(runAt), Duration.parse(interval));

        assertThat(accepted.runAt()).isEqualTo(LocalTime.parse(runAt));
        assertThat(accepted.checkInterval()).isEqualTo(Duration.parse(interval));
    }

    @ParameterizedTest(name = "run-at {0}, interval {1}: {2}")
    @CsvSource({
            ",             PT5M,      run-at",
            "03:00:30,     PT5M,      run-at",
            "03:00:00.001, PT5M,      run-at",
            "03:00,        ,          interval",
            "03:00,        PT0S,      interval",
            "03:00,        -PT5M,     interval",
            "03:00,        PT-1S,     interval",
            "03:00,        PT1H1S,    interval",
            "03:00,        PT1H0.001S, interval",
            "03:00,        PT2H,      interval",
            "03:00,        P1D,       interval",
            "23:59,        PT1H,      late run-at",
            "23:01,        PT1H,      late run-at",
            "23:59,        PT2M,      late run-at",
            "23:30,        PT31M,     late run-at",
            "23:59:00,     PT1H,      late run-at"
    })
    void refusesABadRunAtOrIntervalWithoutEchoingIt(String runAt, String interval, String rule) {
        String message = switch (rule) {
            case "run-at" -> "app.most-sold.run-at must be a whole-minute time";
            case "interval" -> "app.most-sold.check-interval must be positive and at most one hour";
            default -> "app.most-sold.run-at must be no later than midnight minus app.most-sold.check-interval";
        };
        LocalTime time = runAt == null ? null : LocalTime.parse(runAt);
        Duration delay = interval == null ? null : Duration.parse(interval);

        var refusal = assertThatThrownBy(() -> properties(time, delay)).isInstanceOf(RuntimeException.class)
                .hasMessage(message);
        if (runAt != null && !rule.equals("interval")) refusal.hasMessageNotContaining(runAt);
        if (interval != null && rule.equals("interval")) refusal.hasMessageNotContaining(interval);
    }
}
