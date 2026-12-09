package bd.mediwish.monitoring;

import bd.mediwish.notification.NotificationSignals;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;

/**
 * Pure evaluation of one check into the alerts that fire, each with its measured value as the alert email shows it (an
 * ISO-8601 age, a decimal count or {@code n/a}). A failed signal read ({@code backlog == null}) fires
 * {@link OperationalAlert#DATABASE_UNAVAILABLE} and keeps the backlog-based alerts exactly as they were; the first check
 * ({@code serverErrors == null}) only sets the server-error baseline.
 */
final class AlertRules {
    static final String NO_VALUE = "n/a";
    private static final List<OperationalAlert> BACKLOG_ALERTS =
            List.of(OperationalAlert.NOTIFICATIONS_OVERDUE, OperationalAlert.NOTIFICATIONS_EXHAUSTED);

    enum WorkerState { RUNNING, STALLED, DISABLED, NOT_STARTED }

    /**
     * The inputs of one check at {@code now}: the worker, the backlog ({@code null} when the read failed) and the
     * server-error increase since the previous check ({@code null} at the first check).
     */
    record Check(Instant now, NotificationSignals.Worker worker, NotificationSignals.Backlog backlog,
                 Long serverErrors) {}

    private AlertRules() {}

    static Map<OperationalAlert, String> evaluate(Check check, Map<OperationalAlert, String> previous,
                                                  MonitoringProperties properties) {
        var firing = new EnumMap<OperationalAlert, String>(OperationalAlert.class);
        if (workerState(check.worker(), check.now(), properties.workerStallAfter()) == WorkerState.STALLED) {
            firing.put(OperationalAlert.NOTIFICATION_WORKER_STALLED, heartbeatAge(check.worker(), check.now()).toString());
        }
        var backlog = check.backlog();
        if (backlog == null) {
            firing.put(OperationalAlert.DATABASE_UNAVAILABLE, NO_VALUE);
            for (var alert : BACKLOG_ALERTS) {
                if (previous.containsKey(alert)) firing.put(alert, previous.get(alert));
            }
        } else {
            Duration oldest = backlog.oldest();
            if (oldest != null && oldest.compareTo(properties.pendingAgeAlert()) >= 0) {
                firing.put(OperationalAlert.NOTIFICATIONS_OVERDUE, oldest.toString());
            }
            if (backlog.recentlyExhausted() > 0) {
                firing.put(OperationalAlert.NOTIFICATIONS_EXHAUSTED, Long.toString(backlog.recentlyExhausted()));
            }
        }
        Long serverErrors = check.serverErrors();
        if (serverErrors != null && serverErrors >= properties.httpServerErrorsAlert()) {
            firing.put(OperationalAlert.HTTP_SERVER_ERRORS, serverErrors.toString());
        }
        return firing;
    }

    /** A worker that never ran is measured from the signals' creation instant. */
    static WorkerState workerState(NotificationSignals.Worker worker, Instant now, Duration stallAfter) {
        if (!worker.enabled()) return WorkerState.DISABLED;
        if (heartbeatAge(worker, now).compareTo(stallAfter) >= 0) return WorkerState.STALLED;
        return worker.lastPassAt() == null ? WorkerState.NOT_STARTED : WorkerState.RUNNING;
    }

    private static Duration heartbeatAge(NotificationSignals.Worker worker, Instant now) {
        return Duration.between(worker.lastPassAt() == null ? worker.createdAt() : worker.lastPassAt(), now);
    }
}
