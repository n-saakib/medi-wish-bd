package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 48 U-B1 (implementation plan D5, W1): the aging-boundary rules that run in the compact constructor of
 * {@code WorkQueueProperties(List<Duration> agingBoundaries)}, so a bad {@code app.work-queues.aging-boundaries} fails
 * binding and the start, and no Spring context is needed. The defaults ({@code PT24H,PT72H}) live only in
 * {@code application.yaml}; IT-48-01a pins {@code [24, 72]}. The record's single component is the one assumption of this
 * test and lives only in {@link #properties}. A refusal is asserted as a {@link RuntimeException}, because the plan
 * does not name its type: binding wraps it either way.
 */
class WorkQueuePropertiesTest {
    private static WorkQueueProperties properties(String... boundaries) {
        return new WorkQueueProperties(java.util.Arrays.stream(boundaries).map(Duration::parse).toList());
    }

    @ParameterizedTest
    @CsvSource({
            "PT24H, PT72H",
            "PT12H, PT48H",
            "PT1H,  PT2H",
            "PT24H, PT168H",
            "P1D,   P3D",
            "PT36H, PT37H"
    })
    void acceptsTwoIncreasingWholeHourBoundaries(String first, String second) {
        var accepted = properties(first, second);

        assertThat(accepted.agingBoundaries()).containsExactly(Duration.parse(first), Duration.parse(second));
    }

    @Test
    void refusesOneOrThreeOrNoBoundaries() {
        assertThatThrownBy(() -> properties("PT24H")).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> properties("PT24H", "PT72H", "PT96H")).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> new WorkQueueProperties(List.of())).isInstanceOf(RuntimeException.class);
    }

    @ParameterizedTest
    @CsvSource({
            "PT0H,  PT24H",
            "PT24H, PT0H",
            "PT-1H, PT24H",
            "-PT24H, PT72H",
            "PT24H, -PT72H",
            "PT0S,  PT0S"
    })
    void refusesZeroOrNegativeBoundaries(String first, String second) {
        assertThatThrownBy(() -> properties(first, second)).isInstanceOf(RuntimeException.class);
    }

    @ParameterizedTest
    @CsvSource({
            "PT90M,    PT72H",
            "PT24H,    PT4501M",
            "PT24H30M, PT72H",
            "PT24H,    PT72H1S",
            "PT24H,    PT72H0.001S"
    })
    void refusesABoundaryThatIsNotAWholeNumberOfHours(String first, String second) {
        assertThatThrownBy(() -> properties(first, second)).isInstanceOf(RuntimeException.class);
    }

    @ParameterizedTest
    @CsvSource({
            "PT24H, PT24H",
            "PT72H, PT24H",
            "PT73H, PT72H"
    })
    void refusesEqualOrDecreasingPairs(String first, String second) {
        assertThatThrownBy(() -> properties(first, second)).isInstanceOf(RuntimeException.class);
    }

    @Test
    void refusesABoundaryLongerThanTenYearsAndAcceptsExactlyTenYears() {
        assertThatThrownBy(() -> properties("PT24H", "PT87601H")).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> properties("PT24H", "PT9999999999H")).isInstanceOf(RuntimeException.class);
        assertThat(properties("PT24H", "PT87600H").agingBoundaries()).containsExactly(
                Duration.ofHours(24), Duration.ofHours(87_600));
    }

    @Test
    void anExplicitDefaultPairIsAccepted() {
        assertThatCode(() -> properties("PT24H", "PT72H")).doesNotThrowAnyException();
    }
}
