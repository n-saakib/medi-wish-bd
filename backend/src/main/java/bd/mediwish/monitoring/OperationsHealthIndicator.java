package bd.mediwish.monitoring;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Objects;

/**
 * The {@code operations} health component, built from the monitor's last snapshot only (no query): {@code UNKNOWN}
 * before the first check, {@code DOWN} while any alert is active, otherwise {@code UP}. Details are the check instant,
 * the worker state and last pass, the oldest overdue age per stage (ISO-8601, {@code null} when none), the recent
 * exhausted count and the active alert names; never ids, Tracking Numbers, recipients, message text or exception text.
 * Only the root health endpoint shows it (to Admin and Moderator); the probe groups leave it out.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class OperationsHealthIndicator implements HealthIndicator {
    private final OperationalMonitor monitor;

    OperationsHealthIndicator(OperationalMonitor monitor) {
        this.monitor = monitor;
    }

    @Override
    public Health health() {
        var found = monitor.snapshot();
        if (found.isEmpty()) return Health.unknown().build();
        var snapshot = found.get();
        var stages = new LinkedHashMap<String, Object>();
        stages.put("due", text(snapshot.backlog().due()));
        stages.put("expiredLease", text(snapshot.backlog().expiredLease()));
        stages.put("queued", text(snapshot.backlog().queued()));
        var details = new LinkedHashMap<String, Object>();
        details.put("checkedAt", snapshot.checkedAt().toString());
        details.put("worker", snapshot.worker().name());
        details.put("lastPassAt", snapshot.lastPassAt() == null ? null : snapshot.lastPassAt().toString());
        details.put("oldestOverdue", stages);
        details.put("recentlyExhausted", snapshot.backlog().recentlyExhausted());
        details.put("activeAlerts", snapshot.activeAlerts().stream().sorted().map(Enum::name).toList());
        return (snapshot.activeAlerts().isEmpty() ? Health.up() : Health.down()).withDetails(details).build();
    }

    private static String text(Duration duration) {
        return Objects.toString(duration, null);
    }
}
