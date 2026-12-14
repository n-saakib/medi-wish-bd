package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTED;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-03 (R1, C16 to C19; implementation plan sections 5.2, 6, D12, D13): an approval alone moves nothing;
 * a Refund counts once in every figure and in the next request's cap; the collection cannot be voided once a Refund
 * exists; the excess an earlier Refund returned is not asked for again. Written test-first: red until the feature
 * exists.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-36-03 refund record R1 (@cross-35-36, @cross-42-36)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordRegressionIT {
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

    // IT-36-03a: an approval alone is not a Refund (C16)
    @Test
    void anApprovalAloneRefundsNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00");
        String id = order.id();
        var staff = refunds.staffDetail(moderator, id);
        assertThat(figures(staff)).containsExactly("0.00", "200.00", "840.00", "0.01", false);
        expectCustomer(customerPayment(refunds.account(k, id)), LOG_TOTAL, "0.00", false, APPROVED, "200.00", REASON,
                null, null, null);
        assertThat(refunds.completedSum(id)).isEqualByComparingTo("0");
        assertThat(refunds.refundRecords(id)).isEmpty();
        assertThat(refunds.events(id, "REFUND_COMPLETED")).isZero();
        assertThat(RefundTestApi.refunds(staff).getFirst()).containsEntry("state", APPROVED).containsEntry("refund", null);
    }

    // IT-36-03b: a Refund counts once (R1)
    @Test
    void aRefundCountsOnceInEveryFigureAndInTheNextCap() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00");
        String id = order.id();
        var money = refunds.collectedMoney(id);
        refunds.recordedRefund(moderator, id, "200.00", null);

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).as("C - R, not C").isEqualTo("840.00");
        refunds.approved(moderator, id, "300.00");
        refunds.recordedRefund(moderator, id, "250.00", NOTE);

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).as("C - R").isEqualTo("590.00");
        var before = refunds.written(id);
        assertError(refunds.approve(moderator, id, refunds.version(id), "590.01", DECISION), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).as("the cap is C - R").isEqualTo(before);

        var staff = refunds.staffDetail(moderator, id);
        assertThat(figures(staff).getFirst()).as("staff refunded").isEqualTo("450.00");
        assertThat(object(staff.get("payment"))).containsEntry("refundable", "0.00");
        var payment = object(refunds.account(k, id).get("payment"));
        assertThat(payment).containsEntry("refunded", "450.00");
        assertThat(refunds.completedSum(id)).isEqualByComparingTo("450.00");
        assertThat(refunds.collectedMoney(id)).as("no collected money moved").isEqualTo(money);
    }

    // IT-36-03c: no void once a Refund exists (C18)
    @Test
    void theCollectionCannotBeVoidedAfterARefund() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, id, "200.00", null);
        assertThat(refunds.openRequests(id)).as("no open approval, R > 0").isZero();
        var money = refunds.collectedMoney(id);
        var written = refunds.written(id);
        for (var actor : new CatalogTestApi.Actor[]{moderator, admin}) {
            assertError(collections.voidCollection(actor, id, refunds.version(id), CodCollectionTestApi.REASON), 400,
                    "INVALID_REQUEST");
        }
        assertThat(refunds.written(id)).isEqualTo(written);
        assertThat(collections.activeRows(id)).as("the collection stays active").hasSize(1);
        assertThat(refunds.collectedMoney(id)).isEqualTo(money);
    }

    // IT-36-03d: the excess an earlier Refund returned (C19, D5)
    @Test
    void anExcessAlreadyRefundedIsNotAskedForAgain() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var pending = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL);
        String id = pending.id();
        refunds.voided(moderator, id);
        assertThat(refunds.refundRows(id).getLast().state()).as("the customer request stays pending")
                .isEqualTo(RefundTestApi.PENDING);
        BigDecimal sent = new BigDecimal("1100.00");
        refunds.record(moderator, id, sent, NOTE);
        assertThat(refunds.refundRows(id)).as("no excess request opens beside the open one").hasSize(1);
        assertThat(figures(refunds.staffDetail(moderator, id)).get(3)).as("the unreturned excess")
                .isEqualTo("60.00");

        var approved = refunds.approved(moderator, id, "100.00");
        assertThat(figures(approved).get(3)).as("min(excess, approval) while approved").isEqualTo("60.00");
        var before = refunds.written(id);
        assertError(refunds.recordRefund(moderator, id, recordBody(refunds.version(id), "59.99",
                dhakaToday().toString(), syntheticRefundReference(), NOTE)), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).isEqualTo(before);

        var shown = refunds.recordedRefund(moderator, id, "60.00", NOTE);
        assertThat(RefundTestApi.refunds(shown).getFirst()).containsEntry("state", COMPLETED)
                .containsEntry("approvedAmount", "100.00");
        assertThat(refunds.completedSum(id)).isEqualByComparingTo("60.00");
        assertThat(refunds.openRequests(id)).as("the rest of the approval closes").isZero();

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).isEqualTo("1040.00");
        assertThat(figures(refunds.staffDetail(moderator, id)).get(3)).as("the excess is returned").isEqualTo("0.01");
        refunds.rejected(moderator, id, REJECTION);
        assertThat(refunds.refundRows(id)).as("rejecting opens no deferred excess request").hasSize(2);
        var payment = customerPayment(refunds.account(k, id));
        expectCustomer(payment, "1100.00", "60.00", true, REJECTED, null, REASON, REJECTION, null, null);
    }
}
