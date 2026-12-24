package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationWorker;
import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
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
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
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
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.instant;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 52 IT-52-09 (AC1, AC2; C17 to C26; rows k, p, q and r amended 2026-12-10 after Ticket 41), with R-52-03,
 * R-52-05 and the per-Order statement counts of IT-52-07:
 * {@code POST /api/staff/orders/{orderId}/customer-messages/follow-up} acknowledges only the listed
 * {@code FAILED}/{@code UNKNOWN} {@code (event, channel, occurrence)} triples that are still open, records who and when once,
 * answers {@code 200} with the refreshed per-Order body, and never changes a delivery, the Order or money, and never
 * sends. Row m (nothing else changes) is asserted inside each test by {@link Guard}. Who may post is
 * {@code RouteAccessIT}'s; the lost connection and the failing commit are {@code NotificationFailureRecoveryIT}'s.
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
    private DeliveryOutcomeTestApi outcomes;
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
        outcomes = new DeliveryOutcomeTestApi(dispatch);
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
    @Tag("regression")
    @DisplayName("IT-52-09a/b @cross-03-52 a follow-up records who and when, survives restart, moves no due time")
    void aFollowUpIsRecordedAndPersists(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var waiting = notifications.guestOrder();                   // a second Order whose SMS waits for its retry
        ControlledNotificationProviders.script("SMS", UNAVAILABLE);
        Instant t0 = t0();
        notifications.runOnce(t0);
        var retrying = new Order(waiting.tracking(), notifications.orderId(waiting.tracking()));
        var due = notifications.delivery(retrying.tracking(), "SMS").nextAttemptAt();
        assertThat(due).as("the second Order waits").isNotNull();
        var guard = new Guard(order.tracking());
        var guardRetrying = new Guard(retrying.tracking());
        for (int i = 0; i < 10; i++) {
            for (var read : List.of(order, retrying)) notifications.staffMessages(moderator, read.id());
        }
        long totalBefore = total();
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();

        var window = new Instant[2];
        var answer = timed(window, () -> notifications.followUpResponse(moderator, order.id(),
                triples("ORDER_PLACED/SMS")));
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
        guardRetrying.assertUnchanged(true);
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
        guardRetrying.assertUnchanged(true);
        assertLogsClean(output, order, moderatorPerson.username(), triples("ORDER_PLACED/SMS"));

        // The next pass makes the one due call and none for the followed-up message.
        assertThat(notifications.delivery(retrying.tracking(), "SMS").nextAttemptAt()).isEqualTo(due);
        String key = notifications.delivery(retrying.tracking(), "SMS").dedupeKey();
        var rows = notifications.deliveryFingerprint(order.tracking());
        int calls = ControlledNotificationProviders.calls().size();
        notifications.runOnce(t0.plus(notifications.backoff(1)));
        var all = ControlledNotificationProviders.calls();
        assertThat(all.subList(calls, all.size())).extracting(ControlledNotificationProviders.Call::dedupeKey)
                .as("exactly the one due resend").containsExactly(key);
        assertThat(notifications.deliveryFingerprint(order.tracking())).isEqualTo(rows);
    }

    @Test
    @DisplayName("IT-52-09c a repeat by the same or another staff member is a 200 no-op that keeps the first record")
    void aRepeatKeepsTheFirstRecord(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var first = notifications.followUpResponse(moderator, order.id(), triples("ORDER_PLACED/SMS"));
        NotificationTestApi.messagesBody(first);
        var guard = new Guard(order.tracking());
        var stored = notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS");

        for (var actor : List.of(moderator, admin, moderator)) {
            var repeat = notifications.followUpResponse(actor, order.id(), triples("ORDER_PLACED/SMS"));
            NotificationTestApi.messagesBody(repeat);
            assertThat(repeat.body()).as("same body as the first").isEqualTo(first.body());
        }
        assertThat(notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS")).isEqualTo(stored);
        guard.assertUnchanged(true);
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        assertLogsClean(output, order, moderatorPerson.username(), triples("ORDER_PLACED/SMS"));

        // No open failure: the current body and nothing written.
        var customer = notifications.customer(true);
        var placed = notifications.accountOrder(customer.actor());
        notifications.runOnce(t0());
        var sent = new Order(placed.tracking(), notifications.orderId(placed.tracking()));
        var guardSent = new Guard(sent.tracking());
        var current = notifications.messagesResponse(moderator, sent.id());
        var answer = notifications.followUpResponse(moderator, sent.id(), triples("ORDER_PLACED/SMS",
                "ORDER_PLACED/EMAIL"));
        NotificationTestApi.messagesBody(answer);
        assertThat(answer.body()).as("no open failure").isEqualTo(current.body());
        guardSent.assertUnchanged(true);
        assertLogsClean(output, sent, moderatorPerson.username(), triples("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL"));

        // An unknown or malformed Order id is 404 like the detail.
        for (String id : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            var missing = notifications.followUpResponse(moderator, id, triples("ORDER_PLACED/SMS"));
            assertError(missing, 404, "NOT_FOUND");
            assertOmits(missing, List.of(id));
            assertThat(withoutRequestId(missing)).as("as the detail 404")
                    .isEqualTo(withoutRequestId(checkout.staffDetail(moderator, id)));
        }
        guardSent.assertUnchanged(true);
    }

    @Test
    @DisplayName("IT-52-09d/e/o @cross-40-52 only the named open failures are acknowledged, whatever their times")
    void onlyOpenFailuresAreAcknowledged(CapturedOutput output) throws Exception {
        var order = fivePairOrder();
        notifications.seedOutcome(order.tracking(), "ORDER_PLACED", "SMS", "UNKNOWN", "PROVIDER_UNKNOWN");
        notifications.seedOutcome(order.tracking(), "ORDER_PLACED", "EMAIL", "FAILED", "NO_RECIPIENT");
        notifications.seedOutcome(order.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS", "PENDING", "PROVIDER_UNAVAILABLE");
        notifications.seedOutcome(order.tracking(), "ORDER_OUT_FOR_DELIVERY", "EMAIL", "FAILED", "REJECTED");
        var guard = new Guard(order.tracking());

        // One invalid body with a marker is 400 without the marker, and writes nothing.
        String marker = "zz" + PublicCatalogIT.token().toLowerCase(Locale.ROOT);
        var refused = notifications.followUpResponse(moderator, order.id(),
                "{\"messages\":[{\"event\":\"" + marker + "\",\"channel\":\"SMS\",\"occurrence\":1}]}");
        assertError(refused, 400, "INVALID_REQUEST");
        assertOmits(refused, List.of(marker, order.tracking()));
        guard.assertUnchanged(true);

        var named = triples("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL", "ORDER_CONFIRMED/EMAIL",
                "ORDER_OUT_FOR_DELIVERY/SMS", "ORDER_REJECTED/SMS");
        var body = notifications.followUp(moderator, order.id(), named);

        assertThat(body).containsEntry("totalItems", 5);
        record Row(String event, String channel, String status, String reason, boolean followedUp) {}
        var softly = new SoftAssertions();
        for (var row : List.of(
                new Row("ORDER_PLACED", "SMS", "UNCERTAIN", null, true),            // named, uncertain
                new Row("ORDER_PLACED", "EMAIL", "FAILED", "NO_CONTACT", true),     // named, no contact
                new Row("ORDER_CONFIRMED", "EMAIL", "SENT", null, false),           // named, sent
                new Row("ORDER_OUT_FOR_DELIVERY", "SMS", "PENDING", null, false),   // named, pending
                new Row("ORDER_OUT_FOR_DELIVERY", "EMAIL", "FAILED", "REFUSED", false))) {   // not named
            var item = message(body, row.event(), row.channel());
            String pair = row.event() + "/" + row.channel();
            softly.assertThat(item.get("status")).as("%s status", pair).isEqualTo(row.status());
            softly.assertThat(item.get("reason")).as("%s reason", pair).isEqualTo(row.reason());
            softly.assertThat(item.get("followedUp") != null).as("%s followed up", pair).isEqualTo(row.followedUp());
        }
        softly.assertAll();
        assertThat(notifications.listed(moderator, order.tracking())).as("the unnamed failure stays listed").isTrue();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), named);

        // Naming it later clears the Order.
        var later = notifications.followUp(moderator, order.id(), triples("ORDER_OUT_FOR_DELIVERY/EMAIL"));
        assertThat(message(later, "ORDER_OUT_FOR_DELIVERY", "EMAIL").get("followedUp")).isNotNull();
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), triples("ORDER_OUT_FOR_DELIVERY/EMAIL"));

        // Two failures recorded in one pass: only the named event and channel, not every row of that time.
        var customer = notifications.customer(true);
        var placed = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("SMS", REJECT);
        ControlledNotificationProviders.script("EMAIL", REJECT);
        notifications.runOnce(t0());
        var tied = new Order(placed.tracking(), notifications.orderId(placed.tracking()));
        assertThat(api.database().single("SELECT count(DISTINCT d.updated_at) FROM notification_deliveries d "
                + "JOIN outbox_events e ON e.id = d.outbox_event_id WHERE e.order_id = ?", Long.class, tied.id()))
                .as("both rows carry the same updated_at").isOne();
        var guardTied = new Guard(tied.tracking());

        var one = notifications.followUp(moderator, tied.id(), triples("ORDER_PLACED/SMS"));
        var sms = message(one, "ORDER_PLACED", "SMS");
        var email = message(one, "ORDER_PLACED", "EMAIL");
        assertThat(sms.get("followedUp")).isNotNull();
        assertThat(email).containsEntry("followedUp", null).containsEntry("updatedAt", sms.get("updatedAt"));
        assertThat(notifications.listed(moderator, tied.tracking())).isTrue();
        guardTied.assertUnchanged();
        assertLogsClean(output, tied, moderatorPerson.username(), triples("ORDER_PLACED/SMS"));
    }

    @Test
    @DisplayName("IT-52-09f two staff acknowledging together both get 200 and one record")
    void twoStaffAcknowledgeTogether(CapturedOutput output) throws Exception {
        var order = refusedSms();
        var guard = new Guard(order.tracking());

        var answers = together(() -> notifications.followUpResponse(moderator, order.id(), triples("ORDER_PLACED/SMS")),
                () -> notifications.followUpResponse(admin, order.id(), triples("ORDER_PLACED/SMS")));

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
        assertLogsClean(output, order, moderatorPerson.username(), triples("ORDER_PLACED/SMS"));
        assertLogsClean(output, order, admin.username(), triples("ORDER_PLACED/SMS"));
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
        assertLogsClean(output, first, moderatorPerson.username(), triples("ORDER_PLACED/SMS"));
        assertLogsClean(output, second, moderatorPerson.username(), triples("ORDER_PLACED/SMS"));
    }

    @Test
    @Tag("regression")
    @DisplayName("IT-52-09p/q R-52-05 @cross-41-52 each new attempt is a new notice; follow-ups change only messages")
    void occurrenceOneLeavesOccurrenceTwoOpen(CapturedOutput output) throws Exception {
        String note = "R52 gate locked, neighbour away";
        String staffNote = "R52 assignee left; parcel back";
        var d = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = api.actor("CUSTOMER");
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, d);
        String id = ready.id();
        var order = new Order(ready.tracking(), UUID.fromString(id));
        notifications.drain();
        dispatch.pickedUp(d, id);

        // (1) D's failed attempt; its notice uncertain; M follows it up; the Order stays in Failed delivery.
        command(id, () -> outcomes.failed(d.session(), id, review.version(id), note));
        notifications.drain();
        notifications.seedOutcome(order.tracking(), FAILED_ATTEMPT, "SMS", "UNKNOWN", "PROVIDER_UNKNOWN");
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        followUpKeepingTheOrder(order, FAILED_ATTEMPT + "/SMS#1");
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        assertThat(inStatusTab("FAILED_DELIVERY", order.tracking())).as("still in Failed delivery").isTrue();

        // (2) A's retry to D2 writes Out for delivery #2 itself; its notice refused; M only reads.
        command(id, () -> outcomes.retry(admin, id, review.version(id), d2.id()));
        notifications.drain();
        notifications.assertEventTimesAdvance(order.tracking());
        notifications.seedOutcome(order.tracking(), OUT, 2, "SMS", "FAILED", "REJECTED");
        var read = staffRead(id, note, staffNote);
        assertThat(message(read, OUT, "SMS", 2)).containsEntry("followedUp", null);
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        assertThat(inStatusTab("FAILED_DELIVERY", order.tracking())).isFalse();

        // (3) Following up occurrence 1 leaves occurrence 2 open.
        notifications.seedOutcome(order.tracking(), OUT, 1, "SMS", "FAILED", "REJECTED");
        var guard = new Guard(order.tracking());
        var body = notifications.followUp(moderator, order.id(), triples(OUT + "/SMS#1"));
        assertThat(message(body, OUT, "SMS", 1).get("followedUp")).isNotNull();
        assertThat(message(body, OUT, "SMS", 2)).containsEntry("followedUp", null).containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED");
        assertThat(message(body, FAILED_ATTEMPT, "EMAIL")).containsEntry("status", "SENT");
        assertThat(notifications.storedFollowUp(order.tracking(), OUT, 2, "SMS"))
                .isEqualTo(new NotificationTestApi.FollowUp(null, null));
        assertThat(NotificationTestApi.openTriples(body)).containsExactly(OUT + "/SMS#2");
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        guard.assertUnchanged();

        followUpKeepingTheOrder(order, OUT + "/SMS#2");
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        var recorded = List.of(notifications.storedFollowUp(order.tracking(), OUT, 1, "SMS"),
                notifications.storedFollowUp(order.tracking(), OUT, 2, "SMS"));

        var noOp = new Guard(order.tracking());
        var current = notifications.messagesResponse(moderator, order.id());
        var skipped = notifications.followUpResponse(moderator, order.id(), triples(OUT + "/SMS#3"));
        NotificationTestApi.messagesBody(skipped);
        assertThat(skipped.body()).as("occurrence 3 is not written yet").isEqualTo(current.body());
        noOp.assertUnchanged(true);
        assertError(outcomes.staffFailed(admin, id, review.version(id), DeliveryOutcomeTestApi.NOTE), 409,
                "STALE_UPDATE");

        // (4) D2 demoted; A records a staff failed attempt (#2, a new open notice); M follows it up.
        dispatch.changeRole(admin, d2.id(), "CUSTOMER");
        try {
            command(id, () -> outcomes.staffFailed(admin, id, review.version(id), staffNote));
            notifications.drain();
            notifications.seedOutcome(order.tracking(), FAILED_ATTEMPT, 2, "SMS", "FAILED", "REJECTED");
            read = staffRead(id, note, staffNote);
            assertThat(message(read, FAILED_ATTEMPT, "SMS", 1).get("followedUp")).isNotNull();
            assertThat(message(read, FAILED_ATTEMPT, "SMS", 2)).as("#1's record does not carry over")
                    .containsEntry("followedUp", null).containsEntry("status", "FAILED");
            assertThat(notifications.listed(moderator, order.tracking())).isTrue();
            assertThat(inStatusTab("FAILED_DELIVERY", order.tracking())).isTrue();
            followUpKeepingTheOrder(order, FAILED_ATTEMPT + "/SMS#2");
        } finally {
            dispatch.changeRole(admin, d2.id(), "DELIVERY_PERSON");
        }

        // (5) A third attempt is a new open notice again; earlier records stay.
        command(id, () -> outcomes.retry(admin, id, review.version(id), d.id()));
        notifications.drain();
        notifications.assertEventTimesAdvance(order.tracking());
        assertThat(notifications.eventCount(order.tracking(), OUT)).isEqualTo(3);
        assertThat(notifications.eventCount(order.tracking(), FAILED_ATTEMPT)).isEqualTo(2);
        notifications.seedOutcome(order.tracking(), OUT, 3, "SMS", "FAILED", "REJECTED");
        var reread = staffRead(id, note, staffNote);
        assertThat(message(reread, OUT, "SMS", 3)).containsEntry("followedUp", null).containsEntry("status", "FAILED");
        assertThat(NotificationTestApi.openTriples(reread)).containsExactly(OUT + "/SMS#3");
        assertThat(List.of(notifications.storedFollowUp(order.tracking(), OUT, 1, "SMS"),
                notifications.storedFollowUp(order.tracking(), OUT, 2, "SMS"))).as("earlier records stay")
                .isEqualTo(recorded);
        assertThat(notifications.listed(moderator, order.tracking())).as("listed again").isTrue();

        // (6) D records the third failure and A the return.
        command(id, () -> outcomes.failed(d.session(), id, review.version(id), note));
        command(id, () -> outcomes.returned(admin, id, review.version(id)));
        notifications.drain();
        notifications.assertEventTimesAdvance(order.tracking());
        notifications.seedOutcome(order.tracking(), "ORDER_RETURNED", "SMS", "FAILED", "LOCAL_FAILURE");
        notifications.seedOutcome(order.tracking(), "ORDER_RETURNED", "EMAIL", "FAILED", "NO_RECIPIENT");
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        followUpKeepingTheOrder(order, OUT + "/SMS#3", "ORDER_RETURNED/SMS", "ORDER_RETURNED/EMAIL");
        assertThat(NotificationTestApi.openTriples(staffRead(id, note, staffNote))).isEmpty();
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        assertThat(orderStatus(id)).isEqualTo("RETURNED");
        assertThat(inStatusTab("FAILED_DELIVERY", order.tracking())).isFalse();
        assertThat(outcomes.statusNotes(id)).containsExactly(note, staffNote, note);

        // (7) A second Order goes Delivered; its refused notices are followed up.
        var delivered = outcomes.outOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, d);
        assertThat(dispatch.deliveryItems(d.session(), DispatchTestApi.OUT)).allSatisfy(item ->
                assertThat(item.keySet()).doesNotContain("occurrence", "followedUp", "channel", "attempts", "reason"));
        command(delivered.id(), () -> outcomes.delivered(d.session(), delivered.id(), review.version(delivered.id())));
        notifications.drain();
        notifications.seedOutcome(delivered.tracking(), "ORDER_DELIVERED", "SMS", "FAILED", "REJECTED");
        notifications.seedOutcome(delivered.tracking(), "ORDER_DELIVERED", "EMAIL", "FAILED", "REJECTED");
        var second = new Order(delivered.tracking(), UUID.fromString(delivered.id()));
        assertThat(notifications.listed(moderator, second.tracking())).isTrue();
        followUpKeepingTheOrder(second, "ORDER_DELIVERED/SMS", "ORDER_DELIVERED/EMAIL");
        assertThat(NotificationTestApi.openTriples(staffRead(delivered.id()))).isEmpty();
        assertThat(notifications.listed(moderator, second.tracking())).isFalse();
        assertThat(orderStatus(delivered.id())).isEqualTo("DELIVERED");
        assertLogsClean(output, order, moderatorPerson.username(), triples(OUT + "/SMS#2"));
        assertLogsClean(output, second, moderatorPerson.username(),
                triples("ORDER_DELIVERED/SMS", "ORDER_DELIVERED/EMAIL"));
    }

    @Test
    @DisplayName("IT-52-09s two same-type events with equal created_at are numbered by id in the read and the UPDATE")
    void equalEventTimesAreNumberedById(CapturedOutput output) throws Exception {
        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, ready.id());
        outcomes.markFailed(assignee, ready.id(), DeliveryOutcomeTestApi.NOTE);
        outcomes.retried(moderator, ready.id(), assignee);
        notifications.drain();
        var order = new Order(ready.tracking(), UUID.fromString(ready.id()));
        assertThat(notifications.eventCount(order.tracking(), OUT)).isEqualTo(2);
        assertThat(api.database().update("UPDATE outbox_events SET created_at = (SELECT min(created_at) FROM "
                + "outbox_events WHERE order_id = ? AND event_type = ?) WHERE order_id = ? AND event_type = ?",
                order.id(), OUT, order.id(), OUT)).as("both events share one created_at").isEqualTo(2);
        var ids = api.database().query("SELECT id FROM outbox_events WHERE order_id = ? AND event_type = ? "
                + "ORDER BY id", row -> row.getObject(1, UUID.class), order.id(), OUT);
        assertThat(ids).hasSize(2);
        // Distinct updated_at values tell the two rows apart in the read: lower id = occurrence 1.
        var lowerAt = t0().minus(Duration.ofHours(3)).truncatedTo(ChronoUnit.MICROS);
        var higherAt = t0().minus(Duration.ofHours(2)).truncatedTo(ChronoUnit.MICROS);
        var ats = List.of(lowerAt, higherAt);
        for (int i = 0; i < 2; i++) {
            assertThat(api.database().update("UPDATE notification_deliveries SET state = 'FAILED', "
                    + "outcome = 'REJECTED', updated_at = CAST(? AS timestamptz) WHERE outbox_event_id = ? "
                    + "AND channel = 'SMS' AND state = 'SENT'",
                    OffsetDateTime.ofInstant(ats.get(i), ZoneOffset.UTC), ids.get(i))).isOne();
        }
        var guard = new Guard(order.tracking());

        var read = notifications.staffMessages(moderator, order.id());
        assertThat(instant(message(read, OUT, "SMS", 1).get("updatedAt"))).as("lower id is occurrence 1")
                .isEqualTo(lowerAt);
        assertThat(instant(message(read, OUT, "SMS", 2).get("updatedAt"))).isEqualTo(higherAt);

        var body = notifications.followUp(moderator, order.id(), triples(OUT + "/SMS#1"));
        assertThat(message(body, OUT, "SMS", 1).get("followedUp")).isNotNull();
        assertThat(message(body, OUT, "SMS", 2)).containsEntry("followedUp", null);
        assertThat(followedUpCount(ids.get(0))).as("the lower-id event's delivery").isOne();
        assertThat(followedUpCount(ids.get(1))).as("the higher-id event's delivery").isZero();
        assertThat(NotificationTestApi.openTriples(body)).containsExactly(OUT + "/SMS#2");
        guard.assertUnchanged();
        assertLogsClean(output, order, moderatorPerson.username(), triples(OUT + "/SMS#1"));
    }

    @Test
    @Tag("performance")
    @DisplayName("IT-52-09r/07 the largest Order takes two follow-ups; reads and follow-ups cost a fixed number")
    void theLargestOrderTakesTwoRequests(CapturedOutput output) throws Exception {
        var guest = notifications.guestOrder();
        notifications.drain();
        var small = new Order(guest.tracking(), notifications.orderId(guest.tracking()));
        var staff = dispatch.person("MODERATOR");
        String username = staff.username() + "x".repeat(20 - staff.username().length());   // the longest "by"
        assertThat(api.database().update("UPDATE users SET username = ? WHERE id = ?", username, staff.id())).isOne();
        statements("warm-up", () -> notifications.messagesResponse(staff.session(), small.id()));
        long single = statements("messages of 1", () -> notifications.messagesResponse(staff.session(), small.id()));

        var assignee = dispatch.deliveryPerson();
        var ready = notifications.largestOrder(moderator, dispatch, outcomes, api.actor("CUSTOMER"), assignee);
        var order = new Order(ready.tracking(), UUID.fromString(ready.id()));
        assertThat(notifications.seedAllOutcomes(order.tracking(), "FAILED", "REJECTED"))
                .isEqualTo(NotificationTestApi.MAX_READ_ITEMS);
        var open = NotificationTestApi.openTriples(notifications.staffMessages(staff.session(), order.id()));
        assertThat(open).hasSize(NotificationTestApi.MAX_READ_ITEMS);
        long read = statements("messages of the largest Order", () -> notifications.messagesResponse(staff.session(),
                order.id()));
        assertThat(read).as("a read of 1 message costs what a read of 397 costs").isEqualTo(single);
        notifications.seedOutcome(small.tracking(), "ORDER_PLACED", "SMS", "FAILED", "REJECTED");
        var guardSmall = new Guard(small.tracking());
        long one = statements("follow-up of 1", () -> notifications.followUpResponse(staff.session(), small.id(),
                triples("ORDER_PLACED/SMS")));
        assertThat(one).as("a follow-up of 1 costs a read plus one").isEqualTo(read + 1);
        guardSmall.assertUnchanged();
        var guard = new Guard(order.tracking());
        var first = new ArrayList<>(open.subList(0, 200));
        java.util.Collections.reverse(first);
        var firstBody = triples(first);
        int firstBytes = encode(firstBody).getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
        System.out.println("IT-52-09r first follow-up body bytes=" + firstBytes);
        assertThat(firstBytes).isLessThanOrEqualTo(16 * 1024);

        var statistics = statistics();
        statistics.clear();
        var firstResponse = notifications.followUpResponse(staff.session(), order.id(), firstBody);
        assertThat(statistics.getPrepareStatementCount() - one).as("a follow-up of 200 costs 199 more").isEqualTo(199);
        var afterFirst = NotificationTestApi.messagesBody(firstResponse);
        var records = new java.util.HashSet<Object>();
        for (String triple : open.subList(0, 200)) {
            var parts = triple.split("[/#]");
            var followedUp = message(afterFirst, parts[0], parts[1], Integer.parseInt(parts[2])).get("followedUp");
            assertThat(followedUp).as(triple).isNotNull();
            records.add(followedUp);
        }
        assertThat(records).as("one by/at").hasSize(1);
        assertThat(NotificationTestApi.openTriples(afterFirst)).containsExactlyElementsOf(open.subList(200, 397));
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();

        var lastResponse = notifications.followUpResponse(staff.session(), order.id(), triples(open.subList(200, 397)));
        var afterSecond = NotificationTestApi.messagesBody(lastResponse);
        assertThat(NotificationTestApi.openTriples(afterSecond)).isEmpty();
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        assertThat(statements("messages of the largest Order, all followed up", () ->
                notifications.messagesResponse(moderator, order.id()))).as("followed-up messages cost no more")
                .isEqualTo(single);
        var response = notifications.messagesResponse(moderator, order.id());
        assertThat(items(NotificationTestApi.messagesBody(response), "items"))
                .hasSize(NotificationTestApi.MAX_READ_ITEMS).allSatisfy(item ->
                        assertThat(object(item.get("followedUp"))).containsEntry("by", username));
        int readBytes = response.body().getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
        System.out.println("IT-52-09r read body bytes=" + readBytes);
        assertThat(readBytes).isLessThanOrEqualTo(256 * 1024);
        guard.assertUnchanged();
        assertLogsClean(output, order, username, firstBody);
    }

    // ---- fixtures ----

    record Order(String tracking, UUID id) {}

    private static final String OUT = "ORDER_OUT_FOR_DELIVERY";
    private static final String FAILED_ATTEMPT = "ORDER_DELIVERY_FAILED";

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
                    var body = notifications.followUp(moderator, order.id(), triples("ORDER_PLACED/SMS"));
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
            var answer = notifications.followUpResponse(moderator, order.id(), triples("ORDER_PLACED/SMS"));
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

    /** A Ticket 41 command answers {@code 200} and raises {@code version} by one. */
    private void command(String id, Callable<HttpResponse<String>> command) throws Exception {
        long version = review.version(id);
        assertThat(command.call().statusCode()).isEqualTo(200);
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    /**
     * A follow-up of these triples records each one and changes nothing else: no version, History, note, assignment or
     * status; its answer carries no note.
     */
    private void followUpKeepingTheOrder(Order order, String... names) throws Exception {
        String id = order.id().toString();
        var guard = new Guard(order.tracking());
        long version = review.version(id);
        var history = outcomes.statusEvents(id);
        var notes = outcomes.statusNotes(id);
        var assignments = dispatch.assignmentRows(id);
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
        guard.assertUnchanged();
    }

    private Map<String, Object> staffRead(String id, String... notes) throws Exception {
        var response = notifications.messagesResponse(moderator, id);
        assertOmits(response, List.of(notes));
        return NotificationTestApi.messagesBody(response);
    }

    /** Delivered and Returned have no staff queue tab; the stored status is read instead. */
    private String orderStatus(String id) throws Exception {
        return api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, id);
    }

    private boolean inStatusTab(String status, String tracking) throws Exception {
        return NotificationTestApi.findAffected(page -> StaffOrderIT.queue(checkout.staffQueue(moderator,
                "?status=" + status + "&page=" + page)), tracking).isPresent();
    }

    /** The running application's statement counter; looked up each time, because a test here restarts it. */
    private Statistics statistics() {
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        return statistics;
    }

    /** The prepared statements of one per-Order request, which must answer {@code 200}. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        var statistics = statistics();
        statistics.clear();
        var response = request.call();
        long count = statistics.getPrepareStatementCount();
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        assertThat(count).as("%s: statements are counted by Hibernate Statistics", label).isPositive();
        return count;
    }

    /** Calls {@code request} between two application-clock reads, rounded to microseconds, into {@code window}. */
    private HttpResponse<String> timed(Instant[] window, Callable<HttpResponse<String>> request) throws Exception {
        Instant before = NotificationTestApi.Window.floor(notifications.applicationNow());
        var response = request.call();
        Instant after = NotificationTestApi.Window.ceiling(notifications.applicationNow());
        window[0] = before;
        window[1] = after;
        return response;
    }

    private long followedUpCount(UUID eventId) throws Exception {
        return api.database().single("SELECT count(*) FROM notification_deliveries WHERE outbox_event_id = ? "
                + "AND channel = 'SMS' AND followed_up_at IS NOT NULL", Long.class, eventId);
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
