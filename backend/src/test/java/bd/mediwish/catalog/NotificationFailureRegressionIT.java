package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.NotificationTestApi.FORBIDDEN_MESSAGE_TEXT;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.pairs;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 R-52-01 … R-52-03 (AC2, AC3; C10, C12, C13): staff cannot resend or replay (no route accepts, nothing is
 * written or sent); no read carries a message payload; reading and following up never reschedule a delivery. Tagged
 * {@code regression} only, so {@code -Dgroups=regression} selects exactly these three. R-52-04 is the unedited
 * {@code OrderNotificationSecurityIT}, run by name.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureRegressionIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        notifications = new NotificationTestApi(new CheckoutApi(api));
        moderator = api.actor("MODERATOR");
        admin = api.actor("ADMIN");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void isolate() throws Exception { notifications.drain(); }

    @AfterEach
    void drainAfter() throws Exception { notifications.drain(); }

    @Test
    @DisplayName("R-52-01 @cross-26-52 no resend, retry, replay or send route accepts; nothing is written or sent")
    void noResendRouteExists() throws Exception {
        var order = refused();
        String delivery = api.database().single("SELECT d.id::text FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id WHERE e.order_id = ? AND d.channel = 'SMS'", String.class, order.id());
        String messages = NotificationTestApi.messagesPath(order.id());
        String followUp = NotificationTestApi.followUpPath(order.id());
        String body = encode(pairs("ORDER_PLACED/SMS"));
        var probes = new ArrayList<String[]>();
        for (String method : List.of("POST", "PUT", "PATCH", "DELETE")) probes.add(new String[]{method, messages});
        for (String method : List.of("GET", "PUT", "PATCH", "DELETE")) probes.add(new String[]{method, followUp});
        for (String verb : List.of("resend", "retry", "replay", "send")) {
            probes.add(new String[]{"POST", messages + "/" + delivery + "/" + verb});
            probes.add(new String[]{"POST", messages + "/" + verb});
            probes.add(new String[]{"POST", CheckoutApi.STAFF_ORDERS + "/" + order.id() + "/" + verb});
        }
        for (String path : List.of("/jobrunr", "/dashboard", "/actuator/scheduledtasks", "/actuator/env",
                "/actuator/beans", "/actuator/mappings", "/actuator/loggers")) {
            probes.add(new String[]{"GET", path});
            probes.add(new String[]{"POST", path});
        }
        var rows = notifications.deliveryFingerprint(order.tracking());
        int calls = ControlledNotificationProviders.calls().size();

        for (var reader : List.of(moderator, admin)) {
            for (var probe : probes) {
                var answer = api.send(probe[0], probe[1], reader, body);
                assertThat(answer.statusCode()).as("%s %s", probe[0], probe[1]).isIn(401, 403, 404, 405);
                assertOmits(answer, List.of(order.tracking(), delivery));
            }
        }
        assertThat(notifications.deliveryFingerprint(order.tracking())).isEqualTo(rows);
        assertThat(ControlledNotificationProviders.calls()).hasSize(calls);

        notifications.followUp(moderator, order.id(), pairs("ORDER_PLACED/SMS"));
        assertThat(ControlledNotificationProviders.calls()).as("the follow-up never sends").hasSize(calls);
        notifications.runOnce(t0().plusSeconds(3_600));
        assertThat(ControlledNotificationProviders.calls()).as("nor does the next pass").hasSize(calls);
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("FAILED");
    }

    @Test
    @DisplayName("R-52-02 @cross-13-52 no read carries a text, subject, address, key or password")
    void noReadCarriesAPayload() throws Exception {
        var refused = refused();
        var retrying = order();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE);
        notifications.runOnce(t0());
        var followed = refused();
        notifications.followUp(moderator, followed.id(), pairs("ORDER_PLACED/SMS"));

        var secrets = new ArrayList<>(FORBIDDEN_MESSAGE_TEXT);
        for (var order : List.of(refused, retrying, followed)) {
            for (var call : ControlledNotificationProviders.calls()) {
                secrets.add(call.dedupeKey());
                secrets.add(call.text());
                if (call.subject() != null) secrets.add(call.subject());
            }
            secrets.add(order.mobile());
        }
        for (var order : List.of(refused, retrying, followed)) {
            for (var reader : List.of(moderator, admin)) {
                var view = notifications.messagesResponse(reader, order.id());
                NotificationTestApi.messagesBody(view);
                assertOmits(view, secrets);
                assertOmits(api.send("GET", NotificationTestApi.messagesPath(order.id()) + "?debug=true", reader, null),
                        secrets);
            }
        }
        for (var reader : List.of(moderator, admin)) {
            assertOmits(notifications.affectedResponse(reader, "?messages=FAILED&page=0"), secrets);
        }
    }

    @Test
    @DisplayName("R-52-03 @cross-26-52 twenty reads and one follow-up never reschedule; the next pass calls as expected")
    void readingNeverReschedules() throws Exception {
        var retrying = order();
        var refused = order();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, REJECT);
        Instant t0 = t0();
        notifications.runOnce(t0);
        assertThat(notifications.delivery(retrying.tracking(), "SMS").state()).isIn("PENDING", "FAILED");
        var rows = new ArrayList<List<String>>();
        for (var order : List.of(retrying, refused)) rows.add(notifications.deliveryFingerprint(order.tracking(), false));

        for (int i = 0; i < 10; i++) {
            for (var order : List.of(retrying, refused)) notifications.staffMessages(moderator, order.id());
        }
        var failed = notifications.delivery(retrying.tracking(), "SMS").state().equals("FAILED") ? retrying : refused;
        var pending = failed == retrying ? refused : retrying;
        notifications.followUp(moderator, failed.id(), pairs("ORDER_PLACED/SMS"));

        int index = 0;
        for (var order : List.of(retrying, refused)) {
            assertThat(notifications.deliveryFingerprint(order.tracking(), false)).as(order.tracking())
                    .isEqualTo(rows.get(index++));
        }
        String key = notifications.delivery(pending.tracking(), "SMS").dedupeKey();
        int before = ControlledNotificationProviders.calls().size();
        notifications.runOnce(t0.plus(notifications.backoff(1)));
        var calls = ControlledNotificationProviders.calls();
        assertThat(calls.subList(before, calls.size())).extracting(ControlledNotificationProviders.Call::dedupeKey)
                .as("exactly the one due resend").containsExactly(key);
        assertThat(message(notifications.staffMessages(moderator, failed.id()), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "FAILED");
    }

    // ---- helpers ----

    record Placed(String tracking, UUID id, String mobile) {}

    private Placed order() throws Exception {
        var placed = notifications.guestOrder();
        return new Placed(placed.tracking(), notifications.orderId(placed.tracking()), placed.mobile());
    }

    private Placed refused() throws Exception {
        var order = order();
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("FAILED");
        return order;
    }
}
