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
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 R-52-01 … R-52-03 and R-52-05 (AC1, AC2, AC3; C9, C10, C12, C13, C24, C25): staff cannot resend or
 * replay (no route accepts, nothing is written or sent); no read carries a message payload; reading and following up
 * never reschedule a delivery; (amended 2026-12-10 after Ticket 41) the Ticket 41 commands and the follow-up stay
 * independent and each new attempt's notice is a new open occurrence. Tagged {@code regression} only, so
 * {@code -Dgroups=regression} selects exactly these four. R-52-04 is the unedited {@code OrderNotificationSecurityIT},
 * run by name.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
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
        String body = encode(triples("ORDER_PLACED/SMS"));
        var probes = new ArrayList<String[]>();
        for (String method : List.of("POST", "PUT", "PATCH", "DELETE")) probes.add(new String[]{method, messages});
        for (String method : List.of("GET", "PUT", "PATCH", "DELETE")) probes.add(new String[]{method, followUp});
        for (String verb : List.of("resend", "retry", "replay", "send")) {
            probes.add(new String[]{"POST", messages + "/" + delivery + "/" + verb});
            probes.add(new String[]{"POST", messages + "/" + verb});
            // Since Ticket 41, POST /api/staff/orders/{id}/retry is the delivery retry command, not a message resend.
            if (!verb.equals("retry")) {
                probes.add(new String[]{"POST", CheckoutApi.STAFF_ORDERS + "/" + order.id() + "/" + verb});
            }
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

        notifications.followUp(moderator, order.id(), triples("ORDER_PLACED/SMS"));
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
        notifications.followUp(moderator, followed.id(), triples("ORDER_PLACED/SMS"));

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
        notifications.followUp(moderator, failed.id(), triples("ORDER_PLACED/SMS"));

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

    @Test
    @DisplayName("R-52-05 @cross-41-52 Ticket 41 commands and follow-ups stay independent; new attempts are new notices")
    void ticket41CommandsAndFollowUpsStayIndependent() throws Exception {
        String note = "R52 gate locked, neighbour away";
        String staffNote = "R52 assignee left; parcel back";
        var d = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = api.actor("CUSTOMER");
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, d);
        String id = ready.id();
        String tracking = ready.tracking();
        notifications.drain();
        dispatch.pickedUp(d, id);

        // (1) D's failed attempt; its notice refused; M follows it up.
        command(id, () -> outcomes.failed(d.session(), id, review.version(id), note));
        notifications.drain();
        notifications.seedOutcome(tracking, FAILED_ATTEMPT, "SMS", "FAILED", "REJECTED");
        assertThat(inFailedMessages(tracking)).isTrue();
        followUp(id, tracking, FAILED_ATTEMPT + "/SMS#1");
        assertThat(inFailedMessages(tracking)).isFalse();
        assertThat(inStatusTab("FAILED_DELIVERY", tracking)).as("still in Failed delivery").isTrue();

        // (2) A's retry to D2 writes Out for delivery #2 itself; its notice refused; M only reads.
        command(id, () -> outcomes.retry(admin, id, review.version(id), d2.id()));
        notifications.drain();
        notifications.seedOutcome(tracking, OUT, 2, "SMS", "FAILED", "REJECTED");
        var read = staffRead(id, note, staffNote);
        assertThat(message(read, OUT, "SMS", 2)).containsEntry("followedUp", null);
        assertThat(inFailedMessages(tracking)).isTrue();
        assertThat(inStatusTab("FAILED_DELIVERY", tracking)).isFalse();

        // (3) D2 demoted; A records a staff failed attempt (#2, a new open notice) and the return.
        dispatch.changeRole(admin, d2.id(), "CUSTOMER");
        try {
            command(id, () -> outcomes.staffFailed(admin, id, review.version(id), staffNote));
            notifications.drain();
            notifications.seedOutcome(tracking, FAILED_ATTEMPT, 2, "SMS", "FAILED", "REJECTED");
            read = staffRead(id, note, staffNote);
            assertThat(message(read, FAILED_ATTEMPT, "SMS", 1).get("followedUp")).isNotNull();
            assertThat(message(read, FAILED_ATTEMPT, "SMS", 2)).as("#1's record does not carry over")
                    .containsEntry("followedUp", null).containsEntry("status", "FAILED");
            assertThat(inFailedMessages(tracking)).isTrue();
            assertThat(inStatusTab("FAILED_DELIVERY", tracking)).isTrue();
            command(id, () -> outcomes.returned(admin, id, review.version(id)));
        } finally {
            dispatch.changeRole(admin, d2.id(), "DELIVERY_PERSON");
        }
        notifications.drain();
        notifications.seedOutcome(tracking, "ORDER_RETURNED", "SMS", "FAILED", "LOCAL_FAILURE");
        notifications.assertEventTimesAdvance(tracking);
        followUp(id, tracking, OUT + "/SMS#2", FAILED_ATTEMPT + "/SMS#2", "ORDER_RETURNED/SMS");
        assertThat(inFailedMessages(tracking)).isFalse();
        assertThat(orderStatus(id)).isEqualTo("RETURNED");
        assertThat(inStatusTab("FAILED_DELIVERY", tracking)).isFalse();
        assertThat(outcomes.statusNotes(id)).containsExactly(note, staffNote);

        // (4) A second Order goes Delivered; its EMAIL notice refused, then followed up.
        var delivered = outcomes.outOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, d);
        assertThat(dispatch.deliveryItems(d.session(), "OUT_FOR_DELIVERY")).allSatisfy(item -> assertThat(item.keySet())
                .doesNotContain("occurrence", "followedUp", "channel", "attempts", "reason"));
        command(delivered.id(), () -> outcomes.delivered(d.session(), delivered.id(), review.version(delivered.id())));
        notifications.drain();
        notifications.seedOutcome(delivered.tracking(), "ORDER_DELIVERED", "EMAIL", "FAILED", "REJECTED");
        assertThat(inFailedMessages(delivered.tracking())).isTrue();
        followUp(delivered.id(), delivered.tracking(), "ORDER_DELIVERED/EMAIL");
        assertThat(inFailedMessages(delivered.tracking())).isFalse();
        assertThat(orderStatus(delivered.id())).isEqualTo("DELIVERED");
    }

    // ---- helpers ----

    private static final String OUT = "ORDER_OUT_FOR_DELIVERY";
    private static final String FAILED_ATTEMPT = "ORDER_DELIVERY_FAILED";

    /** A Ticket 41 command answers {@code 200} and raises {@code version} by one. */
    private void command(String id, java.util.concurrent.Callable<java.net.http.HttpResponse<String>> command)
            throws Exception {
        long version = review.version(id);
        assertThat(command.call().statusCode()).isEqualTo(200);
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    /** A follow-up changes no version, History, note, assignment or status; its answer carries no note. */
    private void followUp(String id, String tracking, String... names) throws Exception {
        long version = review.version(id);
        var history = outcomes.statusEvents(id);
        var notes = outcomes.statusNotes(id);
        var assignments = dispatch.assignmentRows(id);
        var orderSide = notifications.orderSide(id);
        var answer = notifications.followUpResponse(moderator, id, triples(names));
        var body = NotificationTestApi.messagesBody(answer);
        for (String triple : names) {
            var parts = triple.split("[/#]");
            int occurrence = parts.length == 3 ? Integer.parseInt(parts[2]) : 1;
            assertThat(message(body, parts[0], parts[1], occurrence).get("followedUp")).as(triple).isNotNull();
        }
        for (String note : notes) assertThat(answer.body()).doesNotContain(note);
        assertThat(review.version(id)).isEqualTo(version);
        assertThat(outcomes.statusEvents(id)).isEqualTo(history);
        assertThat(outcomes.statusNotes(id)).isEqualTo(notes);
        assertThat(dispatch.assignmentRows(id)).isEqualTo(assignments);
        assertThat(notifications.orderSide(id)).isEqualTo(orderSide);
        assertThat(tracking).isNotBlank();
    }

    private java.util.Map<String, Object> staffRead(String id, String... notes) throws Exception {
        var response = notifications.messagesResponse(moderator, id);
        assertOmits(response, List.of(notes));
        return NotificationTestApi.messagesBody(response);
    }

    private boolean inFailedMessages(String tracking) throws Exception {
        return notifications.listed(moderator, tracking);
    }

    /** Delivered and Returned have no staff queue tab; the stored status is read instead. */
    private String orderStatus(String id) throws Exception {
        return api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, id);
    }

    private boolean inStatusTab(String status, String tracking) throws Exception {
        return NotificationTestApi.findAffected(page -> StaffOrderIT.queue(checkout.staffQueue(moderator,
                "?status=" + status + "&page=" + page)), tracking).isPresent();
    }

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
