package bd.mediwish.closure;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 47 U-B6: {@code app.closure.sweep-enabled} defaults to true and {@code app.closure.sweep-interval} to
 * {@code PT1M}; a non-positive interval is refused by {@code validate()} (called by the servlet start check) with a constant message
 * that does not echo the configured value.
 * The page size is a constant of the sweep, not a property.
 */
class ClosurePropertiesTest {
    private static ClosureProperties bind(Map<String, String> source) {
        return new Binder(new MapConfigurationPropertySource(source)).bindOrCreate("app.closure", ClosureProperties.class);
    }

    @Test
    void theDefaultsAreAnEnabledSweepEveryMinute() {
        var properties = bind(Map.of());

        assertThat(properties.sweepEnabled()).isTrue();
        assertThat(properties.sweepInterval()).isEqualTo(Duration.ofMinutes(1));
    }

    @Test
    void bothSettingsCanBeOverridden() {
        var properties = bind(Map.of("app.closure.sweep-enabled", "false", "app.closure.sweep-interval", "PT0.2S"));

        assertThat(properties.sweepEnabled()).isFalse();
        assertThat(properties.sweepInterval()).isEqualTo(Duration.ofMillis(200));
    }

    @Test
    void aZeroOrNegativeIntervalIsRefusedWithAConstantMessageThatEchoesNoValue() {
        for (String invalid : new String[] {"PT0S", "-PT5S", "PT-7S"}) {
            assertThatThrownBy(() -> new ClosureProperties(true, Duration.parse(invalid)).validate())
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage(ClosureProperties.INTERVAL_RULE)
                    .hasMessageNotContainingAny(invalid, "5", "7");
        }
        // The rule applies whether or not this process runs the sweep: a bad interval is a bad configuration.
        assertThatThrownBy(() -> new ClosureProperties(false, Duration.ZERO).validate())
                .isInstanceOf(IllegalStateException.class).hasMessage(ClosureProperties.INTERVAL_RULE);
        assertThatThrownBy(() -> new ClosureProperties(true, null).validate())
                .isInstanceOf(IllegalStateException.class).hasMessage(ClosureProperties.INTERVAL_RULE);
    }

    @Test
    void theRuleNamesTheSettingAndNotItsValue() {
        assertThat(ClosureProperties.INTERVAL_RULE).contains("app.closure.sweep-interval").contains("positive");
    }

    @Test
    void aPositiveIntervalIsAccepted() {
        var properties = new ClosureProperties(true, Duration.ofNanos(1));
        properties.validate();
        assertThat(properties.sweepInterval()).isEqualTo(Duration.ofNanos(1));
    }
}
