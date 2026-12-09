package bd.mediwish.catalog;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.MonitoringTestApi.OPS_A;
import static bd.mediwish.catalog.MonitoringTestApi.alertEmails;
import static bd.mediwish.catalog.MonitoringTestApi.details;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.LIST;

/**
 * Ticket 53 redaction of every diagnostic export: IT-53-09 (health, every metric with its tags, alert emails and the
 * captured output hold no synthetic secret) and IT-53-10 (a database unique violation leaks no detail).
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class DiagnosticsPrivacyIT {
    private static final String SEARCH_TERM = "PRIVATE_med_search_9f7";

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @Test
    @DisplayName("IT-53-09 @cross-19-53 @cross-26-53 health, metrics, alert emails and logs hold no synthetic secret")
    void diagnosticsHoldNoSyntheticSecret(CapturedOutput output) throws Exception {
        try (var m = MonitoringTestApi.start(Map.of("app.monitoring.alert-recipients", OPS_A,
                "app.notifications.max-attempts", "2", "app.monitoring.http-server-errors-alert", "1"))) {
            Instant start = t0();
            m.check(start);                                                    // server-error baseline

            ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE);
            var guest = m.notifications.guestOrder();
            m.notifications.driveToTerminal(guest.tracking(), "SMS", start);   // NOTIFICATIONS_EXHAUSTED
            var customer = m.notifications.customer(true);
            var account = m.notifications.accountOrder(customer.actor());      // queued: NOTIFICATIONS_OVERDUE

            assertThat(m.search(SEARCH_TERM).statusCode()).isEqualTo(200);
            assertThat(m.checkout.lookupGuest(guest.tracking(), guest.password()).statusCode()).isEqualTo(204);
            var login = m.api.application().send("POST", "/api/auth/login", Map.of("Content-Type", "application/json"),
                    "{\"identifier\":\"" + customer.actor().username() + "\",\"password\":\"" + customer.password() + "\"}");
            assertThat(login.statusCode()).isEqualTo(200);
            String refresh = login.headers().allValues("Set-Cookie").stream().filter(c -> c.startsWith("MW_REFRESH="))
                    .map(c -> c.substring("MW_REFRESH=".length(), c.indexOf(';'))).findFirst().orElseThrow();

            m.underPoolPressure();                                              // HTTP_SERVER_ERRORS
            m.awaitServerErrors(1);
            Instant at = m.eventCreatedAt(account.tracking()).plus(m.monitoring().pendingAgeAlert());
            m.check(at);
            assertThat(details(m.operations(503)).get("activeAlerts")).asInstanceOf(LIST).containsExactlyInAnyOrder(
                    "NOTIFICATIONS_OVERDUE", "NOTIFICATIONS_EXHAUSTED", "HTTP_SERVER_ERRORS");

            var secrets = new ArrayList<String>(NotificationTestApi.secretForms(guest.password()));
            for (var order : List.of(guest, account)) {
                var address = (Map<?, ?>) order.body().get("address");
                secrets.addAll(List.of(order.tracking(), (String) address.get("recipientName"),
                        (String) address.get("addressLine"), (String) address.get("mobile")));
            }
            secrets.addAll(List.of(customer.password(), customer.mobile(), customer.email(),
                    customer.email().toUpperCase(Locale.ROOT), SEARCH_TERM, customer.actor().token(),
                    (String) json(login).get("accessToken"), refresh));

            var exports = new StringBuilder(m.health().body());
            var names = (List<?>) json(m.api.send("GET", "/actuator/metrics", m.admin, null)).get("names");
            for (Object name : names) {
                var metric = m.api.send("GET", "/actuator/metrics/" + name, m.admin, null);
                assertThat(metric.statusCode()).as("metric %s", name).isEqualTo(200);
                exports.append('\n').append(metric.body());
                if (String.valueOf(name).startsWith("mediwish.")) {
                    assertThat(json(metric).get("availableTags")).asInstanceOf(LIST).as("custom tags of %s", name)
                            .allSatisfy(tag -> assertThat(((Map<?, ?>) tag).get("tag")).isEqualTo("step"));
                }
            }
            for (var email : alertEmails()) exports.append('\n').append(email.subject()).append('\n').append(email.text());
            assertThat(alertEmails()).isNotEmpty();
            String captured = output.getAll();
            for (String secret : secrets) {
                assertThat(exports.toString()).as("exports").doesNotContain(secret);
                assertThat(captured).as("captured output").doesNotContain(secret);
            }

            var requests = json(m.api.send("GET", "/actuator/metrics/http.server.requests", m.admin, null));
            var uris = ((List<?>) requests.get("availableTags")).stream().map(Map.class::cast)
                    .filter(tag -> "uri".equals(tag.get("tag"))).flatMap(tag -> ((List<?>) tag.get("values")).stream())
                    .map(String::valueOf).toList();
            assertThat(uris).contains(CheckoutApi.GUEST_LOOKUP, MonitoringTestApi.SEARCH)
                    .noneMatch(uri -> uri.matches(".*MW-[0-9A-Z]{4}-[0-9A-Z]{4}.*"))
                    .noneMatch(uri -> uri.matches(".*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}.*"));
        }
    }

    @Test
    @DisplayName("IT-53-10 @cross-03-53 a duplicate email answers the bounded envelope and leaks no database detail")
    void aDuplicateEmailLeaksNoDatabaseDetail(CapturedOutput output) throws Exception {
        try (var api = CatalogTestApi.start()) {
            String email = "dup." + PublicCatalogIT.token() + "@example.test";
            var headers = Map.of("Content-Type", "application/json");
            assertThat(api.application().send("POST", "/api/auth/register", headers, registration("dup_a_"
                    + PublicCatalogIT.token(), NotificationTestApi.mobile("017"), email)).statusCode()).isEqualTo(201);

            var duplicate = api.application().send("POST", "/api/auth/register", headers, registration("dup_b_"
                    + PublicCatalogIT.token(), NotificationTestApi.mobile("018"), email));

            assertError(duplicate, 409, "DUPLICATE_USER");
            String upper = email.toUpperCase(Locale.ROOT);
            assertThat(duplicate.body()).doesNotContain(email, upper);
            assertThat(output.getAll()).doesNotContain(email, upper);
        }
    }

    private static String registration(String username, String mobile, String email) {
        return "{\"username\":\"" + username + "\",\"mobile\":\"" + mobile + "\",\"email\":\"" + email
                + "\",\"password\":\"Synthetic-Dup-Pass-1\"}";
    }
}
