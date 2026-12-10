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
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-09 (AC4; D14, D15, OD1) on real PostgreSQL, worker off: every accepted outcome command (delivered,
 * assignee and staff failed, retry, returned) writes one outbox row in its transaction at its audit instant; the
 * worker sends it on the {@code ORDER_PLACED} channels with the section 9 texts (Tracking Number only; a retry repeats
 * Ticket 40's pickup notice with the cash amount), never to a DeliveryPerson and never with the note; a second failure
 * is a second {@code ORDER_DELIVERY_FAILED}; refused, replayed and rolled-back commands write no row; a failed send
 * leaves the outcome committed; pending rows count in Ticket 53's backlog and the public probes stay minimal.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-41-09 outcome notices (@cross-26-41, @cross-53-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeNotificationIT {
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
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-41-09: the whole path, exact texts per event, SMS and email for an account with email
    @Test
    void everyOutcomeWritesOneIntentSentWithTheExactTexts() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = outcomes.outOrder(PLAIN, customer.actor(), moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        String tn = order.tracking();
        String total = total(order.id());

        outcomes.markFailed(d1, order.id(), NOTE);
        assertCreatedAtAudit(order.id(), "ORDER_DELIVERY_FAILED");
        outcomes.retried(moderator, order.id(), d2);
        outcomes.markFailed(d2, order.id(), "Second note: gate locked.");
        StaffOrderIT.detail(outcomes.returned(admin, order.id(), review.version(order.id())));
        assertThat(outcomes.events(order.id(), "ORDER_DELIVERY_FAILED")).isEqualTo(2);
        assertThat(outcomes.events(order.id(), "ORDER_OUT_FOR_DELIVERY")).isEqualTo(2);
        assertThat(outcomes.events(order.id(), "ORDER_RETURNED")).isOne();
        assertCreatedAtAudit(order.id(), "ORDER_RETURNED");
        notifications.runOnce(t0());

        String failedText = "Medi Wish: we could not deliver your order " + tn
                + ". Our team will contact you about the next step.";
        expect(tn, "ORDER_DELIVERY_FAILED", 2, failedText, "We could not deliver your Medi Wish order " + tn,
                failedText, customer);
        String returnedText = "Medi Wish: your order " + tn + " was not delivered and has come back to our store.";
        expect(tn, "ORDER_RETURNED", 1, returnedText, "Your Medi Wish order " + tn + " was not delivered", returnedText,
                customer);
        // The retry repeats Ticket 40's pickup notice unchanged, with the cash amount.
        var retryNotice = notifications.eventDeliveries(tn, "ORDER_OUT_FOR_DELIVERY").getLast();
        assertThat(retryNotice).extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS", "EMAIL");
        assertThat(ControlledNotificationProviders.calls(retryNotice.getFirst().dedupeKey())).singleElement()
                .satisfies(call -> assertThat(call.text()).isEqualTo("Medi Wish: your order " + tn
                        + " is out for delivery. Please keep Tk " + total + " ready in cash."));
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains("Nobody")
                || call.text().contains("gate locked") || call.text().toLowerCase().contains("refund"));
        for (var person : List.of(d1, d2)) {
            var contacts = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> Arrays.asList(row.getString(1), row.getString(2)), person.id()).getFirst();
            assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> contacts.contains(call.recipient())
                    || call.text().contains(person.username()));
        }

        var delivered = outcomes.outOrder(PLAIN, customer.actor(), moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        assertCreatedAtAudit(delivered.id(), "ORDER_DELIVERED");
        notifications.runOnce(t0());
        String deliveredText = "Medi Wish: your order " + delivered.tracking()
                + " has been delivered. Thank you for shopping with us.";
        expect(delivered.tracking(), "ORDER_DELIVERED", 1, deliveredText,
                "Your Medi Wish order " + delivered.tracking() + " has been delivered", deliveredText, customer);
    }

    // IT-41-09: the staff failed attempt notifies as the assignee's does; guests and accounts without email get SMS
    @Test
    void aStaffFailedAttemptAndGuestOrdersUseTheOrderPlacedChannels() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d3 = dispatch.deliveryPerson();
        var guest = outcomes.outOrder(PLAIN, null, moderator, d1);
        var noEmail = outcomes.outOrder(PLAIN, notifications.customer(false).actor(), moderator, d3);
        notifications.drain();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), guest.id(), review.version(guest.id())));
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        StaffOrderIT.detail(outcomes.staffFailed(moderator, noEmail.id(), review.version(noEmail.id()), NOTE));
        assertThat(outcomes.events(noEmail.id(), "ORDER_DELIVERY_FAILED")).isOne();
        notifications.runOnce(t0());
        assertThat(NotificationTestApi.deliveries(api.database(), guest.tracking(), "ORDER_DELIVERED"))
                .extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS");
        assertThat(NotificationTestApi.deliveries(api.database(), noEmail.tracking(), "ORDER_DELIVERY_FAILED"))
                .extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS");
        dispatch.accountState(d3.id(), "ACTIVE");
    }

    // IT-41-09: refused, replayed and rolled-back commands write no row
    @Test
    void refusedReplayedAndRolledBackOutcomesWriteNoIntent() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(PLAIN, null, moderator, d1);
        long version = review.version(order.id());
        assertError(outcomes.delivered(d2.session(), order.id(), version), 404, "NOT_FOUND");
        assertError(outcomes.delivered(d1.session(), order.id(), version + 1), 409, "STALE_UPDATE");
        assertError(outcomes.staffFailed(moderator, order.id(), version, NOTE), 409, "STALE_UPDATE");
        try (var ignored = notifications.withFailingTrigger("outbox_events")) {
            assertError(outcomes.delivered(d1.session(), order.id(), version), 500, "INTERNAL_ERROR");
        }
        assertThat(review.outboxEvents(order.id())).doesNotContain("ORDER_DELIVERED", "ORDER_DELIVERY_FAILED");
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), order.id(), version));
        assertError(outcomes.delivered(d1.session(), order.id(), version), 409, "STALE_UPDATE");
        assertThat(outcomes.events(order.id(), "ORDER_DELIVERED")).as("one per accepted command").isOne();

        var failed = outcomes.failedOrder(PLAIN, null, moderator, d1);
        long fv = review.version(failed.id());
        try (var ignored = notifications.withFailingTrigger("outbox_events")) {
            assertError(outcomes.returned(moderator, failed.id(), fv), 500, "INTERNAL_ERROR");
            assertError(outcomes.retry(moderator, failed.id(), fv, d2.id()), 500, "INTERNAL_ERROR");
        }
        assertThat(outcomes.events(failed.id(), "ORDER_RETURNED")).isZero();
        assertThat(outcomes.events(failed.id(), "ORDER_OUT_FOR_DELIVERY")).isOne();
        assertThat(review.detail(moderator, failed.id())).containsEntry("status", DeliveryOutcomeTestApi.FAILED);
    }

    // IT-41-09: a failed send keeps the outcome; the backlog signal and the probes; a restart delivers once
    @Test
    void aFailedSendKeepsTheOutcomeAndPendingRowsCountInTheBacklog() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var rejected = outcomes.outOrder(PLAIN, null, moderator, d1);
        var pending = outcomes.outOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();

        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), rejected.id(),
                review.version(rejected.id())));
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(rejected.tracking(), "ORDER_DELIVERED", "SMS").state()).isEqualTo("FAILED");
        assertThat(review.detail(moderator, rejected.id())).containsEntry("status", DeliveryOutcomeTestApi.DELIVERED);

        ControlledNotificationProviders.reset();
        outcomes.markFailed(d1, pending.id(), NOTE);
        Instant created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = 'ORDER_DELIVERY_FAILED'", OffsetDateTime.class, pending.id()).toInstant();
        Instant now = created.plus(Duration.ofMinutes(30));
        assertThat(api.application().bean(NotificationSignals.class).backlog(now, now).queued())
                .isEqualTo(Duration.between(created, now));
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
        api.restart(TODAY);
        notifications.runOnce(t0());
        var delivery = notifications.delivery(pending.tracking(), "ORDER_DELIVERY_FAILED", "SMS");
        assertThat(delivery.state()).isEqualTo("SENT");
        notifications.runOnce(t0());
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("once").hasSize(1);
    }

    /** Each {@code type} event was sent on SMS and email with exactly these texts to the customer. */
    private void expect(String tracking, String type, int events, String sms, String subject, String body,
                        NotificationTestApi.Customer customer) throws SQLException {
        String mobile = api.database().single("SELECT mobile FROM orders WHERE tracking_number = ?", String.class,
                tracking);
        var grouped = notifications.eventDeliveries(tracking, type);
        assertThat(grouped).as(type).hasSize(events);
        for (var deliveries : grouped) {
            assertThat(deliveries).extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS", "EMAIL");
            assertThat(deliveries).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
            assertThat(ControlledNotificationProviders.calls(deliveries.get(0).dedupeKey())).singleElement()
                    .satisfies(call -> {
                        assertThat(call.recipient()).isEqualTo(mobile);
                        assertThat(call.text()).isEqualTo(sms);
                    });
            assertThat(ControlledNotificationProviders.calls(deliveries.get(1).dedupeKey())).singleElement()
                    .satisfies(call -> {
                        assertThat(call.recipient()).isEqualTo(customer.email());
                        assertThat(call.subject()).isEqualTo(subject);
                        assertThat(call.text()).isEqualTo(body);
                    });
        }
    }

    /** The newest row of {@code type} was created at the Order's latest status change. */
    private void assertCreatedAtAudit(String orderId, String type) throws SQLException {
        var created = api.database().single("SELECT max(created_at) FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, orderId, type).toInstant();
        assertThat(created).isEqualTo(outcomes.statusEvents(orderId).getLast().at());
    }

    private String total(String orderId) throws SQLException {
        return api.database().single("SELECT original_total::text FROM orders WHERE id = ?::uuid", String.class,
                orderId);
    }
}
