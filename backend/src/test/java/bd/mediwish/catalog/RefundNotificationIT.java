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

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 IT-35-06 (AC4; Q7, Q18; implementation plan section 9, C11, C26) on real PostgreSQL, worker off unless a
 * row runs it: a customer submit writes one {@code REFUND_REQUESTED} row, an approval {@code REFUND_APPROVED} and a
 * rejection {@code REFUND_REJECTED}, each keyed to its request; the worker sends them on the {@code ORDER_PLACED}
 * channels with the section 9 texts (Tracking Number, approved amount as a plain scale-2 string, staff reason; never
 * the customer reason or "refunded"); repeats, refusals, stale reviews, excess creation, deferred excess and withdrawal
 * write none; a second cycle writes a second {@code REFUND_REQUESTED} numbered as occurrence 2 by Ticket 52; a failed
 * send leaves the request and decision unchanged and appears in Ticket 52's failed list with follow-up. Rows a, b, d
 * and e capture logs and build their Orders with the log fixture. Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-35-06 refund notices (@cross-26-35, @cross-52-35)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundNotificationIT {
    private static final String CUSTOMER_REASON = "Synthetic customer reason 3319";
    private static final String STAFF_REASON = "Synthetic staff reason 4420";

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

    // IT-35-06a: the submit intent and its channels
    @Test
    void aSubmitWritesOneRequestedIntentSentOnTheOrderPlacedChannels(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var withEmail = notifications.customer(true);
        var withoutEmail = notifications.customer(false);
        var accountWithEmail = collected(withEmail.actor(), d1);
        var accountWithoutEmail = collected(withoutEmail.actor(), d1);
        var guest = collected(null, d1);
        notifications.drain();

        accountBody(refunds.submit(withEmail.actor(), accountWithEmail.id(), CUSTOMER_REASON));
        accountBody(refunds.submit(withoutEmail.actor(), accountWithoutEmail.id(), CUSTOMER_REASON));
        trackedBody(refunds.submitGuest(refunds.guestCookie(guest), CUSTOMER_REASON));
        for (var order : List.of(accountWithEmail, accountWithoutEmail, guest)) {
            var request = refunds.refundRows(order.id()).getFirst();
            assertThat(refunds.outboxRefundEvents(order.id()))
                    .containsExactly(new RefundTestApi.RefundEvent("REFUND_REQUESTED", request.id()));
        }
        notifications.runOnce(t0());

        expectSent(accountWithEmail.tracking(), "REFUND_REQUESTED", List.of("SMS", "EMAIL"),
                "Medi Wish: we received your refund request for order " + accountWithEmail.tracking()
                        + ". We will tell you our decision.",
                "Refund request received for Medi Wish order " + accountWithEmail.tracking());
        expectSent(accountWithoutEmail.tracking(), "REFUND_REQUESTED", List.of("SMS"), null, null);
        expectSent(guest.tracking(), "REFUND_REQUESTED", List.of("SMS"), null, null);
        assertNoReasonOrRefundedWording();
        assertLogsClean(output, List.of(accountWithEmail, accountWithoutEmail, guest), withEmail, withoutEmail);
    }

    // IT-35-06b: decision intents and texts
    @Test
    void decisionsWriteApprovedAndRejectedIntentsWithTheirTexts(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var approved = refunds.pendingRequest(customer.actor(), moderator, d1, LOG_TOTAL);
        var rejected = refunds.pendingRequest(customer.actor(), moderator, d1, LOG_TOTAL);
        notifications.drain();
        String amount = logSecret(approved.paid());

        refunds.approved(moderator, approved.id(), amount);
        refunds.rejected(admin, rejected.id(), STAFF_REASON);
        for (var pending : List.of(approved, rejected)) {
            String request = refunds.refundRows(pending.id()).getFirst().id();
            assertThat(refunds.outboxRefundEvents(pending.id())).extracting(RefundTestApi.RefundEvent::refundRequestId)
                    .containsOnly(request);
        }
        notifications.runOnce(t0());
        String tnA = approved.order().tracking();
        String tnR = rejected.order().tracking();
        expectSent(tnA, "REFUND_APPROVED", List.of("SMS", "EMAIL"), "Medi Wish: a refund of Tk " + amount
                + " for order " + tnA + " is approved. The money has not been sent yet.",
                "Refund approved for Medi Wish order " + tnA);
        expectSent(tnR, "REFUND_REJECTED", List.of("SMS", "EMAIL"), "Medi Wish: a refund for order " + tnR
                + " was not approved. Reason: " + STAFF_REASON, "Refund not approved for Medi Wish order " + tnR);
        assertNoReasonOrRefundedWording();
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains("has been sent")
                || call.text().contains(customer.password()));
        assertLogsClean(output, List.of(approved.order(), rejected.order()), customer);
    }

    // IT-35-06c: no intent for repeats, refusals, stale reviews, excess creation, deferred excess and withdrawal
    @Test
    void nothingElseWritesARefundIntent() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var pending = refunds.pendingRequest(k, moderator, d1);
        accountBody(refunds.submit(k, pending.id(), "A repeat."));
        long version = refunds.version(pending.id());
        assertError(refunds.approve(moderator, pending.id(), version - 1, "0.01", DECISION), 409, "STALE_UPDATE");
        assertError(refunds.approve(k, pending.id(), version, "0.01", DECISION), 403, "ACCESS_DENIED");
        assertError(refunds.approve(moderator, pending.id(), version, "0.00", DECISION), 400, "INVALID_REQUEST");
        assertThat(refunds.refundEvents(pending.id())).as("one REFUND_REQUESTED only").isOne();

        var nothing = collections.deliveredOrder(PLAIN, k, moderator, d1);
        assertError(refunds.submit(k, nothing.id(), REASON), 409, "STALE_UPDATE");
        assertError(refunds.submit(null, nothing.id(), REASON), 401, "AUTHENTICATION_REQUIRED");
        assertError(refunds.raw(k, RefundTestApi.accountPath(nothing.id()), "application/json", "{"), 400,
                "INVALID_REQUEST");
        assertThat(refunds.refundEvents(nothing.id())).isZero();

        var self = api.actor("MODERATOR");
        var own = collections.deliveredOrder(PLAIN, self, moderator, d1);
        refunds.record(moderator, own.id(), null, null);
        accountBody(refunds.submit(self, own.id(), REASON));
        assertError(refunds.approve(self, own.id(), refunds.version(own.id()), "0.01", DECISION), 403,
                "ACCESS_DENIED");
        assertThat(refunds.events(own.id(), "REFUND_APPROVED")).isZero();

        var excess = collections.deliveredOrder(PLAIN, k, moderator, d1);
        refunds.record(moderator, excess.id(), collections.payable(excess.id()).add(BigDecimal.ONE), NOTE);
        refunds.voided(moderator, excess.id());
        assertThat(refunds.refundEvents(excess.id())).as("excess creation and withdrawal (Q18)").isZero();

        var deferred = refunds.pendingRequest(k, moderator, d1);
        refunds.voided(moderator, deferred.id());
        refunds.record(moderator, deferred.id(), deferred.paid().add(BigDecimal.ONE), NOTE);
        refunds.rejected(moderator, deferred.id(), STAFF_REASON);
        assertThat(refunds.outboxRefundEvents(deferred.id())).extracting(RefundTestApi.RefundEvent::type)
                .as("the deferred excess request writes none").containsExactly("REFUND_REQUESTED", "REFUND_REJECTED");
    }

    // IT-35-06d: a second cycle (C11)
    @Test
    void aSecondCycleWritesASecondRequestedIntentNumberedTwo(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var k = customer.actor();
        var pending = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL);
        refunds.rejected(moderator, pending.id(), STAFF_REASON);
        accountBody(refunds.submit(k, pending.id(), CUSTOMER_REASON));
        refunds.approved(admin, pending.id(), logSecret(pending.paid()));

        var rows = refunds.refundRows(pending.id());
        assertThat(rows).hasSize(2);
        assertThat(refunds.outboxRefundEvents(pending.id())).containsExactly(
                new RefundTestApi.RefundEvent("REFUND_REQUESTED", rows.get(0).id()),
                new RefundTestApi.RefundEvent("REFUND_REJECTED", rows.get(0).id()),
                new RefundTestApi.RefundEvent("REFUND_REQUESTED", rows.get(1).id()),
                new RefundTestApi.RefundEvent("REFUND_APPROVED", rows.get(1).id()));
        ControlledNotificationProviders.reset();
        notifications.runOnce(t0());
        String tracking = pending.order().tracking();
        var keys = new HashSet<String>();
        for (int occurrence = 1; occurrence <= 2; occurrence++) {
            keys.add(notifications.delivery(tracking, "REFUND_REQUESTED", occurrence, "SMS").dedupeKey());
        }
        assertThat(keys).as("distinct dedupe keys").hasSize(2);
        for (String key : keys) assertThat(ControlledNotificationProviders.calls(key)).hasSize(1);
        var messages = notifications.staffMessages(moderator, pending.id());
        NotificationTestApi.message(messages, "REFUND_REQUESTED", "SMS", 2);
        assertLogsClean(output, List.of(pending.order()), customer);
    }

    // IT-35-06e: a failed send keeps the request and decision; Ticket 52 lists and follows it up
    @Test
    void aFailedSendKeepsTheDecisionAndIsFollowedUp(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false);
        var pending = refunds.pendingRequest(customer.actor(), moderator, d1, LOG_TOTAL);
        notifications.drain();
        refunds.rejected(moderator, pending.id(), STAFF_REASON);
        var rows = refunds.refundRows(pending.id());
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        String tracking = pending.order().tracking();
        assertThat(notifications.delivery(tracking, "REFUND_REJECTED", "SMS").state()).isEqualTo("FAILED");
        assertThat(refunds.refundRows(pending.id())).as("the decision stands").isEqualTo(rows);
        assertThat(notifications.listed(moderator, tracking)).as("in ?messages=FAILED").isTrue();
        var item = NotificationTestApi.message(notifications.staffMessages(moderator, pending.id()),
                "REFUND_REJECTED", "SMS", 1);
        assertThat(item).containsEntry("status", "FAILED");
        var followed = notifications.followUp(moderator, pending.id(), triples("REFUND_REJECTED/SMS"));
        assertThat(NotificationTestApi.message(followed, "REFUND_REJECTED", "SMS", 1).get("followedUp")).isNotNull();
        assertLogsClean(output, List.of(pending.order()), customer);
    }

    /** A plain or log-fixture Order of {@code customer} collected at its payable total. */
    private ManualReviewTestApi.Placed collected(CatalogTestApi.Actor customer, DispatchTestApi.Person d1)
            throws Exception {
        var order = refunds.deliveredOfTotal(LOG_TOTAL, customer, moderator, d1);
        refunds.record(moderator, order.id(), null, null);
        return order;
    }

    /** The one {@code type} event of the Order went out, SENT, on {@code channels}; texts checked when given. */
    private void expectSent(String tracking, String type, List<String> channels, String sms, String subject)
            throws Exception {
        var deliveries = NotificationTestApi.deliveries(api.database(), tracking, type);
        assertThat(deliveries).extracting(NotificationTestApi.Delivery::channel).containsExactlyElementsOf(channels);
        assertThat(deliveries).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
        String mobile = api.database().single("SELECT mobile FROM orders WHERE tracking_number = ?", String.class,
                tracking);
        assertThat(ControlledNotificationProviders.calls(deliveries.getFirst().dedupeKey())).singleElement()
                .satisfies(call -> {
                    assertThat(call.recipient()).isEqualTo(mobile);
                    if (sms != null) assertThat(call.text()).isEqualTo(sms);
                    else assertThat(call.text()).contains(tracking);
                });
        if (subject != null && deliveries.size() > 1) {
            assertThat(ControlledNotificationProviders.calls(deliveries.get(1).dedupeKey())).singleElement()
                    .satisfies(call -> {
                        assertThat(call.subject()).isEqualTo(subject);
                        assertThat(call.text()).contains(tracking);
                    });
        }
    }

    private static void assertNoReasonOrRefundedWording() {
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains(CUSTOMER_REASON)
                || call.text().toLowerCase().contains("refunded") || (call.subject() != null
                && call.subject().contains(STAFF_REASON)));
    }

    private static void assertLogsClean(CapturedOutput output, List<ManualReviewTestApi.Placed> orders,
                                        NotificationTestApi.Customer... customers) throws Exception {
        var secrets = new ArrayList<>(List.of(CUSTOMER_REASON, STAFF_REASON, logSecret(new BigDecimal(LOG_TOTAL)),
                money(new BigDecimal(LOG_TOTAL))));
        for (var order : orders) secrets.add(order.tracking());
        for (var customer : customers) {
            secrets.add(customer.mobile());
            if (customer.email() != null) secrets.add(customer.email());
        }
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }
}
