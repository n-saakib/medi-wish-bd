package bd.mediwish.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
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

    @Test
    void refusesANullOrSecondPrecisionRunAtWithoutEchoingIt() {
        assertThatThrownBy(() -> properties(null, Duration.ofMinutes(5))).isInstanceOf(RuntimeException.class);
        for (LocalTime bad : new LocalTime[]{LocalTime.of(3, 0, 30), LocalTime.of(3, 0, 0, 1_000_000)}) {
            assertThatThrownBy(() -> properties(bad, Duration.ofMinutes(5))).isInstanceOf(RuntimeException.class)
                    .hasMessageNotContaining(bad.toString())
                    .hasMessageContaining("app.most-sold");
        }
    }

    @ParameterizedTest
    @CsvSource({"PT0S", "-PT5M", "PT-1S", "PT1H1S", "PT1H0.001S", "PT2H", "P1D"})
    void refusesAZeroNegativeOrOverOneHourIntervalWithoutEchoingIt(String interval) {
        assertThatThrownBy(() -> properties(LocalTime.of(3, 0), Duration.parse(interval)))
                .isInstanceOf(RuntimeException.class).hasMessageNotContaining(interval)
                .hasMessageContaining("app.most-sold");
    }

    @ParameterizedTest
    @CsvSource({"23:59, PT1H", "23:01, PT1H", "23:59, PT2M", "23:30, PT31M", "23:59:00, PT1H"})
    void refusesARunAtLaterThanMidnightMinusTheIntervalWithoutEchoingIt(String runAt, String interval) {
        assertThatThrownBy(() -> properties(LocalTime.parse(runAt), Duration.parse(interval)))
                .isInstanceOf(RuntimeException.class).hasMessageNotContaining(runAt)
                .hasMessageContaining("app.most-sold.run-at");
    }

    @Test
    void refusesANullInterval() {
        assertThatThrownBy(() -> properties(LocalTime.of(3, 0), null)).isInstanceOf(RuntimeException.class);
    }
}
