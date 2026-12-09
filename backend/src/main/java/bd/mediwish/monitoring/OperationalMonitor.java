package bd.mediwish.monitoring;

import bd.mediwish.notification.EmailTransport;
import bd.mediwish.notification.NotificationSignals;
import bd.mediwish.notification.SendResult;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Ticket 53 operational monitor. One pass ({@link #runOnce(Instant)}) reads the notification signals, evaluates
 * {@link AlertRules}, applies the {@link AlertBook} dedupe, emails the due notices straight through
 * {@link EmailTransport} (not the outbox: alerts must work while the database is down) and publishes an immutable
 * snapshot for the {@code operations} health component and the two snapshot gauges. Health and metric reads never
 * query the backlog. Passes are serialized; a snapshot read during a pass sees the previous complete one. Log lines are
 * fixed: {@code monitoring.signals.failed exception=<class>}, {@code monitoring.alert state=<FIRING|RESOLVED>
 * alert=<ALERT> routed=<true|false>} once per transition, and {@code monitoring.alert.email.failed alert=<ALERT>
 * result=<result or exception class>}; no recipient, value or message text.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class OperationalMonitor {
    private static final Logger LOGGER = LoggerFactory.getLogger(OperationalMonitor.class);
    private static final NotificationSignals.Backlog NO_BACKLOG = new NotificationSignals.Backlog(null, null, null, 0);

    /** The outcome of the last pass; {@code backlog} is the last successfully read one. */
    record Snapshot(Instant checkedAt, AlertRules.WorkerState worker, Instant lastPassAt,
                    NotificationSignals.Backlog backlog, Set<OperationalAlert> activeAlerts) {}

    private final NotificationSignals signals;
    private final MeterRegistry registry;
    private final EmailTransport email;
    private final AlertMessages messages;
    private final MonitoringProperties properties;
    private final Clock clock;
    private final AlertBook book;
    private Map<OperationalAlert, String> firing = Map.of();
    private Long previousServerErrors;
    private volatile Snapshot snapshot;

    public OperationalMonitor(NotificationSignals signals, MeterRegistry registry, EmailTransport email,
                              AlertMessages messages, MonitoringProperties properties, Clock clock) {
        this.signals = signals;
        this.registry = registry;
        this.email = email;
        this.messages = messages;
        this.properties = properties;
        this.clock = clock;
        this.book = new AlertBook(properties.alertRecipients());
        Gauge.builder("mediwish.notifications.oldest.age", this, OperationalMonitor::oldestAge).baseUnit("seconds")
                .register(registry);
        Gauge.builder("mediwish.notifications.exhausted.recent", this, OperationalMonitor::recentlyExhausted)
                .register(registry);
    }

    /** The scheduler's entry; {@code app.monitoring.enabled=false} only stops this process from checking. */
    @Scheduled(fixedDelayString = "${app.monitoring.check-interval}")
    void poll() {
        if (properties.enabled()) runOnce(clock.instant());
    }

    /** One check at {@code now}, truncated to microseconds first (PostgreSQL precision). */
    public synchronized void runOnce(Instant now) {
        Instant at = now.truncatedTo(ChronoUnit.MICROS);
        var worker = signals.worker();
        NotificationSignals.Backlog backlog;
        try {
            backlog = signals.backlog(at, at.minus(properties.exhaustedWindow()));
        } catch (RuntimeException failure) {
            LOGGER.warn("monitoring.signals.failed exception={}", failure.getClass().getName());
            backlog = null;
        }
        long serverErrors = serverErrors();
        Long increase = previousServerErrors == null ? null : serverErrors - previousServerErrors;
        previousServerErrors = serverErrors;

        var current = AlertRules.evaluate(new AlertRules.Check(at, worker, backlog, increase), firing, properties);
        logTransitions(firing, current);
        firing = current;
        for (var notice : book.apply(current, at)) send(notice);

        var last = snapshot;
        snapshot = new Snapshot(at, AlertRules.workerState(worker, at, properties.workerStallAfter()),
                worker.lastPassAt(), backlog != null ? backlog : last != null ? last.backlog() : NO_BACKLOG,
                book.active());
    }

    Optional<Snapshot> snapshot() {
        return Optional.ofNullable(snapshot);
    }

    private void logTransitions(Map<OperationalAlert, String> before, Map<OperationalAlert, String> after) {
        boolean routed = !properties.alertRecipients().isEmpty();
        for (var alert : OperationalAlert.values()) {
            if (before.containsKey(alert) == after.containsKey(alert)) continue;
            LOGGER.warn("monitoring.alert state={} alert={} routed={}", after.containsKey(alert) ? "FIRING" : "RESOLVED",
                    alert, routed);
        }
    }

    private void send(AlertBook.Notice notice) {
        String failure;
        try {
            failure = switch (email.send(messages.email(notice))) {
                case SendResult.Accepted accepted -> null;
                case SendResult.Rejected rejected -> "Rejected";
                case SendResult.Unavailable unavailable -> "Unavailable";
                case SendResult.Unknown unknown -> "Unknown";
            };
        } catch (RuntimeException thrown) {
            failure = thrown.getClass().getName();
        }
        if (failure == null) {
            book.accepted(notice);
        } else {
            LOGGER.warn("monitoring.alert.email.failed alert={} result={}", notice.alert(), failure);
        }
    }

    /** {@code 5xx} answers recorded so far, outside {@code /actuator} (health answers 503 while an alert is active). */
    private long serverErrors() {
        return registry.find("http.server.requests").tag("outcome", "SERVER_ERROR").timers().stream()
                .filter(timer -> !String.valueOf(timer.getId().getTag("uri")).startsWith("/actuator"))
                .mapToLong(Timer::count).sum();
    }

    private double oldestAge() {
        var last = snapshot;
        if (last == null) return Double.NaN;
        Duration oldest = last.backlog().oldest();
        return oldest == null ? 0 : oldest.toNanos() / 1e9;
    }

    private double recentlyExhausted() {
        var last = snapshot;
        return last == null ? Double.NaN : last.backlog().recentlyExhausted();
    }
}
