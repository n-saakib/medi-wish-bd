package bd.mediwish.monitoring;

import bd.mediwish.notification.NotificationSignals;
import org.junit.jupiter.api.Test;
import org.springframework.boot.health.contributor.Status;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.ITERABLE;
import static org.assertj.core.api.InstanceOfAssertFactories.MAP;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Ticket 53 U-53-09: the 4.2 {@code operations} component built from the monitor's last snapshot. */
class OperationsHealthIndicatorTest {
    private static final Instant CHECKED = Instant.parse("2026-12-09T08:15:00.123456Z");
    private static final Instant LAST_PASS = Instant.parse("2026-12-09T08:09:30Z");
    private final OperationalMonitor monitor = mock(OperationalMonitor.class);
    private final OperationsHealthIndicator indicator = new OperationsHealthIndicator(monitor);

    @Test
    void beforeTheFirstCheckTheStatusIsUnknown() {
        when(monitor.snapshot()).thenReturn(Optional.empty());

        assertThat(indicator.health().getStatus()).isEqualTo(Status.UNKNOWN);
    }

    @Test
    void withoutActiveAlertsTheComponentIsUpWithTheExactDetails() {
        when(monitor.snapshot()).thenReturn(Optional.of(new OperationalMonitor.Snapshot(CHECKED,
                AlertRules.WorkerState.RUNNING, LAST_PASS, new NotificationSignals.Backlog(Duration.ofMinutes(16), null,
                Duration.ofSeconds(962), 2), Set.of())));

        var health = indicator.health();

        assertThat(health.getStatus()).isEqualTo(Status.UP);
        var details = health.getDetails();
        assertThat(details).containsOnlyKeys("checkedAt", "worker", "lastPassAt", "oldestOverdue",
                "recentlyExhausted", "activeAlerts");
        assertThat(String.valueOf(details.get("checkedAt"))).isEqualTo("2026-12-09T08:15:00.123456Z");
        assertThat(String.valueOf(details.get("worker"))).isEqualTo("RUNNING");
        assertThat(String.valueOf(details.get("lastPassAt"))).isEqualTo("2026-12-09T08:09:30Z");
        assertThat(details.get("oldestOverdue")).asInstanceOf(MAP).containsOnlyKeys("due", "expiredLease", "queued")
                .containsEntry("expiredLease", null)
                .satisfies(stages -> {
                    assertThat(String.valueOf(stages.get("due"))).isEqualTo("PT16M");
                    assertThat(String.valueOf(stages.get("queued"))).isEqualTo("PT16M2S");
                });
        assertThat(((Number) details.get("recentlyExhausted")).longValue()).isEqualTo(2);
        assertThat(details.get("activeAlerts")).asInstanceOf(ITERABLE).isEmpty();

        // A disabled worker keeps the same keys, with null for what it never measured.
        when(monitor.snapshot()).thenReturn(Optional.of(new OperationalMonitor.Snapshot(CHECKED,
                AlertRules.WorkerState.DISABLED, null, new NotificationSignals.Backlog(null, null, null, 0), Set.of())));

        Map<String, Object> disabled = indicator.health().getDetails();

        assertThat(disabled).containsOnlyKeys("checkedAt", "worker", "lastPassAt", "oldestOverdue",
                "recentlyExhausted", "activeAlerts").containsEntry("lastPassAt", null);
        assertThat(String.valueOf(disabled.get("worker"))).isEqualTo("DISABLED");
        assertThat(disabled.get("oldestOverdue")).asInstanceOf(MAP)
                .containsExactlyInAnyOrderEntriesOf(nullStages());
    }

    @Test
    void anyActiveAlertMakesTheComponentDown() {
        for (var alert : OperationalAlert.values()) {
            when(monitor.snapshot()).thenReturn(Optional.of(new OperationalMonitor.Snapshot(CHECKED,
                    AlertRules.WorkerState.STALLED, LAST_PASS, new NotificationSignals.Backlog(null, null, null, 0),
                    Set.of(alert))));

            var health = indicator.health();

            assertThat(health.getStatus()).isEqualTo(Status.DOWN);
            assertThat(health.getDetails().get("activeAlerts")).asInstanceOf(ITERABLE)
                    .map(String::valueOf).containsExactly(alert.name());
            assertThat(String.valueOf(health.getDetails().get("worker"))).isEqualTo("STALLED");
        }
    }

    private static Map<String, Object> nullStages() {
        var stages = new java.util.HashMap<String, Object>();
        stages.put("due", null);
        stages.put("expiredLease", null);
        stages.put("queued", null);
        return stages;
    }
}
