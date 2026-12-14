package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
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

import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 36 IT-36-05 (AC4; implementation plan section 9, D14, C21, C24) on real PostgreSQL, worker off unless a row
 * runs it: recording writes one {@code REFUND_COMPLETED} row in the record transaction, keyed to the completed request;
 * the worker sends it on the {@code ORDER_PLACED} channels (SMS always, email when the account has one, SMS only for a
 * guest) with the Tracking Number and the Refund's amount, never the reference, note, money date or staff name; a second
 * cycle writes a second row numbered as occurrence 2 by Ticket 52 and a duplicate for one request is refused by the
 * database; replays, stale and refused records write none; a failed send leaves the Refund unchanged and appears in
 * Ticket 52's failed list with follow-up; every event type still renders after the message-facts change. Rows a to d
 * capture logs and use the log fixture. Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-36-05 refund record notices (@cross-26-36, @cross-52-36)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordNotificationIT {
    private static final String NOTE = "Synthetic short note 6612";
    private static final BigDecimal APPROVED = new BigDecimal("386.17");
    private static final BigDecimal RECORDED = new BigDecimal("271.35");

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private CancellationTestApi cancellations;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        cancellations = new CancellationTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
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

    // IT-36-05a: one intent in the record transaction, its channels and its text
    @Test
    void aRecordWritesOneCompletedIntentSentOnTheOrderPlacedChannels(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var withEmail = notifications.customer(true);
        var withoutEmail = notifications.customer(false);
        var accountWithEmail = refunds.pendingRequest(withEmail.actor(), moderator, d1, LOG_TOTAL);
        var accountWithoutEmail = refunds.pendingRequest(withoutEmail.actor(), moderator, d1, LOG_TOTAL);
        var guest = refunds.pendingRequest(null, moderator, d1, LOG_TOTAL);
        var all = List.of(accountWithEmail, accountWithoutEmail, guest);
        for (var order : all) refunds.approved(moderator, order.id(), logSecret(APPROVED));
        notifications.drain();
        String reference = syntheticRefundReference();

        for (var order : all) {
            refunds.recordedRefund(moderator, order.id(), logSecret(RECORDED), dhakaToday(), reference, NOTE);
            var request = refunds.refundRows(order.id()).getFirst();
            assertThat(refunds.outboxRefundEvents(order.id()).getLast())
                    .isEqualTo(new RefundTestApi.RefundEvent("REFUND_COMPLETED", request.id()));
            assertThat(refunds.events(order.id(), "REFUND_COMPLETED")).isOne();
        }
        notifications.runOnce(t0());

        for (var order : all) {
            String tn = order.order().tracking();
            String sms = "Medi Wish: Tk 271.35 for order " + tn + " has been refunded to you.";
            boolean email = order == accountWithEmail;
            expectSent(tn, email ? List.of("SMS", "EMAIL") : List.of("SMS"), sms,
                    email ? "Refund sent for Medi Wish order " + tn : null);
        }
        assertThat(ControlledNotificationProviders.calls()).allSatisfy(call -> {
            assertThat(call.text()).contains("271.35").doesNotContain(reference, NOTE, "386.17",
                    moderator.username(), dhakaToday().toString());
            if (call.subject() != null) assertThat(call.subject()).doesNotContain(reference, NOTE, "271.35");
        });
        assertLogsClean(output, all, reference, withEmail, withoutEmail);
    }

    // IT-36-05b: two cycles and the database backstop
    @Test
    void aSecondCycleWritesASecondIntentNumberedTwoAndADuplicateIsRefused(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var k = customer.actor();
        var pending = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL);
        String id = pending.id();
        refunds.approved(moderator, id, logSecret(APPROVED));
        refunds.recordedRefund(moderator, id, logSecret(RECORDED), dhakaToday(), syntheticRefundReference(), NOTE);
        accountBody(refunds.submit(k, id, RefundTestApi.REASON));
        refunds.approved(admin, id, "400.00");
        refunds.recordedRefund(admin, id, "400.00", null);

        var rows = refunds.refundRows(id);
        assertThat(rows).hasSize(2);
        assertThat(refunds.outboxRefundEvents(id)).containsExactly(
                new RefundTestApi.RefundEvent("REFUND_REQUESTED", rows.get(0).id()),
                new RefundTestApi.RefundEvent("REFUND_APPROVED", rows.get(0).id()),
                new RefundTestApi.RefundEvent("REFUND_COMPLETED", rows.get(0).id()),
                new RefundTestApi.RefundEvent("REFUND_REQUESTED", rows.get(1).id()),
                new RefundTestApi.RefundEvent("REFUND_APPROVED", rows.get(1).id()),
                new RefundTestApi.RefundEvent("REFUND_COMPLETED", rows.get(1).id()));
        assertThatThrownBy(() -> api.database().update("INSERT INTO outbox_events (id, event_type, order_id, "
                + "created_at, refund_request_id) VALUES (?::uuid, 'REFUND_COMPLETED', ?::uuid, now(), ?::uuid)",
                UUID.randomUUID().toString(), id, rows.get(1).id())).isInstanceOf(SQLException.class)
                .hasMessageContaining("uk_outbox_events_refund");
        assertThat(refunds.events(id, "REFUND_COMPLETED")).isEqualTo(2);

        ControlledNotificationProviders.reset();
        notifications.runOnce(t0());
        String tracking = pending.order().tracking();
        var keys = new HashSet<String>();
        for (int occurrence = 1; occurrence <= 2; occurrence++) {
            keys.add(notifications.delivery(tracking, "REFUND_COMPLETED", occurrence, "SMS").dedupeKey());
        }
        assertThat(keys).as("distinct dedupe keys").hasSize(2);
        for (String key : keys) assertThat(ControlledNotificationProviders.calls(key)).hasSize(1);
        NotificationTestApi.message(notifications.staffMessages(moderator, id), "REFUND_COMPLETED", "SMS", 2);
        assertThat(ControlledNotificationProviders.calls()).anySatisfy(call -> assertThat(call.text())
                .contains("Tk 400.00"));
        assertLogsClean(output, List.of(pending), null, customer);
    }

    // IT-36-05c: no intent for a replay, a stale or a refused record
    @Test
    void noOtherCommandWritesACompletedIntent(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var k = customer.actor();
        var approved = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00");
        String id = approved.id();
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        var body = recordBody(version, "200.00", today, syntheticRefundReference(), null);
        assertError(refunds.recordRefund(k, id, body), 403, "ACCESS_DENIED");
        assertError(refunds.recordRefund(null, id, body), 401, "AUTHENTICATION_REQUIRED");
        assertError(refunds.recordRefund(moderator, id, RefundTestApi.with(body, "amount", "200.01")), 400,
                "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, id, RefundTestApi.with(body, "amount", "150.00")), 400,
                "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, id, RefundTestApi.with(body, "version", version - 1)), 409,
                "STALE_UPDATE");
        assertError(refunds.recordRefund(moderator, UUID.randomUUID(), body), 404, "NOT_FOUND");
        assertThat(refunds.events(id, "REFUND_COMPLETED")).as("refusals write no intent").isZero();

        assertThat(refunds.recordRefund(moderator, id, body).statusCode()).isEqualTo(200);
        assertError(refunds.recordRefund(moderator, id, body), 409, "STALE_UPDATE");
        assertError(refunds.recordRefund(admin, id, RefundTestApi.with(body, "version", version + 1)), 409,
                "STALE_UPDATE");
        assertThat(refunds.events(id, "REFUND_COMPLETED")).as("one intent for the one Refund").isOne();
        assertThat(refunds.events(id, "REFUND_APPROVED")).isOne();
        assertLogsClean(output, List.of(approved), null, customer);
    }

    // IT-36-05d: a failed send keeps the Refund; Ticket 52 lists and follows it up
    @Test
    void aFailedSendKeepsTheRefundAndIsFollowedUp(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var pending = refunds.pendingRequest(customer.actor(), moderator, d1, LOG_TOTAL);
        String id = pending.id();
        refunds.approved(moderator, id, logSecret(APPROVED));
        notifications.drain();
        String reference = syntheticRefundReference();
        var shown = refunds.recordedRefund(moderator, id, logSecret(RECORDED), dhakaToday(), reference, NOTE);
        var requests = refunds.refundRows(id);
        var records = refunds.refundRecords(id);
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        String tracking = pending.order().tracking();
        assertThat(notifications.delivery(tracking, "REFUND_COMPLETED", "SMS").state()).isEqualTo("FAILED");
        assertThat(refunds.refundRows(id)).as("the request stands completed").isEqualTo(requests);
        assertThat(refunds.refundRecords(id)).as("the Refund stands").isEqualTo(records);
        assertThat(RefundTestApi.figures(refunds.staffDetail(moderator, id))).isEqualTo(RefundTestApi.figures(shown));
        assertThat(notifications.listed(moderator, tracking)).as("in ?messages=FAILED").isTrue();
        var item = NotificationTestApi.message(notifications.staffMessages(moderator, id), "REFUND_COMPLETED", "SMS", 1);
        assertThat(item).containsEntry("status", "FAILED");
        var followed = notifications.followUp(moderator, id, triples("REFUND_COMPLETED/SMS"));
        assertThat(NotificationTestApi.message(followed, "REFUND_COMPLETED", "SMS", 1).get("followedUp")).isNotNull();
        assertLogsClean(output, List.of(pending), reference, customer);
    }

    // IT-36-05d: a render failure (no amount fact) is a local failure; the Refund stands and the log stays clean
    @Test
    void aLocalFailureKeepsTheRefundAndLogsNoSecret(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var pending = refunds.pendingRequest(customer.actor(), moderator, d1, LOG_TOTAL);
        String id = pending.id();
        refunds.approved(moderator, id, logSecret(APPROVED));
        notifications.drain();
        String reference = syntheticRefundReference();
        refunds.recordedRefund(moderator, id, logSecret(RECORDED), dhakaToday(), reference, NOTE);
        var requests = refunds.refundRows(id);
        // Remove the amount fact the message renders from, so the worker cannot render the notice.
        api.database().update("DELETE FROM refunds WHERE order_id = ?::uuid", id);
        notifications.runOnce(t0());
        var delivery = notifications.delivery(pending.order().tracking(), "REFUND_COMPLETED", "SMS");
        assertThat(delivery.state()).isEqualTo("FAILED");
        assertThat(delivery.outcome()).isEqualTo("LOCAL_FAILURE");
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("nothing sent").isEmpty();
        assertThat(refunds.refundRows(id)).as("the request stands completed").isEqualTo(requests);
        assertLogsClean(output, List.of(pending), reference, customer);
    }

    // IT-36-05e: every event type still renders after the message-facts change (implementation plan section 15)
    @Test
    void everyEventTypeRendersAfterTheMessageFactsChange() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(true).actor();
        notifications.drain();
        var orders = new ArrayList<ManualReviewTestApi.Placed>(collections.ordersByStatus(moderator, d1).values());
        var cancelled = review.plain(null);
        cancellations.cancelledOrder(moderator, cancelled);
        orders.add(cancelled);
        orders.add(dispatch.confirmed(DispatchTestApi.Kind.PLAIN, k, moderator));   // ORDER_CONFIRMED needs an email
        var recorded = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00");
        refunds.recordedRefund(moderator, recorded.id(), "200.00", null);
        var rejected = refunds.pendingRequest(k, moderator, d1);
        refunds.rejected(moderator, rejected.id(), REJECTION);
        orders.add(recorded.order());
        orders.add(rejected.order());
        // Ticket 39 merge: a support-agreed revision of a placed Order writes ORDER_REVISED.
        var revisions = new OrderRevisionTestApi(cancellations);
        var products = revisions.revisionProducts();
        var revised = revisions.threePackOrder(products, k);
        revisions.revisedOrder(moderator, revised,
                OrderRevisionTestApi.to(revisions.lineOf(revised.id(), products.pack()), 2));
        orders.add(revised);
        String ids = String.join(",", orders.stream().map(ManualReviewTestApi.Placed::id).toList());
        notifications.drain();

        var states = api.database().query("SELECT e.event_type, d.state FROM notification_deliveries d "
                + "JOIN outbox_events e ON e.id = d.outbox_event_id "
                + "WHERE e.order_id::text = ANY(string_to_array(?, ','))", row -> row.getString(1) + "|"
                + row.getString(2), ids);
        Set<String> types = new HashSet<>();
        for (String state : states) {
            types.add(state.substring(0, state.indexOf('|')));
            assertThat(state).as("every delivery is sent").endsWith("|SENT");
        }
        assertThat(types).as("all thirteen event types were written and rendered").containsExactlyInAnyOrder(
                "ORDER_PLACED", "ORDER_CONFIRMED", "ORDER_REJECTED", "ORDER_OUT_FOR_DELIVERY", "ORDER_DELIVERED",
                "ORDER_DELIVERY_FAILED", "ORDER_RETURNED", "ORDER_CANCELLED", "ORDER_REVISED", "REFUND_REQUESTED",
                "REFUND_APPROVED", "REFUND_REJECTED", "REFUND_COMPLETED");
    }

    /** The one {@code REFUND_COMPLETED} event of the Order went out, SENT, on {@code channels}; texts checked when given. */
    private void expectSent(String tracking, List<String> channels, String sms, String subject) throws Exception {
        var deliveries = NotificationTestApi.deliveries(api.database(), tracking, "REFUND_COMPLETED");
        assertThat(deliveries).extracting(NotificationTestApi.Delivery::channel).containsExactlyElementsOf(channels);
        assertThat(deliveries).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
        String mobile = api.database().single("SELECT mobile FROM orders WHERE tracking_number = ?", String.class,
                tracking);
        assertThat(ControlledNotificationProviders.calls(deliveries.getFirst().dedupeKey())).singleElement()
                .satisfies(call -> {
                    assertThat(call.recipient()).isEqualTo(mobile);
                    assertThat(call.text()).isEqualTo(sms);
                });
        if (subject != null) {
            assertThat(ControlledNotificationProviders.calls(deliveries.get(1).dedupeKey())).singleElement()
                    .satisfies(call -> {
                        assertThat(call.subject()).isEqualTo(subject);
                        assertThat(call.text()).contains(tracking, "271.35");
                    });
        }
    }

    private static void assertLogsClean(CapturedOutput output, List<RefundTestApi.Pending> orders, String reference,
                                        NotificationTestApi.Customer... customers) throws Exception {
        var secrets = new ArrayList<>(List.of(NOTE, logSecret(new BigDecimal(LOG_TOTAL)), logSecret(APPROVED),
                logSecret(RECORDED)));
        if (reference != null) secrets.add(reference);
        for (var order : orders) secrets.add(order.order().tracking());
        for (var customer : customers) {
            secrets.add(customer.mobile());
            if (customer.email() != null) secrets.add(customer.email());
        }
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }
}
