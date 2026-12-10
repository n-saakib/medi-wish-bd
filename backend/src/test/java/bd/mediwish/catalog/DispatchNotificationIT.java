package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationSignals;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/**
 * Ticket 40 IT-40-09 (K20, K15's outbox failure; AC3) on real PostgreSQL, worker off: the pickup writes exactly one
 * {@code ORDER_OUT_FOR_DELIVERY} outbox row in its own transaction, at its audit instant, and nothing else here
 * does; Ticket 26's worker sends it on the {@code ORDER_PLACED} channels with the implementation plan section 9 texts
 * (Tracking Number and cash amount only), never to a DeliveryPerson; a failing outbox insert rolls the pickup back;
 * the pending row counts in Ticket 53's backlog signal while the public probes stay minimal; a failed send leaves the
 * pickup committed; a restart delivers the pending rows once. Each case drains the placement notices first.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-40-09 pickup notice (@cross-26-40, @cross-53-40)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchNotificationIT {
    private static final String TYPE = "ORDER_OUT_FOR_DELIVERY";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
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

    // IT-40-09: one intent at pickup, exact texts on SMS and email, none at ready or reassignment
    @Test
    void thePickupWritesOneIntentSentWithTheExactTexts() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = dispatch.readyOrder(PLAIN, customer.actor(), moderator, d1);
        assertThat(dispatch.outForDeliveryEvents(order.id())).as("none at ready").isZero();
        assertThat(dispatch.assignment(moderator, order.id(), review.version(order.id()), d2.id()).statusCode())
                .isEqualTo(200);
        assertThat(dispatch.outForDeliveryEvents(order.id())).as("none at reassignment").isZero();
        notifications.drain();
        ControlledNotificationProviders.reset();

        dispatch.pickedUp(d2, order.id());
        assertThat(dispatch.outForDeliveryEvents(order.id())).isOne();
        var created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, order.id(), TYPE).toInstant();
        assertThat(created).as("the audit instant").isEqualTo(dispatch.dispatchedAt(order.id()))
                .isEqualTo(dispatch.statusRow(order.id(), OUT).at());

        notifications.runOnce(t0());
        String total = total(order.id());
        var sms = notifications.delivery(order.tracking(), TYPE, "SMS");
        var email = notifications.delivery(order.tracking(), TYPE, "EMAIL");
        assertThat(List.of(sms.state(), email.state())).containsOnly("SENT");
        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(mobile(order.id()));
            assertThat(call.text()).isEqualTo("Medi Wish: your order " + order.tracking()
                    + " is out for delivery. Please keep Tk " + total + " ready in cash.");
        });
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(customer.email());
            assertThat(call.subject()).isEqualTo("Your Medi Wish order " + order.tracking() + " is out for delivery");
            assertThat(call.text()).isEqualTo("Medi Wish: your order " + order.tracking() + " is out for delivery."
                    + "\n\nTracking Number: " + order.tracking() + "\nCash to pay on delivery: Tk " + total);
        });
        var people = List.of(d1, d2);
        for (var person : people) {
            var contacts = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> java.util.Arrays.asList(row.getString(1), row.getString(2)), person.id()).getFirst();
            assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> contacts.contains(call.recipient())
                    || call.text().contains(person.username()));
        }
    }

    // IT-40-09: channels as ORDER_PLACED
    @Test
    void aCustomerWithoutEmailAndAGuestGetSmsOnly() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var noEmail = dispatch.readyOrder(PLAIN, notifications.customer(false).actor(), moderator, d1);
        var guest = dispatch.readyOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        for (var order : List.of(noEmail, guest)) dispatch.pickedUp(d1, order.id());
        notifications.runOnce(t0());
        for (var order : List.of(noEmail, guest)) {
            assertThat(NotificationTestApi.deliveries(api.database(), order.tracking(), TYPE))
                    .extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS");
        }
    }

    // IT-40-09: refused, gated and replayed pickups write no intent
    @Test
    void refusedGatedAndReplayedPickupsWriteNoIntent() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var gated = dispatch.readyOrder(FLAGGED, null, moderator, d1);
        var plain = dispatch.readyOrder(PLAIN, null, moderator, d1);
        assertError(dispatch.pickup(d1.session(), gated.id(), review.version(gated.id())), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d2.session(), plain.id(), review.version(plain.id())), 404, "NOT_FOUND");
        assertError(dispatch.pickup(d1.session(), plain.id(), review.version(plain.id()) + 1), 409, "STALE_UPDATE");
        assertThat(List.of(dispatch.outForDeliveryEvents(gated.id()), dispatch.outForDeliveryEvents(plain.id())))
                .containsOnly(0L);
        dispatch.pickedUp(d1, plain.id());
        assertError(dispatch.pickup(d1.session(), plain.id(), review.version(plain.id())), 409, "STALE_UPDATE");
        assertThat(dispatch.outForDeliveryEvents(plain.id())).as("one notice per pickup").isOne();

        // Ticket 41 (OD1): a retry repeats the notice, so uk_outbox_events_order no longer covers this type; the
        // database keeps the once-per-Order rule for ORDER_PLACED, and the replay above wrote no second row.
        var duplicate = catchThrowableOfType(SQLException.class, () -> api.database().update(
                "INSERT INTO outbox_events (id, event_type, order_id, created_at) VALUES (?, ?, ?::uuid, now())",
                UUID.randomUUID(), "ORDER_PLACED", plain.id()));
        assertThat((Throwable) duplicate).isNotNull();
        assertThat(duplicate.getSQLState()).isEqualTo("23505");
        assertThat(duplicate.getMessage()).contains("uk_outbox_events_order");
    }

    // IT-40-09: no pickup without its notice (K15)
    @Test
    void aFailingOutboxInsertRollsThePickupBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = dispatch.readyOrder(PLAIN, null, moderator, d1);
        long version = review.version(order.id());
        var before = dispatch.written(order.id());
        try (var ignored = notifications.withFailingTrigger("outbox_events")) {
            assertError(dispatch.pickup(d1.session(), order.id(), version), 500, "INTERNAL_ERROR");
        }
        assertThat(dispatch.written(order.id())).as("nothing written").isEqualTo(before);
        assertThat(review.detail(moderator, order.id())).containsEntry("status", READY);
        assertThat(review.statusChanges(order.id())).doesNotContain("READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
        dispatch.pickedUp(d1, order.id());
        assertThat(dispatch.outForDeliveryEvents(order.id())).isOne();
    }

    // IT-40-09: Ticket 53's backlog signal and the public probes (@cross-53-40)
    @Test
    void aPendingIntentCountsInTheBacklogAndTheProbesStayMinimal() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = dispatch.readyOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        dispatch.pickedUp(d1, order.id());
        Instant created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, order.id(), TYPE).toInstant();
        Instant now = created.plus(Duration.ofMinutes(30));
        var backlog = api.application().bean(NotificationSignals.class).backlog(now, now);
        assertThat(backlog.queued()).as("the unfanned intent is queued work").isEqualTo(Duration.between(created, now));
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
        notifications.runOnce(t0());
        assertThat(api.application().bean(NotificationSignals.class).backlog(t0(), t0()).queued())
                .as("fanned out").isNull();
    }

    // IT-40-09: a failed send leaves the pickup committed; a restart delivers pending rows once
    @Test
    void aFailedSendKeepsThePickupAndARestartDeliversOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var failed = dispatch.readyOrder(PLAIN, null, moderator, d1);
        var pending = dispatch.readyOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();

        dispatch.pickedUp(d1, failed.id());
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(failed.tracking(), TYPE, "SMS").state()).isEqualTo("FAILED");
        assertThat(review.detail(moderator, failed.id())).containsEntry("status", OUT);

        ControlledNotificationProviders.reset();
        dispatch.pickedUp(d1, pending.id());
        api.restart(TODAY);
        assertThat(NotificationTestApi.deliveries(api.database(), pending.tracking(), TYPE)).isEmpty();
        notifications.runOnce(t0());
        var delivery = notifications.delivery(pending.tracking(), TYPE, "SMS");
        assertThat(delivery.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).hasSize(1);
        notifications.runOnce(t0());
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("once").hasSize(1);
    }

    private String total(String orderId) throws SQLException {
        return api.database().single("SELECT original_total::text FROM orders WHERE id = ?::uuid", String.class,
                orderId);
    }

    private String mobile(String orderId) throws SQLException {
        return api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class, orderId);
    }
}
