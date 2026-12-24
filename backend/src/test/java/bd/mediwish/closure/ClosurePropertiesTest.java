package bd.mediwish.closure;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.boot.web.server.context.WebServerApplicationContext;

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
    void theSettingsDefaultToAnEnabledSweepEveryMinuteAndCanBeOverridden() {
        var defaults = bind(Map.of());

        assertThat(defaults.sweepEnabled()).isTrue();
        assertThat(defaults.sweepInterval()).isEqualTo(Duration.ofMinutes(1));

        var given = bind(Map.of("app.closure.sweep-enabled", "false", "app.closure.sweep-interval", "PT0.2S"));

        assertThat(given.sweepEnabled()).isFalse();
        assertThat(given.sweepInterval()).isEqualTo(Duration.ofMillis(200));
    }

    @Test
    void aZeroOrNegativeIntervalIsRefusedWithAConstantMessageThatEchoesNoValue() {
        String rule = "app.closure.sweep-interval must be positive";
        for (Duration interval : new Duration[] {null, Duration.ZERO, Duration.ofSeconds(-5)}) {
            assertThatThrownBy(() -> new ClosureProperties(true, interval).validate()).as("interval %s", interval)
                    .isInstanceOf(IllegalStateException.class).hasMessage(rule);
        }
        // The rule applies whether or not this process runs the sweep: a bad interval is a bad configuration.
        assertThatThrownBy(() -> new ClosureProperties(false, Duration.ZERO).validate())
                .isInstanceOf(IllegalStateException.class).hasMessage(rule);
        var smallest = new ClosureProperties(true, Duration.ofNanos(1));
        smallest.validate();
        assertThat(smallest.sweepInterval()).isEqualTo(Duration.ofNanos(1));

        // The start check applies the rule before the web server starts.
        var invalid = new ClosureConfiguration.StartCheck(new ClosureProperties(true, Duration.ZERO));
        assertThat(invalid.getPhase()).isEqualTo(WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE - 1);
        assertThatThrownBy(invalid::start).isInstanceOf(IllegalStateException.class).hasMessage(rule);
        assertThat(invalid.isRunning()).isFalse();
        var valid = new ClosureConfiguration.StartCheck(smallest);
        valid.start();
        assertThat(valid.isRunning()).isTrue();
    }
}
