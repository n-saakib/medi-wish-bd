package bd.mediwish.notification;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** Ticket 53 U-53-08: the in-memory heartbeat, the per-step failure counter and the two worker meters. */
class NotificationSignalsTest {
    private static final Instant NOW = Instant.parse("2026-12-09T08:15:00.123456Z");
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

    @Test
    void theHeartbeatStartsEmptyAndNeverMovesBackwards() {
        var signals = signals(true);
        var worker = signals.worker();
        assertThat(worker.enabled()).isTrue();
        assertThat(worker.lastPassAt()).isNull();
        assertThat(worker.createdAt()).isEqualTo(NOW);
        assertThat(signals(false).worker().enabled()).isFalse();

        signals.passCompleted(NOW.minusSeconds(30));
        assertThat(signals.worker().lastPassAt()).isEqualTo(NOW.minusSeconds(30));
        signals.passCompleted(NOW.minusSeconds(5));
        assertThat(signals.worker().lastPassAt()).as("a later pass is kept").isEqualTo(NOW.minusSeconds(5));
        signals.passCompleted(NOW.minusSeconds(60));
        assertThat(signals.worker().lastPassAt()).as("an older pass is ignored").isEqualTo(NOW.minusSeconds(5));
    }

    @Test
    void theHeartbeatAgeGaugeIsSecondsSinceTheLastPassAndNaNWhenNeverRunOrDisabled() {
        var enabled = signals(true);
        enabled.bindTo(registry);
        var gauge = registry.get("mediwish.notifications.worker.heartbeat.age").gauge();
        assertThat(gauge.value()).as("never ran").isNaN();
        assertThat(gauge.getId().getTags()).isEmpty();

        enabled.passCompleted(NOW.minusSeconds(30));
        assertThat(gauge.value()).isEqualTo(30.0);

        var other = new SimpleMeterRegistry();
        var disabled = signals(false);
        disabled.bindTo(other);
        disabled.passCompleted(NOW.minus(Duration.ofMinutes(1)));
        assertThat(other.get("mediwish.notifications.worker.heartbeat.age").gauge().value()).as("disabled").isNaN();
    }

    @Test
    void eachStepFailureCountsUnderItsOwnStepTagOnly() {
        var signals = signals(true);
        signals.bindTo(registry);

        signals.stepFailed("fan-out");
        signals.stepFailed("fan-out");
        signals.stepFailed("claim");

        assertThat(failures("fan-out")).isEqualTo(2.0);
        assertThat(failures("claim")).isEqualTo(1.0);
        assertThat(registry.find("mediwish.notifications.worker.failures").counters())
                .allSatisfy(counter -> assertThat(counter.getId().getTags())
                        .allSatisfy(tag -> assertThat(tag.getKey()).isEqualTo("step")));
    }

    private double failures(String step) {
        return registry.get("mediwish.notifications.worker.failures").tag("step", step).counter().count();
    }

    private static NotificationSignals signals(boolean workerEnabled) {
        var properties = new NotificationProperties("capture", "", workerEnabled, Duration.ofSeconds(5),
                Duration.ofMinutes(2), Duration.ofSeconds(10), 5, Duration.ofSeconds(30), 10);
        return new NotificationSignals(mock(NotificationRepository.class), properties,
                mock(PlatformTransactionManager.class), Clock.fixed(NOW, ZoneOffset.UTC));
    }
}
