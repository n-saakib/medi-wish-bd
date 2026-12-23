package bd.mediwish.order;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Duration;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;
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
        return new WorkQueueProperties(Arrays.stream(boundaries).map(Duration::parse).toList());
    }

    @ParameterizedTest
    @CsvSource({
            "PT24H, PT72H",
            "PT12H, PT48H",
            "PT1H,  PT2H",
            "PT24H, PT168H",
            "P1D,   P3D",
            "PT36H, PT37H",
            "PT24H, PT87600H"
    })
    void acceptsTwoIncreasingWholeHourBoundaries(String first, String second) {
        var accepted = properties(first, second);

        assertThat(accepted.agingBoundaries()).containsExactly(Duration.parse(first), Duration.parse(second));
    }

    @ParameterizedTest(name = "[{0}]")
    @ValueSource(strings = {
            "",                        // none
            "PT24H",                   // one
            "PT24H PT72H PT96H",       // three
            "PT0H PT24H",              // zero, on each side
            "PT24H PT0H",
            "-PT24H PT72H",            // negative, on each side
            "PT24H -PT72H",
            "PT90M PT72H",             // not whole hours
            "PT24H PT72H0.001S",       // below a second
            "PT24H PT24H",             // equal
            "PT73H PT72H",             // decreasing
            "PT24H PT87601H",          // over ten years
            "PT24H PT9999999999H"
    })
    void refusesAnyOtherBoundaries(String row) {
        // Parsed outside the assertion, so a mistyped row cannot count as a refusal.
        var boundaries = Arrays.stream(row.split(" ")).filter(text -> !text.isEmpty()).map(Duration::parse).toList();

        assertThatThrownBy(() -> new WorkQueueProperties(boundaries)).isInstanceOf(RuntimeException.class);
    }
}
