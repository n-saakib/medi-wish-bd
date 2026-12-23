package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.THROW;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.MonitoringTestApi.STALL;
import static bd.mediwish.catalog.MonitoringTestApi.alertEmails;
import static bd.mediwish.catalog.MonitoringTestApi.awaitUntil;
import static bd.mediwish.catalog.MonitoringTestApi.details;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.LIST;
import static org.assertj.core.api.InstanceOfAssertFactories.MAP;

/**
 * Ticket 53 I1 signals over real HTTP and PostgreSQL: IT-53-01 to IT-53-05, IT-53-12, R-53-01, R-53-06, CT-53-02,
 * S-53-02 and, for customer-message failures against service alerts, Ticket 52 IT-52-04 {@code @cross-53-52}. Every
 * case owns a fresh application (fresh schema, fresh alert book); the monitor runs only through {@code runOnce(now)} at
 * explicit instants, except R-53-06, which enables the scheduled check. IT-53-12 records timings only (Ticket 59 owns
 * acceptance).
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
class OperationalSignalsIT {
    private static final String STALLED = "NOTIFICATION_WORKER_STALLED";
    private static final String OVERDUE = "NOTIFICATIONS_OVERDUE";
    private static final String EXHAUSTED = "NOTIFICATIONS_EXHAUSTED";
    private static final String DATABASE = "DATABASE_UNAVAILABLE";
    private static final String SERVER_ERRORS = "HTTP_SERVER_ERRORS";
    private static final Map<String, Object> ROUTED = Map.of("app.monitoring.alert-recipients", OPS_A);
    private static final Duration TWO_HOURS = Duration.ofHours(2);
    private static final String HEARTBEAT_AGE = "mediwish.notifications.worker.heartbeat.age";
    private static final List<String> ALERT_WORDS = List.of(EXHAUSTED, OPS_A, "FIRING", "RESOLVED", "Alert",
            "actuator", "operations");
    private static final int SEEDED_EVENTS = 5_000;

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @Test
    @DisplayName("IT-53-01 @cross-26-53 @cross-01-53 a stopped worker raises stall and overdue while HTTP stays alive, then resolves")
    void aStoppedWorkerRaisesStallAndOverdueAndResolves() throws Exception {
        try (var m = MonitoringTestApi.start(with(STALL, ROUTED))) {
            Instant lastPass = m.awaitLastPass();
            assertThat(gaugeValue(m, HEARTBEAT_AGE)).as("after a worker pass").isInstanceOf(Number.class);
            var order = m.notifications.guestOrder();                       // checkout 201 while the worker is idle

            m.check(lastPass.plus(TWO_HOURS).plusSeconds(1));

            assertProbesUp(m);
            var down = m.operations(503);
            assertThat(down.get("status")).isEqualTo("DOWN");
            assertThat(details(down).get("worker")).isEqualTo("STALLED");
            assertThat(stages(down).get("queued")).isNotNull();
            assertThat(details(down).get("activeAlerts")).asInstanceOf(LIST).containsExactlyInAnyOrder(STALLED, OVERDUE);
            assertThat(MonitoringTestApi.alertEmails(STALLED, "FIRING")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(1);
            m.check(lastPass.plus(TWO_HOURS).plusSeconds(1));
            assertThat(alertEmails()).as("a second check sends nothing").hasSize(2);

            Instant t = lastPass.plus(TWO_HOURS).plusSeconds(2);
            m.notifications.runOnce(t);
            m.check(t);

            assertThat(m.notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENT");
            var up = m.operations(200);
            assertThat(up.get("status")).isEqualTo("UP");
            assertThat(details(up).get("worker")).isEqualTo("RUNNING");
            assertThat(MonitoringTestApi.alertEmails(STALLED, "RESOLVED")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).hasSize(1);
            m.check(t);
            assertThat(alertEmails()).as("a further check sends nothing").hasSize(4);
        }
    }

    @Test
    @Tag("recovery")
    @DisplayName("IT-53-02 @cross-26-53 a worker stalled inside a provider call is reported and recovers after release")
    void aWorkerStalledInsideAProviderCallIsReportedAndRecovers() throws Exception {
        try (var m = MonitoringTestApi.start(with(STALL, ROUTED))) {
            Instant lastPass = m.awaitLastPass();
            ControlledNotificationProviders.script("SMS", HOLD);
            var order = m.notifications.guestOrder();
            Instant t1 = lastPass.plus(Duration.ofMinutes(1));

            var held = CompletableFuture.runAsync(() -> m.notifications.runOnce(t1));
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).as("claimed and held").isTrue();
                for (int i = 0; i < 3; i++) assertProbesUp(m);
                assertThat(m.search("held").statusCode()).as("catalog read during the hold").isEqualTo(200);

                m.check(lastPass.plus(TWO_HOURS).plusSeconds(1));

                var down = m.operations(503);
                assertThat(details(down).get("worker")).isEqualTo("STALLED");
                assertThat(stages(down).get("expiredLease")).isEqualTo("PT1H57M1S");
                assertThat(MonitoringTestApi.alertEmails(STALLED, "FIRING")).hasSize(1);
                assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(1);
            } finally {
                ControlledNotificationProviders.release();
            }
            held.get(10, TimeUnit.SECONDS);
            assertThat(m.notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENT");
            assertThat(m.worker().lastPassAt()).isEqualTo(t1);

            m.check(lastPass.plus(TWO_HOURS).plusSeconds(2));

            var up = m.operations(200);
            assertThat(details(up).get("worker")).isEqualTo("RUNNING");
            assertThat(stages(up).values()).containsOnlyNulls();
            assertThat(MonitoringTestApi.alertEmails(STALLED, "RESOLVED")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).hasSize(1);
            m.notifications.assertOrderKept(order);
        }
    }

    @Test
    @Tag("contract")
    @DisplayName("IT-53-03 IT-52-04 @cross-26-53 @cross-53-52 exhausted deliveries alert once, by class, stay apart from "
            + "the staff view and resolve after the window")
    void exhaustedDeliveriesAlertOnceAndStayApartFromTheStaffView() throws Exception {
        try (var m = MonitoringTestApi.start(with(ROUTED, Map.of("app.notifications.max-attempts", "2")))) {
            var moderator = m.api.actor("MODERATOR");
            Instant start = t0();

            // Refused goes first: it has to be seen before any alert has fired.
            ControlledNotificationProviders.script("SMS", REJECT);
            var refused = m.notifications.guestOrder();
            var refusedId = m.notifications.orderId(refused.tracking());
            m.notifications.driveToTerminal(refused.tracking(), "SMS", start);
            Instant base = start.plus(Duration.ofMinutes(5));
            for (Instant at : List.of(start, start.plusSeconds(30), base)) m.check(at);
            assertThat(message(m.notifications.staffMessages(moderator, refusedId), "ORDER_PLACED", "SMS"))
                    .as("refused").containsEntry("reason", "REFUSED");
            assertThat(m.notifications.listed(moderator, refused.tracking())).as("refused: listed").isTrue();
            assertThat(alertEmails()).as("refused: no alert").isEmpty();
            assertThat(details(m.operations(200)).get("recentlyExhausted")).as("refused: not counted").isEqualTo(0);

            ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE);
            var usedUp = m.notifications.guestOrder();
            var id = m.notifications.orderId(usedUp.tracking());
            var last = m.notifications.driveToTerminal(usedUp.tracking(), "SMS", base).getLast();
            assertThat(last).as("retries used up").extracting(NotificationTestApi.Delivery::state,
                    NotificationTestApi.Delivery::outcome).containsExactly("FAILED", "PROVIDER_UNAVAILABLE");
            Instant usedUpAt = updatedAt(m, last);
            var messageTexts = ControlledNotificationProviders.calls(last.dedupeKey()).stream()
                    .map(ControlledNotificationProviders.Call::text).distinct().toList();

            m.check(usedUpAt);
            assertThat(details(m.operations(503)).get("recentlyExhausted")).as("retries used up").isEqualTo(1);
            assertThat(exhaustedGauge(m)).as("retries used up: gauge").isEqualTo(1.0);
            var alerts = MonitoringTestApi.alertEmails(EXHAUSTED, "FIRING");
            assertThat(alerts).as("retries used up: one email, not one per attempt").hasSize(1);
            var secrets = new ArrayList<String>(List.of(usedUp.tracking(), id.toString(), usedUp.mobile(),
                    "880" + usedUp.mobile().substring(1), last.dedupeKey()));
            secrets.addAll(messageTexts);
            assertOmits("alert email", alerts.getFirst().text() + alerts.getFirst().subject(), secrets);

            var view = m.notifications.messagesResponse(moderator, id);
            assertThat(message(NotificationTestApi.messagesBody(view), "ORDER_PLACED", "SMS"))
                    .as("retries used up").containsEntry("reason", "RETRIES_USED");
            assertOmits(view, ALERT_WORDS);
            assertOmits(m.notifications.affectedResponse(moderator, "?messages=FAILED&page=0"), ALERT_WORDS);
            assertOmits(m.checkout.staffDetail(moderator, id), ALERT_WORDS);
            assertThat(m.notifications.listed(moderator, usedUp.tracking())).as("retries used up: listed").isTrue();

            var before = m.operations(503);
            m.notifications.followUp(moderator, id, triples("ORDER_PLACED/SMS"));
            m.check(usedUpAt);
            assertThat(m.notifications.listed(moderator, usedUp.tracking())).as("follow-up: delisted").isFalse();
            var after = m.operations(503);
            assertThat(details(after).get("recentlyExhausted")).as("follow-up: still counted").isEqualTo(1);
            assertThat(after.get("status")).as("follow-up: health unchanged").isEqualTo(before.get("status"));
            assertThat(details(after).get("activeAlerts")).as("follow-up: alert state unchanged")
                    .isEqualTo(details(before).get("activeAlerts"));
            assertThat(alertEmails()).as("follow-up: no email").hasSize(1);

            ControlledNotificationProviders.script("SMS", THROW, THROW);
            var unknown = m.notifications.guestOrder();
            var thrown = m.notifications.driveToTerminal(unknown.tracking(), "SMS", usedUpAt).getLast();
            assertThat(thrown).as("unknown result").extracting(NotificationTestApi.Delivery::state,
                    NotificationTestApi.Delivery::outcome).containsExactly("UNKNOWN", "PROVIDER_UNKNOWN");
            Instant unknownAt = updatedAt(m, thrown);
            m.check(unknownAt);
            assertThat(details(m.operations(503)).get("recentlyExhausted")).as("unknown result: counted").isEqualTo(2);
            assertThat(alertEmails()).as("unknown result: no new email").hasSize(1);
            assertLive(m);

            // Guest Orders are SMS-only, so the NO_RECIPIENT row is seeded: FAILED by the same exclusion as REJECT.
            var at = OffsetDateTime.ofInstant(unknownAt, ZoneOffset.UTC);
            assertThat(m.api.database().update("INSERT INTO notification_deliveries (id, outbox_event_id, channel, "
                    + "dedupe_key, state, attempts, outcome, created_at, updated_at) SELECT gen_random_uuid(), "
                    + "outbox_event_id, 'EMAIL', '0123456789ABCDEFGHJK', 'FAILED', 0, 'NO_RECIPIENT', ?, ? "
                    + "FROM notification_deliveries WHERE dedupe_key = ?", at, at, last.dedupeKey())).isOne();
            m.check(unknownAt);
            assertThat(details(m.operations(503)).get("recentlyExhausted")).as("no recipient").isEqualTo(2);

            Duration window = m.monitoring().exhaustedWindow();
            m.check(unknownAt.plus(window).minusNanos(1_000));
            assertThat(((Number) details(m.operations(503)).get("recentlyExhausted")).longValue()).as("window")
                    .isPositive();
            assertThat(MonitoringTestApi.alertEmails(EXHAUSTED, "RESOLVED")).as("window: still active").isEmpty();

            m.check(unknownAt.plus(window));
            assertThat(details(m.operations(200)).get("recentlyExhausted")).as("window: over").isEqualTo(0);
            assertThat(MonitoringTestApi.alertEmails(EXHAUSTED, "RESOLVED")).singleElement()
                    .satisfies(email -> assertThat(email.text()).contains("none in the last " + window));
            assertThat(m.probe("readiness").statusCode()).isEqualTo(200);
        }
    }

    @Test
    @DisplayName("IT-53-04 @cross-26-53 a failing step is a counter, not an alert; the queued work becomes overdue")
    void aFailingStepIsACounterAndTheQueuedWorkBecomesOverdue() throws Exception {
        try (var m = MonitoringTestApi.start(ROUTED)) {
            Instant start = t0();
            double before = failures(m, "fan-out");
            NotificationTestApi.Placed order;
            try (var failing = m.notifications.withFailingTrigger("notification_deliveries")) {
                order = m.notifications.guestOrder();
                for (int pass = 0; pass < 3; pass++) m.notifications.runOnce(start.plusSeconds(pass));

                assertThat(failures(m, "fan-out") - before).isEqualTo(3.0);
                assertThat(m.notifications.rowCounts(order.tracking()).deliveries()).as("event stays QUEUED").isZero();
                assertThat(alertEmails()).as("no step-failure email").isEmpty();

                Instant overdue = m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert());
                m.check(overdue);
                var down = m.operations(503);
                assertThat(stages(down).get("queued")).isNotNull();
                assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(1);
                assertThat(alertEmails()).hasSize(1);
            }
            Instant after = m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert());
            m.notifications.runOnce(after);
            m.check(after);
            assertThat(m.notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENT");
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).hasSize(1);
        }
    }

    @Test
    @Tag("recovery")
    @Tag("regression")
    @DisplayName("IT-53-05a @cross-01-53 a database outage alerts without the database and recovers without restart")
    void aDatabaseOutageAlertsWithoutTheDatabaseAndRecovers() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of());
             var proxy = new DisconnectableTcpProxy(m.api.database().host(), m.api.database().port())) {
            m.restart(with(ROUTED, Map.of("spring.datasource.url", m.proxiedUrl(proxy))));
            // m.admin signed in before the cut: sign-in needs the database.
            var order = m.notifications.guestOrder();
            Instant c0 = m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert());
            m.check(c0);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(1);

            proxy.disconnect();
            try {
                long started = System.nanoTime();
                var readiness = m.probe("readiness");
                assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(8));
                assertThat(readiness.statusCode()).isEqualTo(503);
                assertThat(json(readiness)).as("readiness without the database").isEqualTo(Map.of("status", "DOWN"));
                for (int i = 0; i < 3; i++) {
                    var liveness = m.probe("liveness");
                    assertThat(liveness.statusCode()).isEqualTo(200);
                    assertThat(json(liveness)).as("liveness without the database").isEqualTo(Map.of("status", "UP"));
                }
                assertError(m.search("outage"), 500, "INTERNAL_ERROR");

                m.check(c0.plusSeconds(60));
                assertThat(MonitoringTestApi.alertEmails(DATABASE, "FIRING")).as("sent without the database").hasSize(1);
                assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).as("overdue stays firing").isEmpty();
                assertError(m.health(), 500, "INTERNAL_ERROR");
                m.check(c0.plusSeconds(120));
                assertThat(alertEmails()).as("second check sends nothing").hasSize(2);
            } finally {
                proxy.reconnect();
            }
            awaitStatus(m, "readiness", 200);
            assertThat(json(m.probe("readiness"))).as("readiness after recovery").isEqualTo(Map.of("status", "UP"));
            assertThat(json(m.probe("liveness"))).as("liveness after recovery").isEqualTo(Map.of("status", "UP"));

            m.check(c0.plusSeconds(180));
            assertThat(MonitoringTestApi.alertEmails(DATABASE, "RESOLVED")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).isEmpty();
            var health = json(m.health());
            assertThat(component(health, "operations").get("details")).extracting(d -> ((Map<?, ?>) d).get("activeAlerts"))
                    .asInstanceOf(LIST).containsExactly(OVERDUE);
            assertThat(component(health, "db").get("status")).isEqualTo("UP");
        }
    }

    @Test
    @DisplayName("IT-53-05b IT-53-05c @cross-01-53 pool pressure fails fast and shows in the meters; server errors alert "
            + "per check interval; actuator reads are not counted")
    void serverErrorsAlertPerCheckAndActuatorReadsAreNotCounted() throws Exception {
        try (var m = MonitoringTestApi.start(with(ROUTED, Map.of("app.monitoring.http-server-errors-alert", "1")))) {
            Instant start = t0();
            m.check(start);                                                    // baseline
            long before = m.serverErrors();
            assertThat(m.probe("liveness").statusCode()).isEqualTo(200);

            m.underPoolPressure();
            m.awaitServerErrors(before + 1);
            assertThat(measurement(m, "/actuator/metrics/hikaricp.connections.timeout", "COUNT")).as("pressure: pool")
                    .isGreaterThanOrEqualTo(1.0);
            assertThat(measurement(m, "/actuator/metrics/http.server.requests?tag=outcome:SERVER_ERROR", "COUNT"))
                    .as("pressure: requests").isGreaterThan((double) before);
            assertLive(m);

            m.check(start.plusSeconds(60));
            assertThat(MonitoringTestApi.alertEmails(SERVER_ERRORS, "FIRING")).hasSize(1);

            assertThat(m.health().statusCode()).as("Admin health while the alert is active").isEqualTo(503);
            for (int i = 0; i < 2; i++) assertThat(m.probe("readiness").statusCode()).isEqualTo(200);
            m.check(start.plusSeconds(120));
            assertThat(MonitoringTestApi.alertEmails(SERVER_ERRORS, "RESOLVED")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(SERVER_ERRORS, "FIRING")).hasSize(1);
        }
    }

    @Test
    @Tag("regression")
    @DisplayName("R-53-06 @cross-26-53 a held worker pass does not block the scheduled monitor check")
    void aHeldWorkerPassDoesNotBlockTheScheduledCheck() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of())) {
            ControlledNotificationProviders.script("SMS", HOLD);
            m.notifications.guestOrder();
            m.restart(with(STALL, Map.of("app.monitoring.enabled", "true", "app.monitoring.check-interval", "PT1S")));
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(15))).as("startup pass held").isTrue();
                Object first = awaitCheckedAt(m, null);
                awaitCheckedAt(m, first);
            } finally {
                ControlledNotificationProviders.release();
            }
        }
    }

    @Test
    @Tag("contract")
    @Tag("sanity")
    @DisplayName("CT-53-02 S-53-02 R-54-01 CT-54-02 @cross-01-53 @cross-53-54 the Admin health body and the named meters "
            + "keep their contract; without recipients an alert is logged unrouted and shown")
    void theHealthBodyAndMetersKeepTheirContract(CapturedOutput output) throws Exception {
        try (var m = MonitoringTestApi.start(Map.of())) {
            var before = json(m.health());
            assertThat(component(before, "operations").get("status")).as("before the first check").isEqualTo("UNKNOWN");
            for (String gauge : List.of(HEARTBEAT_AGE, "mediwish.notifications.oldest.age",
                    "mediwish.notifications.exhausted.recent")) {
                assertThat(gaugeValue(m, gauge)).as(gauge + " before the first check").isEqualTo("NaN");
            }

            m.check(t0());

            var response = m.health();
            assertThat(response.statusCode()).isEqualTo(200);
            var body = json(response);
            assertThat(body).containsOnlyKeys("status", "groups", "components");
            assertThat(body.get("groups")).asInstanceOf(LIST).containsExactlyInAnyOrder("liveness", "readiness");
            assertThat(body.get("components")).asInstanceOf(MAP).containsOnlyKeys("operations", "db", "diskSpace",
                    "livenessState", "ping", "readinessState");
            var operations = component(body, "operations");
            assertThat(operations).containsOnlyKeys("status", "details");
            assertThat(operations.get("status")).isEqualTo("UP");
            assertThat(response.body()).as("health names no environment").doesNotContain("production", "testing");
            var details = details(operations);
            assertThat(details).containsOnlyKeys("checkedAt", "worker", "lastPassAt", "oldestOverdue",
                    "recentlyExhausted", "activeAlerts");
            assertThat(details.get("checkedAt")).isInstanceOf(String.class);
            assertThat(Instant.parse((String) details.get("checkedAt"))).isNotNull();
            assertThat(details.get("worker")).isEqualTo("DISABLED");
            assertThat(details.get("lastPassAt")).isNull();
            assertThat(details.get("oldestOverdue")).asInstanceOf(MAP).containsOnlyKeys("due", "expiredLease", "queued");
            assertThat(details.get("recentlyExhausted")).isInstanceOf(Integer.class);
            assertThat(details.get("activeAlerts")).isInstanceOf(List.class);

            assertThat(gaugeValue(m, "mediwish.notifications.oldest.age")).as("after a check").isInstanceOf(Number.class);
            assertThat(gaugeValue(m, "mediwish.notifications.exhausted.recent")).as("after a check").isInstanceOf(Number.class);
            assertThat(gaugeValue(m, HEARTBEAT_AGE)).as("worker disabled").isEqualTo("NaN");

            assertThat(metric(m, "/actuator/metrics").get("names")).asInstanceOf(LIST).contains(
                    "mediwish.notifications.worker.heartbeat.age", "mediwish.notifications.worker.failures",
                    "mediwish.notifications.oldest.age", "mediwish.notifications.exhausted.recent");
            for (String gauge : List.of("mediwish.notifications.worker.heartbeat.age",
                    "mediwish.notifications.oldest.age", "mediwish.notifications.exhausted.recent")) {
                assertThat(metric(m, "/actuator/metrics/" + gauge).get("availableTags")).as(gauge).asInstanceOf(LIST).isEmpty();
            }
            var failures = metric(m, "/actuator/metrics/mediwish.notifications.worker.failures");
            assertThat(failures.get("availableTags")).asInstanceOf(LIST).singleElement().satisfies(tag -> {
                assertThat(((Map<?, ?>) tag).get("tag")).isEqualTo("step");
                assertThat(((Map<?, ?>) tag).get("values")).asInstanceOf(LIST).containsExactlyInAnyOrder("recover", "fan-out",
                        "claim", "deliver", "facts", "record");
            });

            assertThat(m.search("contract").statusCode()).isEqualTo(200);
            awaitUntil(() -> m.api.application().bean(MeterRegistry.class).find("http.server.requests")
                    .tag("uri", MonitoringTestApi.SEARCH).timer() != null, "search timer recorded");
            assertThat(metric(m, "/actuator/metrics/http.server.requests").get("measurements")).asInstanceOf(LIST)
                    .map(measurement -> String.valueOf(((Map<?, ?>) measurement).get("statistic")))
                    .contains("COUNT", "TOTAL_TIME", "MAX");
            for (String builtIn : List.of("hikaricp.connections.pending", "hikaricp.connections.timeout",
                    "jvm.memory.used", "process.cpu.usage", "disk.free")) {
                assertThat(metric(m, "/actuator/metrics/" + builtIn).get("measurements")).as(builtIn).asInstanceOf(LIST).isNotEmpty();
            }

            var order = m.notifications.guestOrder();
            m.check(m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert()));
            assertThat(alertEmails()).as("alert without recipients").isEmpty();
            assertThat(output.getAll()).as("alert without recipients")
                    .contains("monitoring.alert state=FIRING alert=" + OVERDUE + " routed=false");
            assertThat(details(m.operations(503)).get("activeAlerts")).as("alert without recipients")
                    .asInstanceOf(LIST).containsExactly(OVERDUE);
        }
    }

    /** Counts are Hibernate statements; the {@code db} health indicator's {@code isValid()} is not one. */
    @Test
    @Tag("performance")
    @DisplayName("IT-53-12 @cross-26-53 the monitor check and diagnostics reads cost the same for 1 and 10,000 rows")
    void theCheckAndReadsCostTheSameForOneAndTenThousandRows() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of())) {
            var statistics = m.api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                    .getStatistics();
            statistics.setStatisticsEnabled(true);
            m.notifications.guestOrder();                                       // one queued (due) row
            Instant now = t0().plus(Duration.ofHours(1));
            m.check(now);                                                       // warm-up

            long smallCheck = check(m, statistics, now, "1 row");
            long smallHealth = read(m, statistics, MonitoringTestApi.HEALTH, "health, 1 row");
            long smallMetrics = read(m, statistics, "/actuator/metrics/mediwish.notifications.oldest.age", "metrics, 1 row");

            seedDelivered(m, now.minus(Duration.ofMinutes(30)));
            assertThat(m.api.database().single("SELECT count(*) FROM notification_deliveries WHERE state = 'SENT'",
                    Long.class)).isEqualTo(2L * SEEDED_EVENTS);

            assertThat(check(m, statistics, now, "10,000 rows")).as("one backlog statement").isEqualTo(smallCheck).isOne();
            assertThat(read(m, statistics, MonitoringTestApi.HEALTH, "health, 10,000 rows")).isEqualTo(smallHealth);
            assertThat(read(m, statistics, "/actuator/metrics/mediwish.notifications.oldest.age", "metrics, 10,000 rows"))
                    .isEqualTo(smallMetrics);
        }
    }

    private static Map<String, Object> with(Map<String, Object> base, Map<String, Object> more) {
        var merged = new HashMap<>(base);
        merged.putAll(more);
        return merged;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> stages(Map<String, Object> operations) {
        return (Map<String, Object>) details(operations).get("oldestOverdue");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> component(Map<String, Object> health, String name) {
        return (Map<String, Object>) ((Map<String, Object>) health.get("components")).get(name);
    }

    private static void assertProbesUp(MonitoringTestApi m) throws Exception {
        for (String group : List.of("liveness", "readiness")) {
            var probe = m.probe(group);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).isEqualTo(Map.of("status", "UP"));
        }
    }

    private static void assertLive(MonitoringTestApi m) throws Exception {
        for (int i = 0; i < 3; i++) {
            var probe = m.probe("liveness");
            assertThat(probe.statusCode()).isEqualTo(200);
            assertThat(json(probe)).isEqualTo(Map.of("status", "UP"));
        }
    }

    private static void awaitStatus(MonitoringTestApi m, String group, int status) throws Exception {
        awaitUntil(() -> m.probe(group).statusCode() == status, group + " " + status);
    }

    /** Polls the Admin health body until {@code checkedAt} is set and differs from {@code previous} (15 s). */
    private static Object awaitCheckedAt(MonitoringTestApi m, Object previous) throws Exception {
        var seen = new Object[1];
        awaitUntil(() -> {
            var operations = component(json(m.health()), "operations");
            seen[0] = operations.get("details") == null ? null : details(operations).get("checkedAt");
            return seen[0] != null && !seen[0].equals(previous);
        }, "checkedAt advanced");
        return seen[0];
    }

    private static Map<String, Object> metric(MonitoringTestApi m, String path) throws Exception {
        var response = m.api.send("GET", path, m.admin, null);
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        return json(response);
    }

    private static Instant updatedAt(MonitoringTestApi m, NotificationTestApi.Delivery delivery) throws Exception {
        return m.instant("SELECT updated_at FROM notification_deliveries WHERE dedupe_key = ?", delivery.dedupeKey());
    }

    private static double measurement(MonitoringTestApi m, String path, String statistic) throws Exception {
        return ((List<?>) metric(m, path).get("measurements")).stream().map(Map.class::cast)
                .filter(entry -> statistic.equals(entry.get("statistic")))
                .mapToDouble(entry -> ((Number) entry.get("value")).doubleValue()).findFirst().orElseThrow();
    }

    /** The HTTP {@code VALUE} of a custom gauge: a number, or the string {@code "NaN"} that Actuator writes for no value. */
    private static Object gaugeValue(MonitoringTestApi m, String gauge) throws Exception {
        return ((List<?>) metric(m, "/actuator/metrics/" + gauge).get("measurements")).stream().map(Map.class::cast)
                .filter(entry -> "VALUE".equals(entry.get("statistic"))).map(entry -> entry.get("value"))
                .findFirst().orElseThrow();
    }

    private static double failures(MonitoringTestApi m, String step) {
        return m.api.application().bean(MeterRegistry.class).get("mediwish.notifications.worker.failures")
                .tag("step", step).counter().count();
    }

    private static double exhaustedGauge(MonitoringTestApi m) {
        return m.api.application().bean(MeterRegistry.class).get("mediwish.notifications.exhausted.recent").gauge().value();
    }

    private static long check(MonitoringTestApi m, Statistics statistics, Instant now, String label) {
        statistics.clear();
        long started = System.nanoTime();
        m.check(now);
        long millis = (System.nanoTime() - started) / 1_000_000;
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 53 IT-53-12 monitor runOnce, %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    private static long read(MonitoringTestApi m, Statistics statistics, String path, String label) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        assertThat(m.api.send("GET", path, m.admin, null).statusCode()).as(path).isIn(200, 503);
        long millis = (System.nanoTime() - started) / 1_000_000;
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 53 IT-53-12 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    /** 5,000 seeded Orders with outbox events, each with a SENT SMS and EMAIL delivery: 10,000 delivered rows. */
    private static void seedDelivered(MonitoringTestApi m, Instant createdAt) throws Exception {
        try (var connection = m.api.database().connect()) {
            connection.setAutoCommit(false);
            for (int i = 0; i < SEEDED_EVENTS; i++) NotificationTestApi.seedOrder(connection, null, createdAt);
            try (var statement = connection.createStatement()) {
                // md5 hex upper-cased uses only 0-9 and A-F, all inside the dedupe-key alphabet.
                statement.executeUpdate("INSERT INTO notification_deliveries (id, outbox_event_id, channel, dedupe_key, "
                        + "state, attempts, created_at, updated_at) SELECT gen_random_uuid(), e.id, c.channel, "
                        + "upper(substr(md5(e.id::text || c.channel), 1, 20)), 'SENT', 1, e.created_at, e.created_at "
                        + "FROM outbox_events e CROSS JOIN (VALUES ('SMS'), ('EMAIL')) AS c(channel) "
                        + "JOIN orders o ON o.id = e.order_id WHERE o.recipient_name = 'Seeded Recipient'");
            }
            connection.commit();
        }
    }
}
