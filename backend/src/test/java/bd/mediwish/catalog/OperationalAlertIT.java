package bd.mediwish.catalog;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.ResourceBundle;

import static bd.mediwish.catalog.ControlledNotificationProviders.THROW;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_B;
import static bd.mediwish.catalog.MonitoringTestApi.alertEmails;
import static bd.mediwish.catalog.MonitoringTestApi.details;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.LIST;
import static org.assertj.core.api.Assertions.assertThatCode;

/**
 * Ticket 53 alert routing, content, dedupe and restart: IT-53-06 with CT-53-03, IT-53-07 and IT-53-08. Each case owns a
 * fresh application; the overdue condition is a queued guest Order checked at {@code created_at + pending-age-alert}.
 * Security alerts are deferred to Ticket 63 (OQ2).
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
class OperationalAlertIT {
    private static final String OVERDUE = "NOTIFICATIONS_OVERDUE";
    private static final String SERVER_ERRORS = "HTTP_SERVER_ERRORS";
    private static final ResourceBundle MESSAGES = ResourceBundle.getBundle("messages", Locale.ROOT);

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @Test
    @Tag("contract")
    @DisplayName("IT-53-06 CT-53-03 @cross-26-53 each recipient gets each notice with only the 4.4 fields and no rows")
    void eachRecipientGetsEachNoticeWithOnlyTheAllowedFields() throws Exception {
        // Ticket 54 E5: the subject label is the deployment identity; the harness runs as testing.
        try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A + "," + OPS_B))) {
            var order = m.notifications.guestOrder();
            long outbox = count(m, "outbox_events");
            long deliveries = count(m, "notification_deliveries");
            Instant at = overdueAt(m, order);

            m.check(at);

            var emails = alertEmails();
            assertThat(emails).extracting(ControlledNotificationProviders.Call::recipient)
                    .containsExactlyInAnyOrder(OPS_A, OPS_B);
            String pendingAge = m.monitoring().pendingAgeAlert().toString();
            assertThat(emails).allSatisfy(email -> {
                assertThat(email.subject()).isEqualTo("Medi Wish testing: "
                        + MESSAGES.getString("monitoring.alert." + OVERDUE + ".title") + " FIRING");
                assertThat(email.text().lines()).containsExactly("Alert: " + OVERDUE, "State: FIRING",
                        "Since: " + at, "Value: " + pendingAge, "Details: GET /actuator/health (Admin or Moderator).");
                var address = (Map<?, ?>) order.body().get("address");
                assertThat(email.subject() + email.text()).doesNotContain(order.tracking(), order.mobile(),
                        (String) address.get("recipientName"), (String) address.get("addressLine"));
                for (String form : NotificationTestApi.secretForms(order.password())) {
                    assertThat(email.subject() + email.text()).doesNotContain(form);
                }
            });
            assertThat(count(m, "outbox_events")).as("alerts write no outbox rows").isEqualTo(outbox);
            assertThat(count(m, "notification_deliveries")).as("alerts write no delivery rows").isEqualTo(deliveries);
        }
    }

    @Test
    @Tag("regression")
    @DisplayName("IT-53-06 R-54-01 @cross-26-53 without recipients an alert is logged unrouted and still shown in health")
    void withoutRecipientsAnAlertIsLoggedUnroutedAndShown(CapturedOutput output) throws Exception {
        try (var m = MonitoringTestApi.start(Map.of())) {
            var order = m.notifications.guestOrder();

            m.check(overdueAt(m, order));

            assertThat(alertEmails()).isEmpty();
            assertThat(output.getAll()).contains("monitoring.alert state=FIRING alert=" + OVERDUE + " routed=false");
            assertThat(details(m.operations(503)).get("activeAlerts")).asInstanceOf(LIST).containsExactly(OVERDUE);
        }
    }

    @Test
    @DisplayName("IT-53-07a @cross-26-53 a condition held over five checks sends one email; alerts are independent")
    void aHeldConditionSendsOneEmailAndAlertsAreIndependent() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A,
                "app.monitoring.http-server-errors-alert", "1"))) {
            var first = m.notifications.guestOrder();
            Instant at = overdueAt(m, first);
            for (int check = 0; check < 5; check++) m.check(at.plusSeconds(60L * check));
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(1);

            at = at.plusSeconds(300);
            m.notifications.runOnce(at);                                       // clears: the Order is sent
            m.check(at);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).hasSize(1);

            var second = m.notifications.guestOrder();                        // reopens
            at = max(at.plusSeconds(60), overdueAt(m, second));
            m.check(at);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(2);

            m.underPoolPressure();                                              // a second, independent alert
            m.awaitServerErrors(1);
            m.check(at.plusSeconds(60));
            assertThat(MonitoringTestApi.alertEmails(SERVER_ERRORS, "FIRING")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).as("overdue unaffected").hasSize(2);
            m.check(at.plusSeconds(120));
            assertThat(MonitoringTestApi.alertEmails(SERVER_ERRORS, "RESOLVED")).hasSize(1);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")).as("overdue still firing").hasSize(1);
            m.check(at.plusSeconds(180));
            assertThat(alertEmails()).as("no reminders").hasSize(5);
        }
    }

    @Test
    @DisplayName("IT-53-07b @cross-26-53 a failed alert send is retried next check with the same dedupe key")
    void aFailedAlertSendIsRetriedWithTheSameKey(CapturedOutput output) throws Exception {
        for (var failure : List.of(UNAVAILABLE, THROW)) {
            ControlledNotificationProviders.reset();
            try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A))) {
                ControlledNotificationProviders.script("EMAIL", failure);
                var order = m.notifications.guestOrder();
                Instant at = overdueAt(m, order);

                assertThatCode(() -> m.check(at)).doesNotThrowAnyException();
                assertThat(alertEmails()).hasSize(1);
                String result = failure == UNAVAILABLE ? "Unavailable" : IllegalStateException.class.getName();
                assertThat(output.getAll()).contains("monitoring.alert.email.failed alert=" + OVERDUE + " result=" + result);

                m.check(at.plusSeconds(60));                                    // the condition is still true
                var emails = alertEmails();
                assertThat(emails).hasSize(2);
                assertThat(emails.get(1).dedupeKey()).isEqualTo(emails.get(0).dedupeKey());
                m.check(at.plusSeconds(120));
                assertThat(alertEmails()).as("accepted once, not resent").hasSize(2);
            }
        }
    }

    @Test
    @Tag("recovery")
    @DisplayName("IT-53-08 @cross-26-53 after a restart a still-true condition is emailed once more (per-process dedupe)")
    void afterARestartAStillTrueConditionIsEmailedOnceMore() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A))) {
            var order = m.notifications.guestOrder();
            Instant at = overdueAt(m, order);
            m.check(at);
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).hasSize(1);

            m.restart(Map.of());
            m.check(at.plusSeconds(60));
            assertThat(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")).as("OQ6 documented re-fire").hasSize(2);
            m.check(at.plusSeconds(120));
            assertThat(alertEmails()).hasSize(2);
        }
    }

    private static Instant overdueAt(MonitoringTestApi m, NotificationTestApi.Placed order) throws Exception {
        return m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert());
    }

    private static Instant max(Instant a, Instant b) { return a.isAfter(b) ? a : b; }

    private static long count(MonitoringTestApi m, String table) throws Exception {
        return m.api.database().single("SELECT count(*) FROM " + table, Long.class);
    }
}
