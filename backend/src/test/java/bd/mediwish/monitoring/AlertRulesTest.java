package bd.mediwish.monitoring;

import bd.mediwish.notification.NotificationSignals;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static bd.mediwish.monitoring.OperationalAlert.DATABASE_UNAVAILABLE;
import static bd.mediwish.monitoring.OperationalAlert.HTTP_SERVER_ERRORS;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATIONS_EXHAUSTED;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATIONS_OVERDUE;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATION_WORKER_STALLED;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 53 U-53-01: each E10 rule below, at and above its threshold, with explicit instants. Values are the 4.4
 * {@code Value} text: ISO-8601 ages and decimal counts. Security alert rows are deferred to Ticket 63 (OQ2).
 */
class AlertRulesTest {
    private static final Instant NOW = Instant.parse("2026-12-09T08:15:00.123456Z");
    private static final Duration MICRO = Duration.ofNanos(1_000);
    private static final MonitoringProperties PROPERTIES = new MonitoringProperties(false, Duration.ofMinutes(1),
            "unnamed", List.of(), Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofHours(1), 10);
    private static final NotificationSignals.Backlog EMPTY = new NotificationSignals.Backlog(null, null, null, 0);
    private static final NotificationSignals.Worker HEALTHY =
            new NotificationSignals.Worker(true, NOW.minusSeconds(10), NOW.minus(Duration.ofHours(3)));

    @Test
    void aHealthyCheckFiresNothing() {
        assertThat(evaluate(HEALTHY, EMPTY, 0L)).isEmpty();
        assertThat(AlertRules.workerState(HEALTHY, NOW, PROPERTIES.workerStallAfter()))
                .isEqualTo(AlertRules.WorkerState.RUNNING);
    }

    @Test
    void theWorkerStallsAtWorkerStallAfterSinceItsLastPass() {
        assertThat(evaluate(worker(NOW.minus(Duration.ofMinutes(5)).plus(MICRO)), EMPTY, 0L)).isEmpty();
        assertThat(evaluate(worker(NOW.minus(Duration.ofMinutes(5))), EMPTY, 0L))
                .containsExactlyEntriesOf(Map.of(NOTIFICATION_WORKER_STALLED, "PT5M"));
        assertThat(evaluate(worker(NOW.minus(Duration.ofMinutes(6))), EMPTY, 0L))
                .containsExactlyEntriesOf(Map.of(NOTIFICATION_WORKER_STALLED, "PT6M"));
        assertThat(AlertRules.workerState(worker(NOW.minus(Duration.ofMinutes(5))), NOW, PROPERTIES.workerStallAfter()))
                .isEqualTo(AlertRules.WorkerState.STALLED);
    }

    @Test
    void aDisabledWorkerNeverStalls() {
        for (var disabled : List.of(new NotificationSignals.Worker(false, null, NOW.minus(Duration.ofDays(1))),
                new NotificationSignals.Worker(false, NOW.minus(Duration.ofDays(1)), NOW.minus(Duration.ofDays(2))))) {
            assertThat(evaluate(disabled, EMPTY, 0L)).isEmpty();
            assertThat(AlertRules.workerState(disabled, NOW, PROPERTIES.workerStallAfter()))
                    .isEqualTo(AlertRules.WorkerState.DISABLED);
        }
    }

    @Test
    void aWorkerThatNeverRanStallsOnlyAfterWorkerStallAfterFromTheSignalsCreation() {
        var young = new NotificationSignals.Worker(true, null, NOW.minus(Duration.ofMinutes(5)).plus(MICRO));
        assertThat(evaluate(young, EMPTY, 0L)).isEmpty();
        assertThat(AlertRules.workerState(young, NOW, PROPERTIES.workerStallAfter()))
                .isEqualTo(AlertRules.WorkerState.NOT_STARTED);
        var old = new NotificationSignals.Worker(true, null, NOW.minus(Duration.ofMinutes(5)));
        assertThat(evaluate(old, EMPTY, 0L)).containsExactlyEntriesOf(Map.of(NOTIFICATION_WORKER_STALLED, "PT5M"));
    }

    @Test
    void overdueUsesTheOldestOfTheThreeStages() {
        Duration alert = PROPERTIES.pendingAgeAlert();
        Duration below = alert.minus(MICRO);
        assertThat(evaluate(HEALTHY, backlog(below, below, below), 0L)).isEmpty();
        assertThat(evaluate(HEALTHY, backlog(alert, null, null), 0L))
                .containsExactlyEntriesOf(Map.of(NOTIFICATIONS_OVERDUE, "PT15M"));
        assertThat(evaluate(HEALTHY, backlog(null, alert, null), 0L)).containsOnlyKeys(NOTIFICATIONS_OVERDUE);
        assertThat(evaluate(HEALTHY, backlog(null, null, alert), 0L)).containsOnlyKeys(NOTIFICATIONS_OVERDUE);
        assertThat(evaluate(HEALTHY, backlog(Duration.ofMinutes(1), Duration.ofMinutes(16), Duration.ofMinutes(2)), 0L))
                .containsExactlyEntriesOf(Map.of(NOTIFICATIONS_OVERDUE, "PT16M"));
    }

    @Test
    void anyRecentlyExhaustedDeliveryFiresExhausted() {
        assertThat(evaluate(HEALTHY, new NotificationSignals.Backlog(null, null, null, 0), 0L)).isEmpty();
        assertThat(evaluate(HEALTHY, new NotificationSignals.Backlog(null, null, null, 1), 0L))
                .containsExactlyEntriesOf(Map.of(NOTIFICATIONS_EXHAUSTED, "1"));
        assertThat(evaluate(HEALTHY, new NotificationSignals.Backlog(null, null, null, 7), 0L))
                .containsExactlyEntriesOf(Map.of(NOTIFICATIONS_EXHAUSTED, "7"));
    }

    @Test
    void serverErrorsFireAtTheThresholdIncreaseAndTheFirstCheckIsABaseline() {
        assertThat(evaluate(HEALTHY, EMPTY, null)).as("baseline").isEmpty();
        assertThat(evaluate(HEALTHY, EMPTY, 9L)).isEmpty();
        assertThat(evaluate(HEALTHY, EMPTY, 10L)).containsExactlyEntriesOf(Map.of(HTTP_SERVER_ERRORS, "10"));
        assertThat(evaluate(HEALTHY, EMPTY, 11L)).containsExactlyEntriesOf(Map.of(HTTP_SERVER_ERRORS, "11"));
    }

    @Test
    void aFailedSignalReadFiresOnlyDatabaseUnavailableAndKeepsBacklogAlertsAsTheyWere() {
        assertThat(evaluate(HEALTHY, null, 0L)).containsExactlyEntriesOf(Map.of(DATABASE_UNAVAILABLE, "n/a"));
        var previous = Map.of(NOTIFICATIONS_OVERDUE, "PT16M", NOTIFICATIONS_EXHAUSTED, "2");
        assertThat(AlertRules.evaluate(new AlertRules.Check(NOW, HEALTHY, null, 0L), previous, PROPERTIES))
                .containsOnly(Map.entry(DATABASE_UNAVAILABLE, "n/a"), Map.entry(NOTIFICATIONS_OVERDUE, "PT16M"),
                        Map.entry(NOTIFICATIONS_EXHAUSTED, "2"));
    }

    @Test
    void aSuccessfulReadClearsBacklogAlertsThatNoLongerHold() {
        var previous = Map.of(NOTIFICATIONS_OVERDUE, "PT16M", DATABASE_UNAVAILABLE, "n/a");
        assertThat(AlertRules.evaluate(new AlertRules.Check(NOW, HEALTHY, EMPTY, 0L), previous, PROPERTIES)).isEmpty();
    }

    private static Map<OperationalAlert, String> evaluate(NotificationSignals.Worker worker,
                                                         NotificationSignals.Backlog backlog, Long serverErrors) {
        return AlertRules.evaluate(new AlertRules.Check(NOW, worker, backlog, serverErrors), Map.of(), PROPERTIES);
    }

    private static NotificationSignals.Worker worker(Instant lastPassAt) {
        return new NotificationSignals.Worker(true, lastPassAt, NOW.minus(Duration.ofDays(1)));
    }

    private static NotificationSignals.Backlog backlog(Duration due, Duration expiredLease, Duration queued) {
        return new NotificationSignals.Backlog(due, expiredLease, queued, 0);
    }
}
