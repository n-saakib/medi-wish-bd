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
import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.CUSTOMER;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.PENDING;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTED;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.WITHDRAWN;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 IT-35-04 (Q11, Q12, Q17 to Q23; implementation plan D14, D19, 5.1, C15 to C21, C29 to C31, C33): the excess
 * cash hand-off from Ticket 42 and the full path. A record above the payable total opens one pending
 * {@code COLLECTION_EXCESS} request of the excess in its transaction (no outbox row, no customer reason); none without
 * excess; a customer submit meets it (one obligation); a void withdraws a pending excess request and is refused while
 * an approved request is open; a pending customer request survives a void and its cap follows the next collection;
 * the approval cap is C − R for every source; a reject of a customer request opens the deferred excess request once
 * per collection, shown to the customer with the earlier rejection reason; requests are ordered by Order version, not
 * by clock; the Q23 approval floor at an unhandled excess. Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@DisplayName("IT-35-04 excess cash hand-off (@cross-42-35)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundExcessIT {
    private static final BigDecimal FOUR = new BigDecimal("4.00");
    private static final String MARKUP_REASON = "Seal intact.\n<b>Photo</b> & \"proof\" on file.";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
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

    // IT-35-04a: excess opens a request (C15); the logs hold none of it (C26)
    @Test
    void recordingExcessOpensAPendingExcessRequest(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var k = customer.actor();
        var e = refunds.deliveredOfTotal(LOG_TOTAL, k, moderator, d1);
        BigDecimal payable = collections.payable(e.id());
        BigDecimal sent = payable.add(new BigDecimal(LOG_EXCESS));
        String note = "Synthetic excess note 6613";

        var shown = refunds.record(moderator, e.id(), sent, note);
        assertThat(figures(shown)).containsExactly("0.00", LOG_EXCESS, money(payable), "0.01", false);
        assertThat(RefundTestApi.refunds(shown)).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("source", EXCESS).containsEntry("state", PENDING)
                .containsEntry("requestedAmount", LOG_EXCESS).containsEntry("customerReason", null));
        assertThat(refunds.findRefund(moderator, e.id())).as("listed in the Refunds tab").isNotNull();
        expectCustomer(customerPayment(refunds.account(k, e.id())), money(sent), false, "REQUESTED", null, null, null,
                null);
        assertThat(refunds.refundEvents(e.id())).as("no notice for an excess request (Q18)").isZero();
        // Evidence, not a pass criterion: the request carries the collection's Order version (D14).
        assertThat(refunds.refundRows(e.id()).getFirst().orderVersion())
                .isEqualTo(collections.activeRows(e.id()).getFirst().orderVersion());

        var e2 = refunds.deliveredOfTotal(LOG_TOTAL, k, moderator, d1);
        refunds.record(moderator, e2.id(), sent, note);
        refunds.voided(moderator, e2.id());
        refunds.record(moderator, e2.id(), sent, note);
        notifications.drain();

        var secrets = List.of(note, CodCollectionTestApi.REASON, logSecret(new BigDecimal(LOG_EXCESS)),
                logSecret(payable), logSecret(sent), e.tracking(), e2.tracking(), customer.mobile(), customer.email());
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    // IT-35-04b: no excess, no request (C16)
    @Test
    void recordsWithoutExcessOpenNoRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var atPayable = collections.deliveredOrder(PLAIN, null, moderator, d1);
        refunds.record(moderator, atPayable.id(), null, null);
        var short16 = collections.deliveredOrder(PLAIN, null, moderator, d1);
        refunds.record(moderator, short16.id(), collections.payable(short16.id()).subtract(new BigDecimal("16.00")), NOTE);
        assertThat(refunds.refundRows(atPayable.id())).isEmpty();
        assertThat(refunds.refundRows(short16.id())).isEmpty();
    }

    // IT-35-04c, d: the customer meets the excess request (C17); a void withdraws it (C18)
    @Test
    void aCustomerMeetsTheExcessRequestAndAVoidWithdrawsIt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var e = collections.deliveredOrder(PLAIN, k, moderator, d1);
        BigDecimal payable = collections.payable(e.id());
        BigDecimal sent = payable.add(FOUR);
        refunds.record(moderator, e.id(), sent, NOTE);
        long version = refunds.version(e.id());
        var rows = refunds.refundRows(e.id());

        expectCustomer(customerPayment(accountBody(refunds.submit(k, e.id(), REASON))), money(sent), false,
                "REQUESTED", null, null, null, null);
        assertThat(refunds.refundRows(e.id())).as("no row").isEqualTo(rows);
        assertThat(refunds.version(e.id())).isEqualTo(version);
        assertThat(refunds.refundEvents(e.id())).isZero();
        assertThat(refunds.openRequests(e.id())).isOne();
        assertThat(figures(refunds.staffDetail(moderator, e.id())).get(1)).as("openRefund ≤ C − R").isEqualTo("4.00");

        var voided = refunds.voided(moderator, e.id());
        long voidVersion = refunds.version(e.id());
        assertThat(RefundTestApi.refunds(voided)).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("state", WITHDRAWN).containsEntry("decidedBy", moderator.username()));
        assertThat(refunds.refundRows(e.id()).getFirst().decidedOrderVersion()).isEqualTo(voidVersion);
        assertThat(refunds.findRefund(moderator, e.id())).isNull();
        assertThat(refunds.refundEvents(e.id())).isZero();
        expectCustomer(customerPayment(refunds.account(k, e.id())), null, false, null, null, null, null, null);

        refunds.record(moderator, e.id(), payable.add(new BigDecimal("2.00")), NOTE);
        var after = refunds.refundRows(e.id());
        assertThat(after).hasSize(2);
        assertThat(List.of(after.getLast().source(), after.getLast().state(), after.getLast().requestedAmount()))
                .containsExactly(EXCESS, PENDING, "2.00");
    }

    // IT-35-04d2: the customer view reverts to the earlier rejection after a withdrawal (C18)
    @Test
    void afterAWithdrawalTheCustomerSeesTheEarlierRejection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var e2 = refunds.pendingRequest(k, moderator, d1);
        BigDecimal payable = e2.paid();
        refunds.rejected(admin, e2.id(), REJECTION);
        refunds.voided(moderator, e2.id());
        refunds.record(moderator, e2.id(), payable.add(FOUR), NOTE);
        assertThat(refunds.refundRows(e2.id())).hasSize(2);
        refunds.voided(moderator, e2.id());
        expectCustomer(customerPayment(refunds.account(k, e2.id())), null, false, REJECTED, null, REASON, REJECTION,
                null);
    }

    // IT-35-04e: a void is refused while an approved request is open (C19)
    @Test
    void aVoidIsRefusedWhileAnApprovedRequestIsOpen() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var e3 = collections.deliveredOrder(PLAIN, k, moderator, d1);
        refunds.record(moderator, e3.id(), collections.payable(e3.id()).add(FOUR), NOTE);
        long beforeApproval = refunds.version(e3.id());
        refunds.approved(moderator, e3.id(), "4.00");
        assertVoidRefused(e3.id());
        assertError(collections.voidCollection(moderator, e3.id(), beforeApproval, CodCollectionTestApi.REASON), 409,
                "STALE_UPDATE");

        var f = refunds.pendingRequest(k, moderator, d1);
        refunds.approved(moderator, f.id(), "0.01");
        assertVoidRefused(f.id());

        var e4 = collections.deliveredOrder(PLAIN, k, moderator, d1);                    // positive control
        refunds.record(moderator, e4.id(), collections.payable(e4.id()).add(FOUR), NOTE);
        refunds.rejected(moderator, e4.id(), REJECTION);
        refunds.voided(moderator, e4.id());
    }

    // IT-35-04f: a pending customer request survives a void; cap 0 (C20)
    @Test
    void aPendingCustomerRequestSurvivesAVoid() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var f2 = refunds.pendingRequest(k, moderator, d1);
        var voided = refunds.voided(moderator, f2.id());
        assertThat(RefundTestApi.refunds(voided)).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("state", PENDING));
        assertThat(figures(voided).get(1)).as("openRefund").isEqualTo("0.00");
        var before = refunds.written(f2.id());
        assertError(refunds.approve(moderator, f2.id(), refunds.version(f2.id()), "0.01", DECISION), 400,
                "INVALID_REQUEST");
        assertThat(refunds.written(f2.id())).isEqualTo(before);
        refunds.rejected(moderator, f2.id(), REJECTION);
        assertThat(refunds.refundRows(f2.id())).as("no excess request without a collection").hasSize(1);
    }

    // IT-35-04f2: the cap follows the next collection (C20)
    @Test
    void theCapFollowsTheNextCollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var f3 = refunds.pendingRequest(k, moderator, d1);
        BigDecimal next = f3.paid().subtract(new BigDecimal("16.00"));
        refunds.voided(moderator, f3.id());
        var shown = refunds.record(moderator, f3.id(), next, NOTE);
        assertThat(refunds.refundRows(f3.id())).hasSize(1);
        assertThat(figures(shown).get(1)).isEqualTo(money(next));
        assertError(refunds.approve(moderator, f3.id(), refunds.version(f3.id()),
                money(next.add(new BigDecimal("0.01"))), DECISION), 400, "INVALID_REQUEST");
        refunds.approved(moderator, f3.id(), money(next));
    }

    // IT-35-04g, h: approving excess up to the cap; a small excess
    @Test
    void excessApprovalsKeepToTheCap() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var e5 = excessOrder(d1, FOUR);
        refunds.approved(moderator, e5.id(), "2.00");
        var e6 = excessOrder(d1, FOUR);
        refunds.approved(moderator, e6.id(), "4.01");
        var e7 = excessOrder(d1, FOUR);
        var before = refunds.written(e7.id());
        assertError(refunds.approve(moderator, e7.id(), refunds.version(e7.id()),
                money(collections.payable(e7.id()).add(new BigDecimal("4.01"))), DECISION), 400, "INVALID_REQUEST");
        assertThat(refunds.written(e7.id())).isEqualTo(before);

        var e8 = excessOrder(d1, new BigDecimal("0.50"));
        assertThat(refunds.refundRows(e8.id())).singleElement()
                .satisfies(row -> assertThat(row.requestedAmount()).isEqualTo("0.50"));
        refunds.approved(moderator, e8.id(), "0.50");
    }

    // IT-35-04i: the full path (account and guest)
    @Test
    void theFullPathFromExcessToApproval() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        for (var customer : new CatalogTestApi.Actor[]{k, null}) {
            var order = collections.deliveredOrder(PLAIN, customer, moderator, d1);
            BigDecimal payable = collections.payable(order.id());
            BigDecimal sent = payable.add(FOUR);
            refunds.record(moderator, order.id(), sent, NOTE);
            String cookie = customer == null ? refunds.guestCookie(order) : null;
            expectCustomer(submit(order, cookie), money(sent), false, "REQUESTED", null, null, null, null);
            refunds.rejected(moderator, order.id(), REJECTION);
            assertThat(refunds.refundRows(order.id())).as("no second excess request for this collection").hasSize(1);
            expectCustomer(submit(order, cookie), money(sent), false, "REQUESTED", null, REASON, null, null);
            var customerRequest = refunds.refundRows(order.id()).getLast();
            assertThat(List.of(customerRequest.source(), customerRequest.requestedAmount()))
                    .containsExactly(CUSTOMER, money(sent));
            refunds.approved(moderator, order.id(), money(payable));
            assertVoidRefused(order.id());
            assertThat(refunds.outboxRefundEvents(order.id())).extracting(RefundTestApi.RefundEvent::type)
                    .containsExactly("REFUND_REJECTED", "REFUND_REQUESTED", "REFUND_APPROVED");
        }
    }

    // IT-35-04j (1): deferred excess on the same collection (C21, C29, C33)
    @Test
    void aRejectOpensTheDeferredExcessRequestOncePerCollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var f4 = refunds.pendingRequest(k, moderator, d1);
        refunds.voided(moderator, f4.id());
        refunds.record(moderator, f4.id(), f4.paid().add(FOUR), NOTE);
        assertThat(refunds.openRequests(f4.id())).isOne();
        assertThat(refunds.refundRows(f4.id())).as("no excess row while the customer request is open (C21)").hasSize(1);

        long version = refunds.version(f4.id());
        refunds.rejected(moderator, f4.id(), "  " + REJECTION + "  ");
        assertThat(refunds.version(f4.id())).as("one bump").isEqualTo(version + 1);
        var rows = refunds.refundRows(f4.id());
        assertThat(rows).hasSize(2);
        assertThat(List.of(rows.getLast().source(), rows.getLast().state(), rows.getLast().requestedAmount()))
                .containsExactly(EXCESS, PENDING, "4.00");
        // Evidence, not a pass criterion: the deferred request carries the reject's Order version.
        assertThat(rows.getLast().orderVersion()).isEqualTo(version + 1);
        assertThat(refunds.outboxRefundEvents(f4.id())).extracting(RefundTestApi.RefundEvent::type)
                .containsExactly("REFUND_REQUESTED", "REFUND_REJECTED");
        expectCustomer(customerPayment(refunds.account(k, f4.id())), money(f4.paid().add(FOUR)), false, "REQUESTED",
                null, null, null, REJECTION);

        refunds.rejected(moderator, f4.id(), "Excess kept by agreement.");
        expectCustomer(customerPayment(refunds.account(k, f4.id())), money(f4.paid().add(FOUR)), true, REJECTED, null,
                null, "Excess kept by agreement.", null);
        accountBody(refunds.submit(k, f4.id(), REASON));
        refunds.rejected(moderator, f4.id(), REJECTION);
        assertThat(refunds.refundRows(f4.id())).as("no further excess request").hasSize(3);
    }

    // IT-35-04j (2), (3): deferred excess across collections
    @Test
    void aDeferredExcessRequestBelongsToTheActiveCollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String reasonR1 = "Customer request not supported.";
        var f6 = acrossCollections(k, d1);
        refunds.rejected(moderator, f6.id(), reasonR1);
        var rows = refunds.refundRows(f6.id());
        assertThat(rows).extracting(RefundTestApi.RefundRow::state).containsExactly(REJECTED, REJECTED, PENDING);
        assertThat(List.of(rows.getLast().source(), rows.getLast().requestedAmount())).containsExactly(EXCESS, "4.00");
        expectCustomer(customerPayment(refunds.account(k, f6.id())), money(collections.payable(f6.id()).add(FOUR)),
                false, "REQUESTED", null, null, null, reasonR1);

        var f7 = acrossCollections(k, d1);
        refunds.approved(moderator, f7.id(), "4.00");
        assertThat(refunds.refundRows(f7.id())).as("an approval opens no excess request").hasSize(2);
    }

    // IT-35-04k: requests are ordered by Order version, not by clock (C30)
    @Test
    void requestsFollowTheOrderVersionNotTheClock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var f5 = refunds.pendingRequest(k, moderator, d1);
        refunds.rejected(moderator, f5.id(), REJECTION);
        accountBody(refunds.submit(k, f5.id(), "Second request."));
        var rows = refunds.refundRows(f5.id());
        String first = rows.getFirst().id();
        String second = rows.getLast().id();
        api.database().update("UPDATE refund_requests SET requested_at = (SELECT requested_at FROM refund_requests "
                + "WHERE id = ?::uuid) - interval '1 hour' WHERE id = ?::uuid", first, second);
        api.database().update("UPDATE refund_requests SET decided_at = now() + interval '1 hour' WHERE id = ?::uuid",
                first);
        assertThat(RefundTestApi.refunds(refunds.staffDetail(moderator, f5.id())))
                .extracting(entry -> entry.get("id")).containsExactly(first, second);
        expectCustomer(customerPayment(refunds.account(k, f5.id())), money(f5.paid()), false, "REQUESTED", null,
                "Second request.", null, null);

        api.database().update("UPDATE refund_requests SET requested_at = now() + interval '1 day' WHERE id = ?::uuid",
                second);
        refunds.approved(moderator, f5.id(), "0.01");
        var decided = refunds.refundRows(f5.id()).getLast();
        assertThat(decided.decidedAt()).as("no CHECK compares times").isBefore(decided.requestedAt());
    }

    // IT-35-04l: the approval floor at an unhandled excess (C31, Q23)
    @Test
    void anApprovalBelowAnUnhandledExcessIsRefused() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var f8 = refunds.pendingRequest(k, moderator, d1);
        refunds.voided(moderator, f8.id());
        long beforeRecord = refunds.version(f8.id());
        refunds.record(moderator, f8.id(), f8.paid().add(FOUR), NOTE);
        var shown = refunds.staffDetail(moderator, f8.id());
        assertThat(figures(shown).get(3)).as("minApproval").isEqualTo("4.00");
        assertThat(object(shown.get("payment"))).containsEntry("excess", "4.00");
        assertError(refunds.approve(moderator, f8.id(), beforeRecord, "3.99", DECISION), 409, "STALE_UPDATE");
        long version = refunds.version(f8.id());
        var before = refunds.written(f8.id());
        assertError(refunds.approve(moderator, f8.id(), version, "3.99", DECISION), 400, "INVALID_REQUEST");
        assertThat(refunds.written(f8.id())).isEqualTo(before);
        var approved = refunds.approved(moderator, f8.id(), "4.00");
        assertThat(figures(approved).get(3)).as("D5 floor of the approved request: min(excess 4.00, approval 4.00)")
                .isEqualTo("4.00");
        assertThat(refunds.refundRows(f8.id())).hasSize(1);

        var f9 = refunds.pendingRequest(k, moderator, d1);
        refunds.voided(moderator, f9.id());
        refunds.record(moderator, f9.id(), f9.paid().add(FOUR), NOTE);
        assertThat(figures(refunds.staffDetail(moderator, f9.id())).get(3)).isEqualTo("4.00");
        refunds.approved(moderator, f9.id(), money(f9.paid().add(FOUR)));

        var f10 = excessOrder(d1, FOUR, k);
        refunds.rejected(moderator, f10.id(), REJECTION);
        accountBody(refunds.submit(k, f10.id(), REASON));
        assertThat(figures(refunds.staffDetail(moderator, f10.id())).get(3))
                .as("an excess request was opened for this collection: no floor").isEqualTo("0.01");
        refunds.approved(moderator, f10.id(), "1.00");
    }

    // IT-35-04m: the earlier rejection reason (C33, Q22(b))
    @Test
    void theOpeningRejectionReasonIsShownUntilTheExcessRequestIsDecided() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var f11 = deferred(refunds.pendingRequest(k, moderator, d1));
        expectCustomer(customerPayment(refunds.account(k, f11.id())), money(f11.paid().add(FOUR)), false, "REQUESTED",
                null, null, null, MARKUP_REASON);
        assertThat(checkoutStaffBody(f11.id())).doesNotContain("earlierRejectionReason");
        var g3 = deferred(refunds.pendingRequest(null, moderator, d1));
        expectCustomer(customerPayment(refunds.tracked(g3.cookie())), money(g3.paid().add(FOUR)), false, "REQUESTED",
                null, null, null, MARKUP_REASON);

        refunds.approved(moderator, f11.id(), "4.00");
        expectCustomer(customerPayment(refunds.account(k, f11.id())), money(f11.paid().add(FOUR)), false, APPROVED,
                "4.00", null, null, null);
        refunds.rejected(moderator, g3.id(), "Excess kept by agreement.");
        expectCustomer(customerPayment(trackedBody(checkout.trackedOrder(g3.cookie()))),
                money(g3.paid().add(FOUR)), true, REJECTED, null, null, "Excess kept by agreement.", null);

        var f12 = deferred(refunds.pendingRequest(k, moderator, d1));
        refunds.voided(moderator, f12.id());
        assertThat(refunds.refundRows(f12.id()).getLast().state()).isEqualTo(WITHDRAWN);
        expectCustomer(customerPayment(refunds.account(k, f12.id())), null, false, REJECTED, null, REASON,
                MARKUP_REASON, null);
    }

    /** A plain Order of {@code customer} (guest when absent) recorded at payable plus {@code excess} with a note. */
    private ManualReviewTestApi.Placed excessOrder(DispatchTestApi.Person d1, BigDecimal excess,
                                                   CatalogTestApi.Actor... customer) throws Exception {
        var order = collections.deliveredOrder(PLAIN, customer.length == 0 ? null : customer[0], moderator, d1);
        refunds.record(moderator, order.id(), collections.payable(order.id()).add(excess), NOTE);
        return order;
    }

    /** The (1) shape: the customer request rejected after a void and an excess re-record, opening the excess request. */
    private RefundTestApi.Pending deferred(RefundTestApi.Pending pending) throws Exception {
        refunds.voided(moderator, pending.id());
        refunds.record(moderator, pending.id(), pending.paid().add(FOUR), NOTE);
        refunds.rejected(admin, pending.id(), "  " + MARKUP_REASON + " ");
        assertThat(refunds.refundRows(pending.id()).getLast().source()).isEqualTo(EXCESS);
        return pending;
    }

    /** The (2) shape up to c2: X1 rejected, R1 pending across a void and a re-record with excess. */
    private ManualReviewTestApi.Placed acrossCollections(CatalogTestApi.Actor k, DispatchTestApi.Person d1)
            throws Exception {
        var order = excessOrder(d1, FOUR, k);
        refunds.rejected(moderator, order.id(), "Excess kept by agreement.");
        accountBody(refunds.submit(k, order.id(), REASON));
        refunds.voided(moderator, order.id());
        assertThat(refunds.refundRows(order.id()).getLast().state()).as("R1 stays pending").isEqualTo(PENDING);
        refunds.record(moderator, order.id(), collections.payable(order.id()).add(FOUR), NOTE);
        assertThat(refunds.refundRows(order.id())).as("none opens while R1 is open").hasSize(2);
        return order;
    }

    /** The customer submit through the Order's own route, as its payment. */
    private Map<String, Object> submit(ManualReviewTestApi.Placed order, String cookie) throws Exception {
        return customerPayment(cookie == null ? accountBody(refunds.submit(order.customer(), order.id(), REASON))
                : trackedBody(refunds.submitGuest(cookie, REASON)));
    }

    /** A void at the fresh version is refused with {@code 400}; the collection stays active; nothing written. */
    private void assertVoidRefused(String orderId) throws Exception {
        var before = refunds.written(orderId);
        assertError(collections.voidCollection(moderator, orderId, refunds.version(orderId),
                CodCollectionTestApi.REASON), 400, "INVALID_REQUEST");
        assertThat(refunds.written(orderId)).isEqualTo(before);
        assertThat(collections.activeRows(orderId)).hasSize(1);
    }

    private String checkoutStaffBody(String orderId) throws Exception {
        var response = checkout.staffDetail(moderator, orderId);
        RefundTestApi.staffDetail(response);
        return response.body();
    }
}
