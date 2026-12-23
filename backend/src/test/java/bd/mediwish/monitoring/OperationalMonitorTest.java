package bd.mediwish.monitoring;

import bd.mediwish.environment.DeploymentEnvironment;
import bd.mediwish.notification.EmailTransport;
import bd.mediwish.notification.NotificationSignals;
import bd.mediwish.notification.OutgoingEmail;
import bd.mediwish.notification.SendResult;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.dao.DataAccessResourceFailureException;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.monitoring.OperationalAlert.DATABASE_UNAVAILABLE;
import static bd.mediwish.monitoring.OperationalAlert.HTTP_SERVER_ERRORS;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATIONS_OVERDUE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Ticket 53 U-53-05 to U-53-07: one monitor pass with mocked signals, a real simple meter registry and a scripted
 * email transport. Assertions are on outcomes (snapshot, sent emails, log lines), not call order.
 */
@ExtendWith(OutputCaptureExtension.class)
class OperationalMonitorTest {
    private static final Instant NOW = Instant.parse("2026-12-09T08:15:00.123456Z");
    private static final String A = "ops-a@example.test";
    private static final String B = "ops-b@example.test";
    private static final String C = "ops-c@example.test";
    private static final String D = "ops-d@example.test";
    private static final NotificationSignals.Backlog EMPTY = new NotificationSignals.Backlog(null, null, null, 0);
    private static final NotificationSignals.Backlog OVERDUE =
            new NotificationSignals.Backlog(null, null, Duration.ofMinutes(16), 0);

    private final NotificationSignals signals = mock(NotificationSignals.class);
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final List<OutgoingEmail> sent = new ArrayList<>();
    /** Per recipient: the next answers ({@link SendResult} or a {@link RuntimeException}); Accepted when empty. */
    private final Map<String, Deque<Object>> answers = new HashMap<>();
    private final EmailTransport email = message -> {
        sent.add(message);
        Object next = answers.getOrDefault(message.to(), new ArrayDeque<>()).poll();
        if (next instanceof RuntimeException failure) throw failure;
        return next == null ? new SendResult.Accepted() : (SendResult) next;
    };

    // U-53-05
    @Test
    void aPassPublishesASnapshotAtTheTruncatedInstant() {
        healthy();
        var monitor = monitor(List.of());
        assertThat(monitor.snapshot()).as("before the first check").isEmpty();

        monitor.runOnce(NOW.plusNanos(789));

        verify(signals).backlog(NOW, NOW.minus(Duration.ofHours(1)));
        assertThat(monitor.snapshot()).hasValueSatisfying(snapshot -> {
            assertThat(snapshot.checkedAt()).isEqualTo(NOW);
            assertThat(snapshot.worker()).isEqualTo(AlertRules.WorkerState.RUNNING);
            assertThat(snapshot.lastPassAt()).isEqualTo(NOW.minusSeconds(10));
            assertThat(snapshot.backlog()).isEqualTo(EMPTY);
            assertThat(snapshot.activeAlerts()).isEmpty();
        });
        assertThat(sent).isEmpty();
    }

    @Test
    void aFiringAlertIsEmailedOncePerRecipientThenResolvedOnce(CapturedOutput output) {
        healthy();
        when(signals.backlog(any(), any())).thenReturn(OVERDUE);
        var monitor = monitor(List.of(A, B));

        monitor.runOnce(NOW);
        monitor.runOnce(NOW.plusSeconds(60));

        assertThat(sent).extracting(OutgoingEmail::to).containsExactlyInAnyOrder(A, B);
        assertThat(sent).allSatisfy(message -> assertThat(message.body()).contains("State: FIRING", "Value: PT16M"));
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).containsExactly(NOTIFICATIONS_OVERDUE);
        assertThat(output.getAll()).containsOnlyOnce(
                "monitoring.alert state=FIRING alert=NOTIFICATIONS_OVERDUE routed=true");

        when(signals.backlog(any(), any())).thenReturn(EMPTY);
        monitor.runOnce(NOW.plusSeconds(120));
        monitor.runOnce(NOW.plusSeconds(180));

        assertThat(sent).hasSize(4);
        assertThat(sent.subList(2, 4)).extracting(OutgoingEmail::to).containsExactlyInAnyOrder(A, B);
        assertThat(sent.subList(2, 4)).allSatisfy(message -> assertThat(message.body()).contains("State: RESOLVED"));
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).isEmpty();
        assertThat(output.getAll()).containsOnlyOnce(
                "monitoring.alert state=RESOLVED alert=NOTIFICATIONS_OVERDUE routed=true");
    }

    @Test
    void withoutRecipientsTheAlertIsTrackedAndLoggedUnrouted(CapturedOutput output) {
        healthy();
        when(signals.backlog(any(), any())).thenReturn(OVERDUE);
        var monitor = monitor(List.of());

        monitor.runOnce(NOW);
        monitor.runOnce(NOW.plusSeconds(60));

        assertThat(sent).isEmpty();
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).containsExactly(NOTIFICATIONS_OVERDUE);
        assertThat(output.getAll()).containsOnlyOnce(
                "monitoring.alert state=FIRING alert=NOTIFICATIONS_OVERDUE routed=false");
    }

    @Test
    void theServerErrorDeltaIgnoresActuatorTimersAndOtherOutcomesAndStartsFromABaseline() {
        healthy();
        var monitor = monitor(List.of(A));
        errors("/api/products/search", "SERVER_ERROR", 20);                  // before the first check
        monitor.runOnce(NOW);
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).as("baseline").isEmpty();

        errors("/actuator/health", "SERVER_ERROR", 10);
        errors("/actuator/health/readiness", "SERVER_ERROR", 10);
        errors("/api/categories", "CLIENT_ERROR", 10);
        monitor.runOnce(NOW.plusSeconds(60));
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).isEmpty();

        errors("/api/categories", "SERVER_ERROR", 4);
        errors("/api/products/search", "SERVER_ERROR", 6);
        monitor.runOnce(NOW.plusSeconds(120));
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).containsExactly(HTTP_SERVER_ERRORS);
        assertThat(sent).singleElement().satisfies(message -> assertThat(message.body()).contains("Value: 10"));

        monitor.runOnce(NOW.plusSeconds(180));
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).isEmpty();
    }

    @Test
    void aFailingSignalReadFiresOnlyDatabaseUnavailableAndKeepsBacklogAlerts(CapturedOutput output) {
        healthy();
        when(signals.backlog(any(), any())).thenReturn(OVERDUE);
        var monitor = monitor(List.of(A));
        monitor.runOnce(NOW);

        for (RuntimeException failure : List.of(new DataAccessResourceFailureException("down MW-7K2D-9QXA"),
                new IllegalStateException("unexpected MW-7K2D-9QXA"))) {
            doThrow(failure).when(signals).backlog(any(), any());
            assertThatCode(() -> monitor.runOnce(NOW.plusSeconds(60))).doesNotThrowAnyException();
            assertThat(monitor.snapshot().orElseThrow().activeAlerts())
                    .containsExactlyInAnyOrder(NOTIFICATIONS_OVERDUE, DATABASE_UNAVAILABLE);
            assertThat(output.getAll()).contains("monitoring.signals.failed exception=" + failure.getClass().getName());
        }
        assertThat(sent).extracting(message -> message.body().lines().limit(2).toList()).containsExactly(
                List.of("Alert: NOTIFICATIONS_OVERDUE", "State: FIRING"),
                List.of("Alert: DATABASE_UNAVAILABLE", "State: FIRING"));
        assertThat(output.getAll()).doesNotContain("MW-7K2D-9QXA");

        // A monitor that has never read a backlog publishes an empty one.
        var fresh = monitor(List.of());
        assertThatCode(() -> fresh.runOnce(NOW)).doesNotThrowAnyException();
        assertThat(fresh.snapshot()).hasValueSatisfying(snapshot -> {
            assertThat(snapshot.activeAlerts()).containsExactly(DATABASE_UNAVAILABLE);
            assertThat(snapshot.backlog()).isEqualTo(EMPTY);
        });
    }

    // U-53-05, U-53-07
    @Test
    void aFailingSendDoesNotStopThePassAndIsRetriedNextCheck(CapturedOutput output) {
        healthy();
        when(signals.backlog(any(), any())).thenReturn(OVERDUE);
        answers.put(A, new ArrayDeque<>(List.of(new IllegalStateException("smtp exploded"))));
        answers.put(B, new ArrayDeque<>(List.of(new SendResult.Unavailable())));
        answers.put(C, new ArrayDeque<>(List.of(new SendResult.Unknown())));
        var monitor = monitor(List.of(A, B, C, D));

        assertThatCode(() -> monitor.runOnce(NOW)).doesNotThrowAnyException();

        assertThat(sent).extracting(OutgoingEmail::to).containsExactlyInAnyOrder(A, B, C, D);
        assertThat(monitor.snapshot().orElseThrow().checkedAt()).isEqualTo(NOW);
        assertThat(output.getAll()).contains(
                "monitoring.alert.email.failed alert=NOTIFICATIONS_OVERDUE result=java.lang.IllegalStateException",
                "monitoring.alert.email.failed alert=NOTIFICATIONS_OVERDUE result=Unavailable",
                "monitoring.alert.email.failed alert=NOTIFICATIONS_OVERDUE result=Unknown");

        monitor.runOnce(NOW.plusSeconds(60));
        monitor.runOnce(NOW.plusSeconds(120));

        // Only the failed sends are tried again, once, each with its own key.
        assertThat(sent).hasSize(7);
        assertThat(sent.subList(4, 7)).extracting(OutgoingEmail::to).containsExactlyInAnyOrder(A, B, C);
        for (String recipient : List.of(A, B, C)) {
            assertThat(keys(recipient)).as(recipient).hasSize(2).containsOnly(keys(recipient).getFirst());
        }
        assertThat(sent).extracting(OutgoingEmail::dedupeKey).containsOnly(keys(A).getFirst(), keys(B).getFirst(),
                keys(C).getFirst(), keys(D).getFirst());
        assertThat(List.of(keys(A).getFirst(), keys(B).getFirst(), keys(C).getFirst(), keys(D).getFirst()))
                .doesNotHaveDuplicates();
    }

    private List<String> keys(String recipient) {
        return sent.stream().filter(message -> message.to().equals(recipient)).map(OutgoingEmail::dedupeKey).toList();
    }

    // U-53-06
    @Test
    void aSnapshotReadDuringAPassReturnsThePreviousCompleteSnapshot() throws Exception {
        healthy();
        var monitor = monitor(List.of());
        monitor.runOnce(NOW);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(signals.backlog(any(), any())).thenAnswer(invocation -> {
            entered.countDown();
            assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
            return OVERDUE;
        });

        var pass = CompletableFuture.runAsync(() -> monitor.runOnce(NOW.plusSeconds(60)));
        try {
            assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();
            var during = assertTimeoutPreemptively(Duration.ofSeconds(1), monitor::snapshot);
            assertThat(during).hasValueSatisfying(snapshot -> {
                assertThat(snapshot.checkedAt()).isEqualTo(NOW);
                assertThat(snapshot.backlog()).isEqualTo(EMPTY);
                assertThat(snapshot.activeAlerts()).isEmpty();
            });
        } finally {
            release.countDown();
        }
        pass.get(10, TimeUnit.SECONDS);

        assertThat(monitor.snapshot().orElseThrow().checkedAt()).isEqualTo(NOW.plusSeconds(60));
        assertThat(monitor.snapshot().orElseThrow().activeAlerts()).containsExactly(NOTIFICATIONS_OVERDUE);
    }

    @Test
    void logLinesAreFixedAndNameNoRecipient(CapturedOutput output) {
        healthy();
        when(signals.backlog(any(), any())).thenReturn(OVERDUE);
        answers.put(A, new ArrayDeque<>(List.of(new SendResult.Rejected())));
        var monitor = monitor(List.of(A, B));

        monitor.runOnce(NOW);
        doThrow(new DataAccessResourceFailureException("down")).when(signals).backlog(any(), any());
        monitor.runOnce(NOW.plusSeconds(60));

        var lines = output.getAll().lines().filter(line -> line.contains("monitoring.")).toList();
        assertThat(lines).isNotEmpty().allMatch(line -> line.matches(".*monitoring\\.(alert state=(FIRING|RESOLVED) "
                + "alert=[A-Z_]+ routed=(true|false)|alert\\.email\\.failed alert=[A-Z_]+ result=[\\w.$]+"
                + "|signals\\.failed exception=[\\w.$]+)\\s*"));
        assertThat(output.getAll()).doesNotContain(A, B, "Medi Wish", "Value:");
    }

    @Test
    void theSchedulerChecksOnlyWhenMonitoringIsEnabled() {
        healthy();
        monitor(List.of()).poll();
        verify(signals, never()).backlog(any(), any());

        var enabled = new OperationalMonitor(signals, registry, email, messages(properties(List.of())),
                new MonitoringProperties(true, Duration.ofMinutes(1), List.of(), Duration.ofMinutes(5),
                        Duration.ofMinutes(15), Duration.ofHours(1), 10), Clock.fixed(NOW, ZoneOffset.UTC));
        enabled.poll();
        verify(signals).backlog(NOW, NOW.minus(Duration.ofHours(1)));
    }

    @Test
    void theSnapshotGaugesHaveTheirNamesAndNoTags() {
        healthy();
        when(signals.backlog(any(), any())).thenReturn(new NotificationSignals.Backlog(Duration.ofMinutes(1), null,
                Duration.ofMinutes(2), 3));
        var monitor = monitor(List.of());  // registers its gauges on the registry it is built with

        monitor.runOnce(NOW);

        var oldest = registry.get("mediwish.notifications.oldest.age").gauge();
        var exhausted = registry.get("mediwish.notifications.exhausted.recent").gauge();
        assertThat(oldest.value()).isEqualTo(120.0);
        assertThat(exhausted.value()).isEqualTo(3.0);
        assertThat(oldest.getId().getTags()).isEmpty();
        assertThat(exhausted.getId().getTags()).isEmpty();
    }

    private void healthy() {
        when(signals.worker()).thenReturn(new NotificationSignals.Worker(true, NOW.minusSeconds(10),
                NOW.minus(Duration.ofHours(1))));
        when(signals.backlog(any(), any())).thenReturn(EMPTY);
    }

    private void errors(String uri, String outcome, int count) {
        var timer = Timer.builder("http.server.requests").tags("method", "GET", "uri", uri, "outcome", outcome,
                "status", outcome.equals("SERVER_ERROR") ? "500" : "400", "exception", "none").register(registry);
        for (int i = 0; i < count; i++) timer.record(Duration.ofMillis(5));
    }

    private OperationalMonitor monitor(List<String> recipients) {
        var properties = properties(recipients);
        return new OperationalMonitor(signals, registry, email, messages(properties), properties,
                Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private static MonitoringProperties properties(List<String> recipients) {
        return new MonitoringProperties(false, Duration.ofMinutes(1), recipients, Duration.ofMinutes(5),
                Duration.ofMinutes(15), Duration.ofHours(1), 10);
    }

    private static AlertMessages messages(MonitoringProperties properties) {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        source.setDefaultEncoding("UTF-8");
        return new AlertMessages(source, properties, DeploymentEnvironment.TESTING);
    }
}
