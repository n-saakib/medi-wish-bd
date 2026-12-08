package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationProperties;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.lang.reflect.RecordComponent;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.NotificationTestApi.STATUS;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT-26-06: the single owner of the status route's denied paths, its input abuse refusals, AC5 (no customer
 * notification history, preferences or disable switch) and secret hygiene in logs, the database and status bodies.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationSecurityIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        notifications = new NotificationTestApi(new CheckoutApi(api));
        moderator = api.actor("MODERATOR");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-26-06 roles and sessions
    @Test
    @DisplayName("IT-26-06 @cross-08-26 @cross-03-26 only a current Moderator or Admin session reads the status")
    void onlyACurrentModeratorOrAdminReadsTheStatus() throws Exception {
        var owner = notifications.customer(true);
        var order = notifications.accountOrder(owner.actor());
        var query = Map.of("trackingNumber", order.tracking());

        assertError(notifications.statusResponse(null, query), 401, "AUTHENTICATION_REQUIRED");
        var signedOut = api.actor("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.userId())).isOne();
        assertError(notifications.statusResponse(signedOut, query), 401, "AUTHENTICATION_REQUIRED");
        for (var denied : List.of(owner.actor(), api.actor("DELIVERY_PERSON"))) {
            assertError(notifications.statusResponse(denied, query), 403, "ACCESS_DENIED");
        }
        var expected = notifications.status(moderator, order.tracking());
        assertThat(notifications.status(api.actor("ADMIN"), order.tracking())).isEqualTo(expected);

        var demoted = api.actor("MODERATOR");
        assertThat(notifications.statusResponse(demoted, query).statusCode()).isEqualTo(200);
        assertThat(api.database().update("UPDATE user_roles SET role = 'CUSTOMER' WHERE user_id = ?",
                demoted.userId())).isOne();
        assertError(notifications.statusResponse(demoted, query), 403, "ACCESS_DENIED");

        assertThat(notifications.status(moderator, order.tracking().toLowerCase(Locale.ROOT))).isEqualTo(expected);
    }

    // IT-26-06 input abuse
    @Test
    @DisplayName("IT-26-06 malformed, oversized, wrongly typed and unknown requests are bounded refusals")
    void badRequestsAreBoundedRefusalsThatEchoNothing() throws Exception {
        String m = "echo" + PublicCatalogIT.token();
        String known = notifications.guestOrder().tracking();
        var nullKey = new HashMap<String, Object>();
        nullKey.put("trackingNumber", null);
        var bad = List.<Object>of("{", "[]", "null", "\"" + m + "\"", Map.of(), nullKey,
                Map.of("trackingNumber", known, m, 1), Map.of(m, known), Map.of("trackingNumber", 123),
                Map.of("trackingNumber", List.of(known)), Map.of("trackingNumber", "MW-ABCD-EFGI"),
                Map.of("trackingNumber", "%00"), Map.of("trackingNumber", "'"),
                Map.of("trackingNumber", known + m), Map.of("trackingNumber", "MW-" + m));
        for (Object body : bad) {
            var refused = notifications.statusResponse(moderator, body);
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(m, known));
        }

        String oversized = "{\"trackingNumber\":\"" + known + "\"" + " ".repeat(17 * 1024) + "}";
        assertError(notifications.statusResponse(null, oversized), 400, "INVALID_REQUEST");
        assertError(api.application().send("POST", STATUS, Map.of("Authorization", "Bearer " + moderator.token(),
                "Content-Type", "text/plain"), "{\"trackingNumber\":\"" + known + "\"}"), 415, "INVALID_REQUEST");
        String unknown = NotificationTestApi.trackingNumber();
        var missing = notifications.statusResponse(moderator, Map.of("trackingNumber", unknown));
        assertError(missing, 404, "NOT_FOUND");
        assertOmits(missing, List.of(unknown));

        for (String method : List.of("GET", "PUT", "DELETE")) {
            var other = api.send(method, STATUS, moderator, "GET".equals(method) ? null : Map.of("trackingNumber",
                    known));
            System.out.println("IT-26-06 " + method + " " + STATUS + " -> " + other.statusCode());
            assertThat(other.statusCode()).as(method).isNotEqualTo(200);
            assertThat(other.body()).as(method).doesNotContain("events");
        }
    }

    // IT-26-06 AC5
    @Test
    @DisplayName("IT-26-06 AC5 no customer notification history, preferences or disable switch exists")
    void noCustomerHistoryPreferencesOrDisableSwitchExists() throws Exception {
        var mappings = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream()).collect(Collectors.toSet());
        Set<String> notificationRoutes = mappings.stream().flatMap(mapping -> mapping.getPatternValues().stream()
                        .filter(path -> path.toLowerCase(Locale.ROOT).contains("notification"))
                        .flatMap(path -> mapping.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(notificationRoutes).containsExactly("POST " + STATUS);

        var customer = notifications.customer(true);
        var profile = json(api.send("GET", "/api/user/me/profile", customer.actor(), null));
        assertThat(profile).containsOnlyKeys("username", "fullName", "mobile", "email", "dateOfBirth", "accountState",
                "version");
        assertThat(Arrays.stream(NotificationProperties.class.getRecordComponents()).map(RecordComponent::getName))
                .as("no setting disables transactional messages").containsExactlyInAnyOrder("provider",
                        "captureDirectory", "workerEnabled", "pollInterval", "lease", "providerTimeout", "maxAttempts",
                        "retryBase", "batchSize");
    }

    // IT-26-06 logs, database and status bodies
    @Test
    @DisplayName("IT-26-06 logs, tables and status bodies hold no password, binding, contact or message text")
    void noSecretReachesLogsTablesOrStatusBodies(CapturedOutput output) throws Exception {
        Instant t0 = t0();
        var guest = notifications.guestOrder();
        notifications.runOnce(t0);                                                      // success

        var noRecipient = notifications.customer(true);
        var rejected = notifications.accountOrder(noRecipient.actor());
        ControlledNotificationProviders.script("SMS", REJECT);
        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE);
        notifications.runOnce(t0);                                                      // REJECT

        var unknownCustomer = notifications.customer(false);
        var unknown = notifications.accountOrder(unknownCustomer.actor());
        ControlledNotificationProviders.script("SMS", UNKNOWN);
        notifications.runOnce(t0);                                                      // UNKNOWN

        notifications.changeContacts(noRecipient, null, noRecipient.mobile());
        notifications.runOnce(t0.plus(notifications.backoff(1)));                       // NO_RECIPIENT
        assertThat(notifications.delivery(rejected.tracking(), "EMAIL").outcome()).isEqualTo("NO_RECIPIENT");
        var rejectedSms = notifications.delivery(rejected.tracking(), "SMS");
        assertThat(rejectedSms.state()).as("rejected SMS").isEqualTo("FAILED");
        assertThat(rejectedSms.outcome()).as("rejected SMS").isEqualTo("REJECTED");
        assertThat(ControlledNotificationProviders.calls(notifications.delivery(unknown.tracking(), "SMS").dedupeKey()))
                .as("unknown SMS: first attempt and the resend").hasSize(2);

        var secrets = new ArrayList<>(secretForms(guest.password()));
        secrets.add(guest.guest().binding());
        for (var order : List.of(guest, rejected, unknown)) {
            secrets.add(order.tracking());
            secrets.add(order.mobile());
        }
        for (String mobile : List.of(guest.mobile(), rejected.mobile(), unknown.mobile(), noRecipient.mobile(),
                unknownCustomer.mobile())) {
            secrets.add(mobile);
            secrets.add("880" + mobile.substring(1));
        }
        secrets.add(noRecipient.email());
        var calls = ControlledNotificationProviders.calls();
        assertThat(calls).isNotEmpty();
        for (var call : calls) {
            secrets.add(call.text());
            if (call.subject() != null) secrets.add(call.subject());
        }

        // Positive control: request logging reached the captured output, so the omission check is meaningful.
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), secrets);

        var stored = new ArrayList<>(secretForms(guest.password()));
        stored.add(guest.guest().binding());
        assertThat(notifications.tablesContaining(stored)).isEmpty();
        assertThat(notifications.tablesContaining(List.of(guest.tracking()))).as("positive control").contains("orders");

        for (var order : List.of(guest, rejected, unknown)) {
            var response = notifications.statusResponse(moderator, Map.of("trackingNumber", order.tracking()));
            NotificationTestApi.statusBody(response, order.tracking());
            var hidden = new ArrayList<String>(List.of(order.mobile()));
            hidden.addAll(api.database().query("SELECT d.dedupe_key FROM notification_deliveries d JOIN outbox_events e "
                    + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?",
                    row -> row.getString(1), order.tracking()));
            hidden.addAll(api.database().query("SELECT d.id::text FROM notification_deliveries d JOIN outbox_events e "
                    + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?",
                    row -> row.getString(1), order.tracking()));
            hidden.addAll(api.database().query("SELECT e.id::text FROM outbox_events e JOIN orders o "
                    + "ON o.id = e.order_id WHERE o.tracking_number = ?", row -> row.getString(1), order.tracking()));
            hidden.add(api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class,
                    order.tracking()));
            if (order == rejected) hidden.add(noRecipient.email());
            for (var call : calls) hidden.add(call.text());
            assertOmits(response, hidden);
        }
    }
}
