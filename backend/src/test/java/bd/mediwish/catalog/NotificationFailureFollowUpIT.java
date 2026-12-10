package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationWorker;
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

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.instant;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.pairs;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 52 IT-52-09 (AC1, AC2; C17 to C23): {@code POST /api/staff/orders/{orderId}/customer-messages/follow-up}
 * acknowledges only the listed {@code FAILED}/{@code UNKNOWN} pairs that are still open, records who and when once,
 * answers {@code 200} with the refreshed per-Order body, and never changes a delivery, the Order or money, and never
 * sends. Every post is Bearer only, without a CSRF token. Row m (nothing else changes) is asserted inside each row by
 * {@link Guard}.
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
@Tag("concurrency")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureFollowUpIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DispatchTestApi.Person moderatorPerson;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        moderatorPerson = dispatch.person("MODERATOR");
        moderator = moderatorPerson.session();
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
    @DisplayName("IT-52-09a/b @cross-03-52 a follow-up records who and when, survives sign-in and restart, delists")
    void aFollowUpIsRecordedAndPersists(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var guard = new Guard(order.tracking());
        long totalBefore = total();
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();

        var window = new Instant[2];
        var answer = timed(window, () -> notifications.followUpResponse(moderator, order.id(),
                pairs("ORDER_PLACED/SMS")));
        var body = NotificationTestApi.messagesBody(answer);
        var sms = message(body, "ORDER_PLACED", "SMS");
        var followedUp = object(sms.get("followedUp"));
        assertThat(followedUp).containsEntry("by", moderatorPerson.username());
        Instant at = instant(followedUp.get("at"));
        assertThat(new NotificationTestApi.Window(window[0], window[1]).contains(at)).as("at within the request window")
                .isTrue();
        assertThat(message(body, "ORDER_PLACED", "EMAIL")).containsEntry("followedUp", null)
                .containsEntry("status", "SENT");
        assertThat(sms).containsEntry("status", "FAILED").containsEntry("reason", "REFUSED");
        guard.assertUnchanged();
        assertThat(total()).as("totalItems drops by one").isEqualTo(totalBefore - 1);
        assertThat(notifications.listed(moderator, order.tracking())).as("page membership agrees").isFalse();

        // b: persistence through a reread, a fresh sign-in and a restart
        var stored = notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS");
        assertThat(stored.by()).isEqualTo(moderatorPerson.id());
        assertThat(stored.at()).isEqualTo(at);
        assertThat(notifications.messagesResponse(moderator, order.id()).body()).isEqualTo(answer.body());
        var fresh = dispatch.signIn(moderatorPerson);
        assertThat(notifications.messagesResponse(fresh, order.id()).body()).isEqualTo(answer.body());
        api.restart(TODAY);
        assertThat(notifications.messagesResponse(admin, order.id()).body()).isEqualTo(answer.body());
        assertThat(notifications.listed(admin, order.tracking())).isFalse();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09c a repeat by the same or another staff member is a 200 no-op that keeps the first record")
    void aRepeatKeepsTheFirstRecord(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var first = notifications.followUpResponse(moderator, order.id(), pairs("ORDER_PLACED/SMS"));
        NotificationTestApi.messagesBody(first);
        var guard = new Guard(order.tracking());
        var stored = notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS");

        for (var actor : List.of(moderator, admin, moderator)) {
            var repeat = notifications.followUpResponse(actor, order.id(), pairs("ORDER_PLACED/SMS"));
            NotificationTestApi.messagesBody(repeat);
            assertThat(repeat.body()).as("same body as the first").isEqualTo(first.body());
        }
        assertThat(notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS")).isEqualTo(stored);
        guard.assertUnchanged(true);
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09d a failure not in the list stays open and keeps the Order listed until it is named")
    void anUnlistedFailureStaysOpen(CapturedOutput output) throws Exception {
        var order = refusedSms();
        assertThat(StaffOrderIT.detail(checkout.staffConfirm(moderator, order.id(),
                Map.of("version", review.version(order.id().toString())))).get("status")).isEqualTo("CONFIRMED");
        ControlledNotificationProviders.script("EMAIL", REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), "ORDER_CONFIRMED", "EMAIL").state()).isEqualTo("FAILED");
        var guard = new Guard(order.tracking());

        var body = notifications.followUp(moderator, order.id(), pairs("ORDER_PLACED/SMS"));
        assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        assertThat(message(body, "ORDER_CONFIRMED", "EMAIL")).containsEntry("followedUp", null)
                .containsEntry("status", "FAILED");
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();

        var second = notifications.followUp(moderator, order.id(), pairs("ORDER_CONFIRMED/EMAIL"));
        assertThat(message(second, "ORDER_CONFIRMED", "EMAIL").get("followedUp")).isNotNull();
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_CONFIRMED/EMAIL"));
    }

    @Test
    @DisplayName("IT-52-09o failures recorded in one pass are selected by pair, not by time")
    void selectionIsByPairNotByTime(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var placed = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("SMS", REJECT);
        ControlledNotificationProviders.script("EMAIL", REJECT);
        notifications.runOnce(t0());
        var order = new Order(placed.tracking(), notifications.orderId(placed.tracking()));
        assertThat(api.database().single("SELECT count(DISTINCT d.updated_at) FROM notification_deliveries d "
                + "JOIN outbox_events e ON e.id = d.outbox_event_id WHERE e.order_id = ?", Long.class, order.id()))
                .as("both rows carry the same updated_at").isOne();
        var guard = new Guard(order.tracking());

        var body = notifications.followUp(moderator, order.id(), pairs("ORDER_PLACED/SMS"));
        var sms = message(body, "ORDER_PLACED", "SMS");
        var email = message(body, "ORDER_PLACED", "EMAIL");
        assertThat(sms.get("followedUp")).isNotNull();
        assertThat(email).containsEntry("followedUp", null).containsEntry("updatedAt", sms.get("updatedAt"));
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09e @cross-40-52 uncertain and no-contact pairs are acknowledged; sent, pending, absent skipped")
    void onlyOpenFailuresAreAcknowledged(CapturedOutput output) throws Exception {
        var order = fivePairOrder();
        notifications.seedOutcome(order.tracking(), "ORDER_PLACED", "SMS", "UNKNOWN", "PROVIDER_UNKNOWN");
        notifications.seedOutcome(order.tracking(), "ORDER_PLACED", "EMAIL", "FAILED", "NO_RECIPIENT");
        notifications.seedOutcome(order.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS", "PENDING", "PROVIDER_UNAVAILABLE");
        notifications.seedOutcome(order.tracking(), "ORDER_OUT_FOR_DELIVERY", "EMAIL", "FAILED", "REJECTED");
        var guard = new Guard(order.tracking());

        var body = notifications.followUp(moderator, order.id(), pairs("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL",
                "ORDER_CONFIRMED/EMAIL", "ORDER_OUT_FOR_DELIVERY/SMS", "ORDER_REJECTED/SMS"));

        assertThat(body).containsEntry("totalItems", 5);
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "UNCERTAIN");
        assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        assertThat(message(body, "ORDER_PLACED", "EMAIL")).containsEntry("reason", "NO_CONTACT");
        assertThat(message(body, "ORDER_PLACED", "EMAIL").get("followedUp")).isNotNull();
        assertThat(message(body, "ORDER_CONFIRMED", "EMAIL")).containsEntry("status", "SENT")
                .containsEntry("followedUp", null);
        assertThat(message(body, "ORDER_OUT_FOR_DELIVERY", "SMS")).containsEntry("status", "PENDING")
                .containsEntry("followedUp", null);
        assertThat(message(body, "ORDER_OUT_FOR_DELIVERY", "EMAIL")).containsEntry("reason", "REFUSED")
                .containsEntry("followedUp", null);
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL",
                "ORDER_CONFIRMED/EMAIL", "ORDER_OUT_FOR_DELIVERY/SMS", "ORDER_REJECTED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09f two staff acknowledging together both get 200 and one record")
    void twoStaffAcknowledgeTogether(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var guard = new Guard(order.tracking());

        var answers = together(() -> notifications.followUpResponse(moderator, order.id(), pairs("ORDER_PLACED/SMS")),
                () -> notifications.followUpResponse(admin, order.id(), pairs("ORDER_PLACED/SMS")));

        for (var answer : answers) NotificationTestApi.messagesBody(answer);
        assertThat(answers.get(1).body()).as("identical bodies").isEqualTo(answers.get(0).body());
        var stored = notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS");
        assertThat(stored.by()).isIn(moderatorPerson.id(), admin.userId());
        String by = (String) object(message(NotificationTestApi.messagesBody(answers.get(0)), "ORDER_PLACED", "SMS")
                .get("followedUp")).get("by");
        assertThat(by).isEqualTo(stored.by().equals(admin.userId()) ? admin.username() : moderatorPerson.username());
        for (int i = 0; i < 3; i++) {
            assertThat(notifications.messagesResponse(admin, order.id()).body()).isEqualTo(answers.get(0).body());
        }
        assertThat(api.database().single("SELECT count(*) FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id WHERE e.order_id = ? AND d.followed_up_at IS NOT NULL", Long.class,
                order.id())).isOne();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
        assertLogsClean(output, order, admin.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09g @cross-08-52 the owning Customer and the assigned DeliveryPerson are refused")
    void wrongRolesAreRefused(CapturedOutput output) throws Exception {
        var customer = dispatch.person("CUSTOMER");
        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, customer.session(), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, ready.id());
        notifications.drain();
        notifications.seedOutcome(ready.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS", "FAILED", "REJECTED");
        var order = new Order(ready.tracking(), UUID.fromString(ready.id()));
        var guard = new Guard(order.tracking());

        for (var actor : List.of(customer.session(), assignee.session())) {
            var refused = notifications.followUpResponse(actor, order.id(), pairs("ORDER_OUT_FOR_DELIVERY/SMS"));
            assertError(refused, 403, "ACCESS_DENIED");
            assertOmits(refused, List.of(order.tracking(), order.id().toString()));
        }
        guard.assertUnchanged(true);
        assertThat(message(notifications.followUp(moderator, order.id(), pairs("ORDER_OUT_FOR_DELIVERY/SMS")),
                "ORDER_OUT_FOR_DELIVERY", "SMS").get("followedUp")).as("positive control").isNotNull();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_OUT_FOR_DELIVERY/SMS"));
    }

    @Test
    @DisplayName("IT-52-09h @cross-03-52 anonymous, signed-out and expired sessions get 401 and write nothing")
    void unauthenticatedPostsAreRefused(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).as("one session signed out").isOne();
        var expired = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET expires_at = now() - interval '1 day' "
                + "WHERE user_id = ?", expired.id())).as("one session expired").isOne();
        var guard = new Guard(order.tracking());

        assertError(notifications.followUpResponse(null, order.id(), pairs("ORDER_PLACED/SMS")), 401,
                "AUTHENTICATION_REQUIRED");
        // An invalid access token, and a valid one with its signature tampered (no expired-JWT helper exists).
        var invalid = new CatalogTestApi.Actor(UUID.randomUUID(), "synthetic", "invalid-token", "MODERATOR");
        var tampered = new CatalogTestApi.Actor(moderator.userId(), moderator.username(), moderator.token() + "x",
                "MODERATOR");
        for (var actor : List.of(signedOut.session(), expired.session(), invalid, tampered)) {
            assertError(notifications.followUpResponse(actor, order.id(), pairs("ORDER_PLACED/SMS")), 401,
                    "AUTHENTICATION_REQUIRED");
        }
        guard.assertUnchanged(true);
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09i a Bearer post needs no CSRF token; a CSRF token without a Bearer is 401")
    void bearerOnlyWithoutCsrf(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var guard = new Guard(order.tracking());
        var headers = CheckoutApi.csrfHeaders(checkout.csrf(), null);
        headers.put("Content-Type", "application/json");
        assertError(api.application().send("POST", NotificationTestApi.followUpPath(order.id()), headers,
                encode(pairs("ORDER_PLACED/SMS"))), 401, "AUTHENTICATION_REQUIRED");
        guard.assertUnchanged(true);

        var bearer = new HashMap<String, String>();
        bearer.put("Authorization", "Bearer " + moderator.token());
        bearer.put("Content-Type", "application/json");
        var accepted = api.application().send("POST", NotificationTestApi.followUpPath(order.id()), bearer,
                encode(pairs("ORDER_PLACED/SMS")));
        assertThat(message(NotificationTestApi.messagesBody(accepted), "ORDER_PLACED", "SMS").get("followedUp"))
                .isNotNull();
        assertThat(notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS").by())
                .isEqualTo(moderatorPerson.id());
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09j an unknown or malformed Order id is 404 like the detail, and nothing is written")
    void unknownOrderIdsAreNotFound(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var guard = new Guard(order.tracking());
        for (String id : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            var missing = notifications.followUpResponse(moderator, id, pairs("ORDER_PLACED/SMS"));
            assertError(missing, 404, "NOT_FOUND");
            assertOmits(missing, List.of(id));
            assertThat(withoutRequestId(missing)).as("as the detail 404")
                    .isEqualTo(withoutRequestId(checkout.staffDetail(moderator, id)));
        }
        guard.assertUnchanged(true);
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09k invalid bodies are 400, non-JSON is 415, oversized as sibling commands; nothing written")
    void invalidBodiesAreRefused(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var guard = new Guard(order.tracking());
        var nine = new ArrayList<String>();
        for (String event : List.of("ORDER_PLACED", "ORDER_CONFIRMED", "ORDER_REJECTED", "ORDER_OUT_FOR_DELIVERY")) {
            for (String channel : List.of("SMS", "EMAIL")) nine.add(event + "/" + channel);
        }
        nine.add("ORDER_PLACED/SMS");
        var bodies = new ArrayList<Object>(List.of("{}", "{\"messages\":null}", "{\"messages\":\"ORDER_PLACED\"}",
                "{\"messages\":{}}", "{\"messages\":[]}", "[]", "null", "not json", "{\"messages\":",
                "{\"through\":\"2026-12-10T08:00:00Z\"}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\"}],\"extra\":1}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\",\"id\":\"x\"}]}",
                "{\"messages\":[{\"channel\":\"SMS\"}]}", "{\"messages\":[{\"event\":\"ORDER_PLACED\"}]}",
                "{\"messages\":[{\"event\":null,\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":null}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"sms\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"PUSH\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_SHIPPED\",\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"order_placed\",\"channel\":\"SMS\"}]}",
                "{\"messages\":[\"ORDER_PLACED/SMS\"]}"));
        bodies.add(pairs("ORDER_PLACED/SMS", "ORDER_PLACED/SMS"));
        bodies.add(pairs(nine.toArray(String[]::new)));
        for (Object body : bodies) {
            var refused = notifications.followUpResponse(moderator, order.id(), body);
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of("ORDER_SHIPPED", "PUSH", "through", order.tracking()));
        }
        for (String type : List.of("text/plain", "application/x-www-form-urlencoded")) {
            assertError(api.application().send("POST", NotificationTestApi.followUpPath(order.id()),
                    Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", type),
                    encode(pairs("ORDER_PLACED/SMS"))), 415, "INVALID_REQUEST");
        }
        // The JSON stays otherwise valid: whitespace alone takes it past the 16 KiB request limit.
        String valid = "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\"}]}";
        String oversized = valid.substring(0, valid.length() - 1) + " ".repeat(17 * 1024) + "}";
        assertError(notifications.followUpResponse(moderator, order.id(), oversized), 400, "INVALID_REQUEST");
        // Authorization precedes the body limit: an anonymous oversized post is 401, not 400.
        assertError(notifications.followUpResponse(null, order.id(), oversized), 401, "AUTHENTICATION_REQUIRED");
        guard.assertUnchanged(true);
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09l with no open failure the answer is the current body and nothing is written")
    void noOpenFailureWritesNothing(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var placed = notifications.accountOrder(customer.actor());
        notifications.runOnce(t0());
        var order = new Order(placed.tracking(), notifications.orderId(placed.tracking()));
        var guard = new Guard(order.tracking());
        var current = notifications.messagesResponse(moderator, order.id());

        var answer = notifications.followUpResponse(moderator, order.id(), pairs("ORDER_PLACED/SMS",
                "ORDER_PLACED/EMAIL"));
        NotificationTestApi.messagesBody(answer);
        assertThat(answer.body()).isEqualTo(current.body());
        guard.assertUnchanged(true);

        var acknowledged = refusedSms();
        notifications.followUp(moderator, acknowledged.id(), pairs("ORDER_PLACED/SMS"));
        var guardAcknowledged = new Guard(acknowledged.tracking());
        var before = notifications.messagesResponse(moderator, acknowledged.id());
        var again = notifications.followUpResponse(admin, acknowledged.id(), pairs("ORDER_PLACED/SMS"));
        NotificationTestApi.messagesBody(again);
        assertThat(again.body()).isEqualTo(before.body());
        guardAcknowledged.assertUnchanged(true);
        assertLogsClean(output, order, moderatorPerson.username(), pairs("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL"));
        assertLogsClean(output, acknowledged, admin.username(), pairs("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09n a late Accepted after the follow-up keeps the record; released first, the pair is skipped")
    void aLateAcceptedRacesTheFollowUp(CapturedOutput output) throws Exception {
        var first = interruptedWhileHeld(true);
        var body = notifications.staffMessages(moderator, first.id());
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "SENT");
        var followedUp = message(body, "ORDER_PLACED", "SMS").get("followedUp");
        assertThat(followedUp).as("the record stays visible after the late result").isNotNull();
        assertThat(notifications.storedFollowUp(first.tracking(), "ORDER_PLACED", "SMS").by())
                .isEqualTo(moderatorPerson.id());
        assertThat(notifications.listed(moderator, first.tracking())).isFalse();

        var second = interruptedWhileHeld(false);
        var reversed = notifications.staffMessages(moderator, second.id());
        assertThat(message(reversed, "ORDER_PLACED", "SMS")).containsEntry("status", "SENT")
                .containsEntry("followedUp", null);
        for (var order : List.of(first, second)) {
            assertThat(api.database().single("SELECT count(*) FROM notification_deliveries d JOIN outbox_events e "
                    + "ON e.id = d.outbox_event_id WHERE e.order_id = ? AND d.state IN ('FAILED', 'UNKNOWN')",
                    Long.class, order.id())).as("no failure left").isZero();
        }
        assertLogsClean(output, first, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
        assertLogsClean(output, second, moderatorPerson.username(), pairs("ORDER_PLACED/SMS"));
    }

    // ---- fixtures ----

    record Order(String tracking, UUID id) {}

    /** An account Order with email: {@code ORDER_PLACED/SMS} refused, {@code ORDER_PLACED/EMAIL} sent. */
    private Order refusedSms() throws Exception {
        var customer = notifications.customer(true);
        var placed = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("SMS", REJECT);
        ControlledNotificationProviders.script("EMAIL", ACCEPT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(placed.tracking(), "SMS").state()).isEqualTo("FAILED");
        assertThat(notifications.delivery(placed.tracking(), "EMAIL").state()).isEqualTo("SENT");
        return new Order(placed.tracking(), notifications.orderId(placed.tracking()));
    }

    /** Order F5: a dispatched account Order with email, its five deliveries sent. */
    private Order fivePairOrder() throws Exception {
        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, ready.id());
        notifications.drain();
        assertThat(notifications.deliveryFingerprint(ready.tracking())).hasSize(5);
        return new Order(ready.tracking(), UUID.fromString(ready.id()));
    }

    /**
     * IT-52-09n: a guest Order's SMS is held past its lease and recovered to {@code UNKNOWN}/{@code INTERRUPTED} by a
     * {@code max-attempts=1} second process; the Order is listed. With {@code followUpFirst} M acknowledges while the
     * call is held and the late Accepted follows; otherwise the release comes first and the follow-up skips the pair.
     */
    private Order interruptedWhileHeld(boolean followUpFirst) throws Exception {
        var placed = notifications.guestOrder();
        var order = new Order(placed.tracking(), notifications.orderId(placed.tracking()));
        try (var second = notifications.secondProcess(Map.of("app.notifications.max-attempts", "1"))) {
            ControlledNotificationProviders.reset();          // re-arm the hold: the first race released it
            ControlledNotificationProviders.script("SMS", HOLD);
            var worker = api.application().bean(NotificationWorker.class);
            Instant t0 = t0();
            var held = CompletableFuture.runAsync(() -> worker.runOnce(t0));
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                NotificationTestApi.runOnce(second, notifications.afterLease(t0));
                var recovered = notifications.delivery(order.tracking(), "SMS");
                assertThat(recovered.state()).isEqualTo("UNKNOWN");
                assertThat(recovered.outcome()).isEqualTo("INTERRUPTED");
                assertThat(notifications.listed(moderator, order.tracking())).isTrue();
                if (followUpFirst) {
                    var body = notifications.followUp(moderator, order.id(), pairs("ORDER_PLACED/SMS"));
                    assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "UNCERTAIN");
                    assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
                }
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS));
            }
            assertThat(held).succeedsWithin(Duration.ofSeconds(30));
        }
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).as("the late result wins")
                .isEqualTo("SENT");
        if (!followUpFirst) {
            var answer = notifications.followUpResponse(moderator, order.id(), pairs("ORDER_PLACED/SMS"));
            NotificationTestApi.messagesBody(answer);
        }
        return order;
    }

    /**
     * Row m: the Order side, the money fingerprint, the delivery rows without the follow-up columns and the adapter
     * calls; {@link #assertUnchanged(boolean)} with {@code true} also requires the follow-up columns unchanged.
     */
    private final class Guard {
        private final String tracking;
        private final UUID id;
        private final List<String> orderSide;
        private final List<String> money;
        private final List<String> deliveries;
        private final List<String> withFollowUp;
        private final int calls;

        Guard(String tracking) throws Exception {
            this.tracking = tracking;
            this.id = notifications.orderId(tracking);
            this.orderSide = notifications.orderSide(id);
            this.money = review.moneyFingerprint(id.toString());
            this.deliveries = notifications.deliveryFingerprint(tracking, false);
            this.withFollowUp = notifications.deliveryFingerprint(tracking, true);
            this.calls = ControlledNotificationProviders.calls().size();
        }

        void assertUnchanged() throws Exception { assertUnchanged(false); }

        void assertUnchanged(boolean nothingWritten) throws Exception {
            assertThat(notifications.orderSide(id)).as("Order, version and History").isEqualTo(orderSide);
            assertThat(review.moneyFingerprint(id.toString())).as("money").isEqualTo(money);
            assertThat(notifications.deliveryFingerprint(tracking, false)).as("delivery state and schedule")
                    .isEqualTo(deliveries);
            assertThat(ControlledNotificationProviders.calls()).as("a follow-up never sends").hasSize(calls);
            if (nothingWritten) {
                assertThat(notifications.deliveryFingerprint(tracking, true)).as("no follow-up written")
                        .isEqualTo(withFollowUp);
            }
        }
    }

    // ---- helpers ----

    /** Calls {@code request} between two application-clock reads, rounded to microseconds, into {@code window}. */
    private HttpResponse<String> timed(Instant[] window, Callable<HttpResponse<String>> request) throws Exception {
        Instant before = NotificationTestApi.Window.floor(notifications.applicationNow());
        var response = request.call();
        Instant after = NotificationTestApi.Window.ceiling(notifications.applicationNow());
        window[0] = before;
        window[1] = after;
        return response;
    }

    private long total() throws Exception {
        return ((Number) notifications.affectedPage(moderator, 0).get("totalItems")).longValue();
    }

    private static String withoutRequestId(HttpResponse<String> response) {
        return response.body().replaceAll("\"requestId\":\"[^\"]*\"", "\"requestId\":\"\"");
    }

    /** No Tracking Number, staff username, Order id (either case) or follow-up body in the logs; status lines are. */
    private static void assertLogsClean(CapturedOutput output, Order order, String username, Map<String, Object> body) {
        String logs = output.getAll();
        assertThat(logs).contains("\"message\":\"HTTP response status=");
        assertThat(logs).doesNotContain(order.tracking()).doesNotContain(username)
                .doesNotContain(order.id().toString()).doesNotContain(order.id().toString().toUpperCase(Locale.ROOT))
                .doesNotContain(encode(body));
    }

    /** Both requests released by one latch; the answers in order. */
    private static List<HttpResponse<String>> together(Callable<HttpResponse<String>> first,
                                                       Callable<HttpResponse<String>> second) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (var request : List.of(first, second)) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return request.call();
                }));
            }
            start.countDown();
            var answers = new ArrayList<HttpResponse<String>>();
            for (var future : futures) answers.add(future.get(60, TimeUnit.SECONDS));
            return answers;
        }
    }
}
