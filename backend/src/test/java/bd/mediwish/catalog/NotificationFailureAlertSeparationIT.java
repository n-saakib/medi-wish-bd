package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 IT-52-04 (AC4; C14) {@code @cross-53-52}: customer-message failures stay distinct from Ticket 53 service
 * alerts. App 1 (this class's application, synthetic operator address) runs a, b, e and d in that order, because d and
 * e build on b's fired alert; row c runs alone on app 2, because it needs an alert that has not fired yet. Neither app
 * is shared with another class (Ticket 53 rule).
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class NotificationFailureAlertSeparationIT {
    private static final String EXHAUSTED = "NOTIFICATIONS_EXHAUSTED";
    private static final Map<String, Object> ROUTED = Map.of("app.monitoring.alert-recipients", OPS_A);
    private static final List<String> ALERT_WORDS = List.of(EXHAUSTED, OPS_A, "FIRING", "RESOLVED", "Alert",
            "actuator", "operations");

    private MonitoringTestApi m;
    private CatalogTestApi.Actor moderator;
    /** Row b's Order and its last pass time, used by d and e. */
    private Placed exhausted;
    private Instant exhaustedAt;

    record Placed(String tracking, UUID id, String mobile) {}

    @BeforeAll
    void start() throws Exception {
        m = MonitoringTestApi.start(ROUTED);
        moderator = m.api.actor("MODERATOR");
    }

    @AfterAll
    void stop() throws Exception {
        if (m != null) m.close();
    }

    @Test
    @Order(1)
    @DisplayName("IT-52-04a @cross-53-52 a refused message is listed and shown but raises no service alert")
    void aRefusedMessageRaisesNoAlert() throws Exception {
        Instant start = t0();
        var order = place(m);
        ControlledNotificationProviders.script("SMS", REJECT);
        m.notifications.runOnce(start);
        for (Instant at : List.of(start, start.plusSeconds(30), start.plus(Duration.ofMinutes(5)))) m.check(at);

        assertThat(message(m.notifications.staffMessages(moderator, order.id()), "ORDER_PLACED", "SMS"))
                .containsEntry("reason", "REFUSED");
        assertThat(m.notifications.listed(moderator, order.tracking())).isTrue();
        assertThat(MonitoringTestApi.alertEmails(EXHAUSTED, "FIRING")).isEmpty();
        assertThat(recentlyExhausted()).isZero();
    }

    @Test
    @Order(2)
    @DisplayName("IT-52-04b @cross-53-52 retries used up show in both views, each without the other's data")
    void retriesUsedUpShowInBothViews() throws Exception {
        exhausted = place(m);
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE);
        var last = m.notifications.driveToTerminal(exhausted.tracking(), "SMS", t0()).getLast();
        exhaustedAt = m.instant("SELECT updated_at FROM notification_deliveries WHERE dedupe_key = ?",
                last.dedupeKey());
        var orderTexts = ControlledNotificationProviders.calls(last.dedupeKey()).stream()
                .map(ControlledNotificationProviders.Call::text).distinct().toList();

        m.check(exhaustedAt);

        var alerts = MonitoringTestApi.alertEmails(EXHAUSTED, "FIRING");
        assertThat(alerts).as("fires once").hasSize(1);
        var secrets = new ArrayList<String>(List.of(exhausted.tracking(), exhausted.id().toString(),
                exhausted.mobile(), "880" + exhausted.mobile().substring(1), last.dedupeKey()));
        secrets.addAll(orderTexts);
        assertOmits("alert email", alerts.getFirst().text() + alerts.getFirst().subject(), secrets);

        var view = m.notifications.messagesResponse(moderator, exhausted.id());
        assertThat(message(NotificationTestApi.messagesBody(view), "ORDER_PLACED", "SMS"))
                .containsEntry("reason", "RETRIES_USED");
        assertOmits(view, ALERT_WORDS);
        assertOmits(m.notifications.affectedResponse(moderator, "?messages=FAILED&page=0"), ALERT_WORDS);
        assertOmits(m.checkout.staffDetail(moderator, exhausted.id()), List.of(EXHAUSTED, OPS_A, "/actuator"));
        assertThat(m.notifications.listed(moderator, exhausted.tracking())).isTrue();
        assertThat(recentlyExhausted()).isOne();
    }

    @Test
    @Order(3)
    @DisplayName("IT-52-04e @cross-53-52 diagnostics are unchanged: staff read health, Customer 403, anonymous 401")
    void diagnosticsAreUnchanged() throws Exception {
        for (var reader : List.of(moderator, m.admin)) {
            var health = m.api.send("GET", MonitoringTestApi.HEALTH, reader, null);
            assertThat(health.statusCode()).isIn(200, 503);
            assertThat(json(health).get("components")).asInstanceOf(
                    org.assertj.core.api.InstanceOfAssertFactories.MAP).containsKey("operations");
        }
        assertError(m.api.send("GET", MonitoringTestApi.HEALTH, m.api.actor("CUSTOMER"), null), 403, "ACCESS_DENIED");
        assertError(m.api.send("GET", MonitoringTestApi.HEALTH, null, null), 401, "AUTHENTICATION_REQUIRED");
        for (var view : List.of(m.notifications.messagesResponse(moderator, exhausted.id()),
                m.checkout.staffDetail(moderator, exhausted.id()))) {
            assertThat(view.body()).doesNotContain("actuator");
        }
    }

    @Test
    @Order(4)
    @DisplayName("IT-52-04d @cross-53-52 a follow-up delists the Order and clears no alert")
    void aFollowUpClearsNoAlert() throws Exception {
        var before = operations();
        int firing = MonitoringTestApi.alertEmails(EXHAUSTED, "FIRING").size();

        m.notifications.followUp(moderator, exhausted.id(), triples("ORDER_PLACED/SMS"));
        m.check(exhaustedAt);

        assertThat(m.notifications.listed(moderator, exhausted.tracking())).isFalse();
        assertThat(recentlyExhausted()).as("still counted").isOne();
        var after = operations();
        assertThat(after.get("status")).as("health unchanged").isEqualTo(before.get("status"));
        assertThat(MonitoringTestApi.details(after).get("activeAlerts")).as("alert state unchanged")
                .isEqualTo(MonitoringTestApi.details(before).get("activeAlerts"));
        assertThat(MonitoringTestApi.alertEmails(EXHAUSTED, "FIRING")).hasSize(firing);
        assertThat(MonitoringTestApi.alertEmails(EXHAUSTED, "RESOLVED")).isEmpty();
    }

    @Test
    @Order(5)
    @DisplayName("IT-52-04c @cross-53-52 a failing alert email becomes no customer message and changes no Order view")
    void aFailingAlertEmailIsNoCustomerMessage() throws Exception {
        try (var own = MonitoringTestApi.start(ROUTED)) {
            var ownModerator = own.api.actor("MODERATOR");
            var order = place(own);
            ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE,
                    UNAVAILABLE);
            var last = own.notifications.driveToTerminal(order.tracking(), "SMS", t0()).getLast();
            Instant at = own.instant("SELECT updated_at FROM notification_deliveries WHERE dedupe_key = ?",
                    last.dedupeKey());
            var deliveries = own.notifications.deliveryFingerprint(order.tracking());
            var view = own.notifications.messagesResponse(ownModerator, order.id());
            NotificationTestApi.messagesBody(view);
            long deliveryRows = own.api.database().single("SELECT count(*) FROM notification_deliveries", Long.class);
            long outboxRows = own.api.database().single("SELECT count(*) FROM outbox_events", Long.class);
            int listTotal = total(own, ownModerator);

            ControlledNotificationProviders.script("EMAIL", UNAVAILABLE);           // the alert email fails
            long emailsBefore = emailCalls();
            own.check(at);
            assertThat(emailCalls() - emailsBefore).as("the exhausted alert email was attempted").isEqualTo(1);

            assertThat(own.api.database().single("SELECT count(*) FROM notification_deliveries", Long.class))
                    .isEqualTo(deliveryRows);
            assertThat(own.api.database().single("SELECT count(*) FROM outbox_events", Long.class))
                    .isEqualTo(outboxRows);
            assertThat(own.notifications.deliveryFingerprint(order.tracking())).isEqualTo(deliveries);
            assertThat(own.notifications.messagesResponse(ownModerator, order.id()).body()).isEqualTo(view.body());
            assertThat(total(own, ownModerator)).isEqualTo(listTotal);
        } finally {
            ControlledNotificationProviders.reset();
        }
    }

    // ---- helpers ----

    private static long emailCalls() {
        return ControlledNotificationProviders.calls().stream().filter(call -> call.channel().equals("EMAIL")).count();
    }

    private static Placed place(MonitoringTestApi on) throws Exception {
        var placed = on.notifications.guestOrder();
        return new Placed(placed.tracking(), on.notifications.orderId(placed.tracking()), placed.mobile());
    }

    private Map<String, Object> operations() throws Exception {
        var health = m.health();
        assertThat(health.statusCode()).isIn(200, 503);
        @SuppressWarnings("unchecked")
        var components = (Map<String, Object>) json(health).get("components");
        @SuppressWarnings("unchecked")
        var operations = (Map<String, Object>) components.get("operations");
        return operations;
    }

    private long recentlyExhausted() throws Exception {
        return ((Number) MonitoringTestApi.details(operations()).get("recentlyExhausted")).longValue();
    }

    private static int total(MonitoringTestApi on, CatalogTestApi.Actor actor) throws Exception {
        return ((Number) on.notifications.affectedPage(actor, 0).get("totalItems")).intValue();
    }
}
