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
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.THROW;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_B;
import static bd.mediwish.catalog.MonitoringTestApi.alertEmails;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

/**
 * Ticket 53 alert routing, content, dedupe, retry and restart: IT-53-06 with CT-53-03, IT-53-07, IT-53-08 and, for a
 * failing alert email, Ticket 52 IT-52-04c {@code @cross-53-52}. Each case owns a fresh application (fresh schema, fresh
 * alert book). Security alerts are deferred to Ticket 63 (OQ2).
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
class OperationalAlertIT {
    private static final String OVERDUE = "NOTIFICATIONS_OVERDUE";
    private static final String EXHAUSTED = "NOTIFICATIONS_EXHAUSTED";
    private static final String SERVER_ERRORS = "HTTP_SERVER_ERRORS";
    private static final ResourceBundle MESSAGES = ResourceBundle.getBundle("messages", Locale.ROOT);

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @Test
    @Tag("contract")
    @Tag("recovery")
    @DisplayName("IT-53-06 CT-53-03 IT-53-07a IT-53-08 @cross-26-53 @cross-53-54 each recipient gets each notice once, "
            + "with only the allowed fields; alerts are independent and fire once more after a restart")
    void eachRecipientGetsEachNoticeOnceWithOnlyTheAllowedFields() throws Exception {
        // Ticket 54 E5: the subject label is the deployment identity; the harness runs as testing.
        try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A + "," + OPS_B,
                "app.monitoring.http-server-errors-alert", "1",
                // A leftover label of a deployment: it neither refuses the start nor reaches a subject.
                "app.monitoring.environment", "production"))) {
            var order = m.notifications.guestOrder();
            long outbox = count(m, "outbox_events");
            long deliveries = count(m, "notification_deliveries");
            Instant at = overdueAt(m, order);

            m.check(at);

            var emails = alertEmails();
            assertThat(perRecipient(emails)).as("content: one email each").isEqualTo(each(1));
            String pendingAge = m.monitoring().pendingAgeAlert().toString();
            Instant since = at;
            assertThat(emails).as("content").allSatisfy(email -> {
                assertThat(email.subject()).isEqualTo("Medi Wish testing: "
                        + MESSAGES.getString("monitoring.alert." + OVERDUE + ".title") + " FIRING");
                assertThat(email.text().lines()).containsExactly("Alert: " + OVERDUE, "State: FIRING",
                        "Since: " + since, "Value: " + pendingAge, "Details: GET /actuator/health (Admin or Moderator).");
                var address = (Map<?, ?>) order.body().get("address");
                assertThat(email.subject() + email.text()).doesNotContain(order.tracking(), order.mobile(),
                        (String) address.get("recipientName"), (String) address.get("addressLine"));
                for (String form : NotificationTestApi.secretForms(order.password())) {
                    assertThat(email.subject() + email.text()).doesNotContain(form);
                }
            });
            assertThat(count(m, "outbox_events")).as("content: alerts write no outbox rows").isEqualTo(outbox);
            assertThat(count(m, "notification_deliveries")).as("content: alerts write no delivery rows")
                    .isEqualTo(deliveries);

            for (int check = 1; check < 5; check++) m.check(at.plusSeconds(60L * check));
            assertThat(perRecipient(alertEmails())).as("held: five checks, one email each").isEqualTo(each(1));

            at = at.plusSeconds(300);
            m.notifications.runOnce(at);                                       // clears: the Order is sent
            m.check(at);
            assertThat(perRecipient(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")))
                    .as("cleared and reopened: resolved").isEqualTo(each(1));

            var second = m.notifications.guestOrder();                        // reopens
            at = max(at.plusSeconds(60), overdueAt(m, second));
            m.check(at);
            assertThat(perRecipient(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")))
                    .as("cleared and reopened: one new firing").isEqualTo(each(2));

            m.underPoolPressure();                                              // a second, independent alert
            m.awaitServerErrors(1);
            m.check(at.plusSeconds(60));
            assertThat(perRecipient(MonitoringTestApi.alertEmails(SERVER_ERRORS, "FIRING")))
                    .as("independent: server errors fire").isEqualTo(each(1));
            assertThat(perRecipient(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")))
                    .as("independent: overdue unaffected").isEqualTo(each(2));
            m.check(at.plusSeconds(120));
            assertThat(perRecipient(MonitoringTestApi.alertEmails(SERVER_ERRORS, "RESOLVED")))
                    .as("independent: server errors resolve").isEqualTo(each(1));
            assertThat(perRecipient(MonitoringTestApi.alertEmails(OVERDUE, "RESOLVED")))
                    .as("independent: overdue still firing").isEqualTo(each(1));
            m.check(at.plusSeconds(180));
            assertThat(perRecipient(alertEmails())).as("independent: no reminders").isEqualTo(each(5));

            m.restart(Map.of());
            m.check(at.plusSeconds(240));
            assertThat(perRecipient(MonitoringTestApi.alertEmails(OVERDUE, "FIRING")))
                    .as("restart: OQ6 documented re-fire").isEqualTo(each(3));
            m.check(at.plusSeconds(300));
            assertThat(perRecipient(alertEmails())).as("restart: not again").isEqualTo(each(6));
        }
    }

    @Test
    @Tag("contract")
    @DisplayName("IT-53-07b IT-52-04c @cross-26-53 @cross-53-52 a failed alert send is retried with the same dedupe key "
            + "and is no customer message")
    void aFailedAlertSendIsRetriedWithTheSameKey(CapturedOutput output) throws Exception {
        try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A,
                "app.notifications.max-attempts", "2"))) {
            var moderator = m.api.actor("MODERATOR");
            var order = m.notifications.guestOrder();
            var id = m.notifications.orderId(order.tracking());
            ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE);
            var last = m.notifications.driveToTerminal(order.tracking(), "SMS", t0()).getLast();
            Instant at = m.instant("SELECT updated_at FROM notification_deliveries WHERE dedupe_key = ?",
                    last.dedupeKey());
            var fingerprint = m.notifications.deliveryFingerprint(order.tracking());
            var view = m.notifications.messagesResponse(moderator, id);
            NotificationTestApi.messagesBody(view);
            long deliveryRows = count(m, "notification_deliveries");
            long outboxRows = count(m, "outbox_events");
            int listTotal = total(m, moderator);
            ControlledNotificationProviders.script("EMAIL", UNAVAILABLE, REJECT, UNKNOWN, THROW); // then accepted

            var results = List.of("Unavailable", "Rejected", "Unknown", IllegalStateException.class.getName());
            for (int check = 0; check < 5; check++) {
                Instant now = at.plusSeconds(60L * check);
                assertThatCode(() -> m.check(now)).as("check " + check).doesNotThrowAnyException();
                var emails = MonitoringTestApi.alertEmails(EXHAUSTED, "FIRING");
                assertThat(emails).as("check " + check + ": one send per check until accepted").hasSize(check + 1);
                assertThat(emails.get(check).dedupeKey()).as("check " + check + ": same dedupe key")
                        .isEqualTo(emails.getFirst().dedupeKey());
            }
            for (String result : results) {
                assertThat(output.getAll()).as("log of " + result).containsOnlyOnce(
                        "monitoring.alert.email.failed alert=" + EXHAUSTED + " result=" + result);
            }
            m.check(at.plusSeconds(300));
            assertThat(alertEmails()).as("accepted once, not resent").hasSize(5);

            assertThat(count(m, "notification_deliveries")).as("no customer message: delivery rows")
                    .isEqualTo(deliveryRows);
            assertThat(count(m, "outbox_events")).as("no customer message: outbox rows").isEqualTo(outboxRows);
            assertThat(m.notifications.deliveryFingerprint(order.tracking())).as("no customer message: deliveries")
                    .isEqualTo(fingerprint);
            assertThat(m.notifications.messagesResponse(moderator, id).body()).as("no customer message: staff view")
                    .isEqualTo(view.body());
            assertThat(total(m, moderator)).as("no customer message: list total").isEqualTo(listTotal);
        }
    }

    private static Instant overdueAt(MonitoringTestApi m, NotificationTestApi.Placed order) throws Exception {
        return m.eventCreatedAt(order.tracking()).plus(m.monitoring().pendingAgeAlert());
    }

    private static Instant max(Instant a, Instant b) { return a.isAfter(b) ? a : b; }

    private static long count(MonitoringTestApi m, String table) throws Exception {
        return m.api.database().single("SELECT count(*) FROM " + table, Long.class);
    }

    private static Map<String, Long> perRecipient(List<ControlledNotificationProviders.Call> emails) {
        return emails.stream().collect(Collectors.groupingBy(ControlledNotificationProviders.Call::recipient,
                Collectors.counting()));
    }

    private static Map<String, Long> each(long emails) {
        return Map.of(OPS_A, emails, OPS_B, emails);
    }

    private static int total(MonitoringTestApi on, CatalogTestApi.Actor actor) throws Exception {
        return ((Number) on.notifications.affectedPage(actor, 0).get("totalItems")).intValue();
    }
}
