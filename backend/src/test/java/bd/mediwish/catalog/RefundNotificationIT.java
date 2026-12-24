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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;

import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Tickets 35 and 36, IT-35-06 and IT-36-05 (AC4; Q7, Q18; implementation plan section 9, C11, C21, C24, C26, D14) on
 * real PostgreSQL, worker off unless a row runs it, on the log fixture: a customer submit writes one
 * {@code REFUND_REQUESTED} row, an approval {@code REFUND_APPROVED}, a rejection {@code REFUND_REJECTED} and a record
 * {@code REFUND_COMPLETED}, each keyed to its request; the worker sends them on the {@code ORDER_PLACED} channels (SMS
 * always, email when the account has one, SMS only for a guest) with the section 9 texts (Tracking Number, the approved
 * or recorded amount as a plain scale-2 string, staff reason; never the customer reason, the reference, note, money date
 * or staff name); a second cycle writes a second row numbered as occurrence 2 by Ticket 52; a failed send leaves the
 * request, the decision and the Refund unchanged and appears in Ticket 52's failed list with follow-up. That no other
 * command writes a notice is asserted where each command is refused or repeated; the database backstop for a duplicate
 * is in {@code OrderMigrationIT}.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-35-06 refund notices (@cross-26-35, @cross-26-36, @cross-52-35, @cross-52-36)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundNotificationIT {
    private static final String CUSTOMER_REASON = "Synthetic customer reason 3319";
    private static final String STAFF_REASON = "Synthetic staff reason 4420";
    private static final String NOTE = "Synthetic short note 6612";
    private static final BigDecimal APPROVED = new BigDecimal("386.17");
    private static final BigDecimal RECORDED = new BigDecimal("271.35");

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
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

    // IT-35-06a, b, IT-36-05a: each of the four notices, its request, its channels and its whole text
    @Test
    void everyRefundNoticeIsWrittenOnceWithItsExactText(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var k = customer.actor();
        var approved = collected(k, d1);
        var rejected = collected(k, d1);
        var guest = collected(null, d1);
        notifications.drain();

        accountBody(refunds.submit(k, approved.id(), CUSTOMER_REASON));
        accountBody(refunds.submit(k, rejected.id(), CUSTOMER_REASON));
        trackedBody(refunds.submitGuest(refunds.guestCookie(guest), CUSTOMER_REASON));
        for (var order : List.of(approved, rejected, guest)) {
            var request = refunds.refundRows(order.id()).getFirst();
            assertThat(refunds.outboxRefundEvents(order.id()))
                    .containsExactly(new RefundTestApi.RefundEvent("REFUND_REQUESTED", request.id()));
        }
        notifications.runOnce(t0());
        for (var order : List.of(approved, rejected, guest)) {
            String tn = order.tracking();
            expectSent(tn, "REFUND_REQUESTED", order != guest, "Medi Wish: we received your refund request for order "
                    + tn + ". We will tell you our decision.",
                    "Refund request received for Medi Wish order " + tn);
        }

        refunds.approved(moderator, approved.id(), logSecret(APPROVED));
        refunds.rejected(admin, rejected.id(), STAFF_REASON);
        for (var order : List.of(approved, rejected)) {
            String request = refunds.refundRows(order.id()).getFirst().id();
            assertThat(refunds.outboxRefundEvents(order.id())).extracting(RefundTestApi.RefundEvent::refundRequestId)
                    .containsOnly(request);
        }
        notifications.runOnce(t0());
        String tnA = approved.tracking();
        String tnR = rejected.tracking();
        expectSent(tnA, "REFUND_APPROVED", true, "Medi Wish: a refund of Tk 386.17 for order " + tnA
                + " is approved. The money has not been sent yet.", "Refund approved for Medi Wish order " + tnA);
        expectSent(tnR, "REFUND_REJECTED", true, "Medi Wish: a refund for order " + tnR
                + " was not approved. Reason: " + STAFF_REASON, "Refund not approved for Medi Wish order " + tnR);
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains(CUSTOMER_REASON)
                || call.text().toLowerCase().contains("refunded") || call.text().contains("has been sent")
                || call.text().contains(customer.password())
                || (call.subject() != null && call.subject().contains(STAFF_REASON)));

        String reference = syntheticRefundReference();
        refunds.recordedRefund(moderator, approved.id(), logSecret(RECORDED), dhakaToday(), reference, NOTE);
        var request = refunds.refundRows(approved.id()).getFirst();
        assertThat(refunds.outboxRefundEvents(approved.id()).getLast())
                .isEqualTo(new RefundTestApi.RefundEvent("REFUND_COMPLETED", request.id()));
        assertThat(refunds.events(approved.id(), "REFUND_COMPLETED")).isOne();
        ControlledNotificationProviders.reset();
        notifications.runOnce(t0());
        expectSent(tnA, "REFUND_COMPLETED", true, "Medi Wish: Tk 271.35 for order " + tnA
                + " has been refunded to you.", "Refund sent for Medi Wish order " + tnA);
        assertThat(ControlledNotificationProviders.calls()).hasSize(2).allSatisfy(call -> {
            assertThat(call.text()).contains("271.35").doesNotContain(reference, NOTE, "386.17",
                    moderator.username(), dhakaToday().toString());
            if (call.subject() != null) assertThat(call.subject()).doesNotContain(reference, NOTE, "271.35");
        });
        assertLogsClean(output, List.of(approved, rejected, guest), reference, customer);
    }

    // IT-35-06d, IT-36-05b: a second cycle is numbered 2 and carries its own amount (C11)
    @Test
    void aSecondCycleWritesASecondRequestedIntentNumberedTwo(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var k = customer.actor();
        var order = collected(k, d1);
        String id = order.id();
        notifications.drain();
        accountBody(refunds.submit(k, id, CUSTOMER_REASON));
        refunds.approved(moderator, id, logSecret(APPROVED));
        refunds.recordedRefund(moderator, id, logSecret(RECORDED), dhakaToday(), syntheticRefundReference(), NOTE);
        accountBody(refunds.submit(k, id, CUSTOMER_REASON));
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
        notifications.runOnce(t0());

        String tracking = order.tracking();
        String[] amounts = {"271.35", "400.00"};
        for (String type : List.of("REFUND_REQUESTED", "REFUND_COMPLETED")) {
            var keys = new HashSet<String>();
            for (int occurrence = 1; occurrence <= 2; occurrence++) {
                String key = notifications.delivery(tracking, type, occurrence, "SMS").dedupeKey();
                keys.add(key);
                String text = type.equals("REFUND_COMPLETED") ? "Medi Wish: Tk " + amounts[occurrence - 1]
                        + " for order " + tracking + " has been refunded to you."
                        : "Medi Wish: we received your refund request for order " + tracking
                        + ". We will tell you our decision.";
                assertThat(ControlledNotificationProviders.calls(key)).as("%s#%d sent once", type, occurrence)
                        .singleElement().satisfies(call -> assertThat(call.text()).isEqualTo(text));
            }
            assertThat(keys).as("%s: distinct dedupe keys", type).hasSize(2);
            NotificationTestApi.message(notifications.staffMessages(moderator, id), type, "SMS", 2);
        }
        assertLogsClean(output, List.of(order), null, customer);
    }

    // IT-35-06e, IT-36-05d: a failed send keeps the decision and the Refund; Ticket 52 lists and follows it up
    @Test
    void aFailedSendKeepsTheDecisionAndIsFollowedUp(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var rejected = refunds.pendingRequest(customer.actor(), moderator, d1, LOG_TOTAL);
        var completed = refunds.approvedRequest(customer.actor(), moderator, d1, LOG_TOTAL, logSecret(APPROVED));
        var unrendered = refunds.approvedRequest(customer.actor(), moderator, d1, LOG_TOTAL, logSecret(APPROVED));
        notifications.drain();
        String reference = syntheticRefundReference();

        // The provider refuses the rejection notice.
        refunds.rejected(moderator, rejected.id(), STAFF_REASON);
        var rows = refunds.refundRows(rejected.id());
        sendRefused();
        assertThat(refunds.refundRows(rejected.id())).as("REFUND_REJECTED: the decision stands").isEqualTo(rows);
        assertListedAndFollowUp(rejected, "REFUND_REJECTED");

        // The provider refuses the completed notice.
        var shown = refunds.recordedRefund(moderator, completed.id(), logSecret(RECORDED), dhakaToday(), reference, NOTE);
        var requests = refunds.refundRows(completed.id());
        var records = refunds.refundRecords(completed.id());
        var seen = RefundTestApi.customerPayment(refunds.account(customer.actor(), completed.id()));
        sendRefused();
        assertThat(RefundTestApi.customerPayment(refunds.account(customer.actor(), completed.id())))
                .as("REFUND_COMPLETED: the customer view is unchanged").isEqualTo(seen);
        assertThat(refunds.refundRows(completed.id())).as("the request stands completed").isEqualTo(requests);
        assertThat(refunds.refundRecords(completed.id())).as("the Refund stands").isEqualTo(records);
        assertThat(RefundTestApi.figures(refunds.staffDetail(moderator, completed.id())))
                .isEqualTo(RefundTestApi.figures(shown));
        assertListedAndFollowUp(completed, "REFUND_COMPLETED");

        // The amount fact the notice renders from is gone: a local failure, and nothing is sent.
        refunds.recordedRefund(moderator, unrendered.id(), logSecret(RECORDED), dhakaToday(), reference, NOTE);
        var kept = refunds.refundRows(unrendered.id());
        assertThat(api.database().update("DELETE FROM refunds WHERE order_id = ?::uuid", unrendered.id())).isOne();
        notifications.runOnce(t0());
        var delivery = notifications.delivery(unrendered.order().tracking(), "REFUND_COMPLETED", "SMS");
        assertThat(delivery.state()).isEqualTo("FAILED");
        assertThat(delivery.outcome()).isEqualTo("LOCAL_FAILURE");
        assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("nothing sent").isEmpty();
        assertThat(refunds.refundRows(unrendered.id())).as("the request stands completed").isEqualTo(kept);

        assertLogsClean(output, List.of(rejected.order(), completed.order(), unrendered.order()), reference, customer);
    }

    /** A plain or log-fixture Order of {@code customer} collected at its payable total. */
    private ManualReviewTestApi.Placed collected(CatalogTestApi.Actor customer, DispatchTestApi.Person d1)
            throws Exception {
        var order = refunds.deliveredOfTotal(LOG_TOTAL, customer, moderator, d1);
        refunds.record(moderator, order.id(), null, null);
        return order;
    }

    /** The one {@code type} event of the Order went out, SENT, with exactly these texts on its channels. */
    private void expectSent(String tracking, String type, boolean email, String text, String subject)
            throws Exception {
        var deliveries = NotificationTestApi.deliveries(api.database(), tracking, type);
        assertThat(deliveries).as(type).extracting(NotificationTestApi.Delivery::channel)
                .containsExactlyElementsOf(email ? List.of("SMS", "EMAIL") : List.of("SMS"));
        assertThat(deliveries).as(type).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
        String mobile = api.database().single("SELECT mobile FROM orders WHERE tracking_number = ?", String.class,
                tracking);
        assertThat(ControlledNotificationProviders.calls(deliveries.getFirst().dedupeKey())).as(type).singleElement()
                .satisfies(call -> {
                    assertThat(call.recipient()).isEqualTo(mobile);
                    assertThat(call.text()).isEqualTo(text);
                });
        if (email) {
            assertThat(ControlledNotificationProviders.calls(deliveries.get(1).dedupeKey())).as(type).singleElement()
                    .satisfies(call -> {
                        assertThat(call.subject()).isEqualTo(subject);
                        assertThat(call.text()).isEqualTo(text);
                    });
        }
    }

    /** The one waiting SMS is refused by the provider. */
    private void sendRefused() {
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
    }

    private void assertListedAndFollowUp(RefundTestApi.Pending pending, String type) throws Exception {
        String tracking = pending.order().tracking();
        assertThat(notifications.delivery(tracking, type, "SMS").state()).as(type).isEqualTo("FAILED");
        assertThat(notifications.listed(moderator, tracking)).as("%s: in ?messages=FAILED", type).isTrue();
        var item = NotificationTestApi.message(notifications.staffMessages(moderator, pending.id()), type, "SMS", 1);
        assertThat(item).as(type).containsEntry("status", "FAILED");
        var followed = notifications.followUp(moderator, pending.id(), triples(type + "/SMS"));
        assertThat(NotificationTestApi.message(followed, type, "SMS", 1).get("followedUp")).as(type).isNotNull();
    }

    private static void assertLogsClean(CapturedOutput output, List<ManualReviewTestApi.Placed> orders,
                                        String reference, NotificationTestApi.Customer customer) throws Exception {
        var secrets = new ArrayList<>(List.of(CUSTOMER_REASON, STAFF_REASON, NOTE,
                logSecret(new BigDecimal(LOG_TOTAL)), money(new BigDecimal(LOG_TOTAL)), logSecret(APPROVED),
                logSecret(RECORDED), customer.mobile()));
        if (reference != null) secrets.add(reference);
        if (customer.email() != null) secrets.add(customer.email());
        for (var order : orders) secrets.add(order.tracking());
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }
}
