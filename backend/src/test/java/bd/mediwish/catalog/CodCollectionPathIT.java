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
import java.time.Instant;
import java.util.List;

import static bd.mediwish.catalog.CodCollectionTestApi.COLLECTED;
import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.NOT_COLLECTED;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.entries;
import static bd.mediwish.catalog.CodCollectionTestApi.expectPayment;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-02 (C8, K1–K5; AC1–AC3) on real PostgreSQL: each path to a collection end state, step by step.
 * After every step the staff detail {@code payment} is the C4 shape with the expected state and the C8 read seam (the
 * collected amount read after the Order row lock) gives the same figure. Returned, Cancelled and never-collected
 * Orders read zero; a correction (record, void, record again) changes the figure only through the one active entry.
 * Ticket 35 (W21): in the correction each record above the total opens an excess request and the void withdraws it.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@DisplayName("IT-42-02 collection path matrix (@cross-37-42, @cross-40-42, @cross-41-42)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionPathIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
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

    // IT-42-02: a Success
    @Test
    void deliveredThenCollected() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        shows(id, NOT_COLLECTED, "0.00", 0);
        collections.recorded(moderator, id, null, null);
        shows(id, COLLECTED, text(collections.payable(id)), 1);
        assertThat(collections.status(id)).isEqualTo(DELIVERED);
    }

    // IT-42-02: b Second attempt: out, failed, retry, delivered, then recorded
    @Test
    void aSecondAttemptIsCollectedAndTheRecordLeavesTheHistoryAlone() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        shows(id, NOT_COLLECTED, "0.00", 0);
        Instant pickedUp = dispatch.dispatchedAt(id);
        outcomes.retried(moderator, id, d1);
        // StaffOrderRepository MARK_RETRY sets Out and the assignee without touching dispatched_at, so the earliest
        // accepted collection time stays the first pickup minute.
        assertThat(dispatch.dispatchedAt(id)).as("a retry keeps the first pickup time").isEqualTo(pickedUp);
        shows(id, NOT_COLLECTED, "0.00", 0);
        assertThat(outcomes.delivered(d1.session(), id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(collections.status(id)).isEqualTo(DELIVERED);
        shows(id, NOT_COLLECTED, "0.00", 0);
        var history = outcomes.statusEvents(id);
        assertThat(history).extracting(DeliveryOutcomeTestApi.StatusEvent::transition).endsWith(
                "OUT_FOR_DELIVERY>FAILED_DELIVERY", "FAILED_DELIVERY>OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY>DELIVERED");

        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version, payable,
                collections.pickupMinute(id), null));
        assertThat(shown).containsEntry("version", (int) version + 1).containsEntry("status", DELIVERED);
        assertThat(expectPayment(shown)).containsEntry("state", COLLECTED).containsEntry("collected", text(payable));
        assertThat(outcomes.statusEvents(id)).as("a collection writes no status row").isEqualTo(history);
        assertThat(dispatch.dispatchedAt(id)).isEqualTo(pickedUp);
        shows(id, COLLECTED, text(payable), 1);
    }

    // IT-42-02: c Returned
    @Test
    void aReturnedOrderCannotBeCollected() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var returned = outcomes.failedOrder(PLAIN, null, moderator, d1);
        assertThat(outcomes.returned(moderator, returned.id(), review.version(returned.id())).statusCode()).isEqualTo(200);
        assertThat(collections.status(returned.id())).isEqualTo(RETURNED);
        var written = collections.written(returned.id());
        assertError(collections.recordCollection(moderator, returned.id(), review.version(returned.id()),
                collections.payable(returned.id()), Instant.now(), null), 409, "STALE_UPDATE");
        assertThat(collections.written(returned.id())).isEqualTo(written);
        shows(returned.id(), NOT_COLLECTED, "0.00", 0);
    }

    // IT-42-02: d Cancelled by a rejected review
    @Test
    void aCancelledOrderCannotBeCollected() throws Exception {
        var cancelled = review.flagged(null);
        assertThat(review.reject(moderator, cancelled.id(), review.version(cancelled.id()), "Synthetic reason")
                .statusCode()).isEqualTo(200);
        assertThat(collections.status(cancelled.id())).isEqualTo("CANCELLED");
        assertError(collections.recordCollection(moderator, cancelled.id(), review.version(cancelled.id()),
                collections.payable(cancelled.id()), Instant.now(), null), 409, "STALE_UPDATE");
        assertThat(collections.collectionRows(cancelled.id())).isEmpty();
        shows(cancelled.id(), NOT_COLLECTED, "0.00", 0);
    }

    // IT-42-02: e Approved review
    @Test
    void anApprovedReviewOrderIsCollectedAtItsApprovedTotal() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(APPROVED, null, moderator, d1).id();
        var reviewRows = review.reviewRows(id);
        BigDecimal payable = collections.payable(id);
        collections.recorded(moderator, id, null, null);
        assertThat(review.reviewRows(id)).as("review rows unchanged").isEqualTo(reviewRows);
        assertThat(collections.activeRows(id)).singleElement()
                .satisfies(row -> assertThat(row.amount()).isEqualTo(text(payable)));
        shows(id, COLLECTED, text(payable), 1);
    }

    // IT-42-02: f Guest Order
    @Test
    void aGuestOrderIsCollectedLikeAnyOther() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var guest = collections.deliveredOrder(PLAIN, null, moderator, d1);
        assertThat(guest.guest()).isTrue();
        collections.recorded(admin, guest.id(), null, null);
        shows(guest.id(), COLLECTED, text(collections.payable(guest.id())), 1);
    }

    // IT-42-02: g Delivered, never collected
    @Test
    void aDeliveredOrderNeverCollectedReadsZero() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        shows(id, NOT_COLLECTED, "0.00", 0);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo("0");
    }

    // IT-42-02: h Correction: record, void, record again
    @Test
    void aCorrectionChangesTheFigureOnlyThroughTheActiveEntry() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        BigDecimal payable = collections.payable(id);
        BigDecimal tenfold = payable.multiply(BigDecimal.TEN);
        BigDecimal right = payable.add(new BigDecimal("4.00"));

        collections.recorded(moderator, id, tenfold, NOTE);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(tenfold);
        assertThat(expectPayment(collections.detail(moderator, id))).containsEntry("collected", text(tenfold))
                .containsEntry("excess", text(tenfold.subtract(payable)))
                .containsEntry("openRefund", text(tenfold.subtract(payable)));
        assertThat(requests(id)).containsExactly("PENDING_REVIEW " + text(tenfold.subtract(payable)));

        var voided = CodCollectionTestApi.detail(collections.voidCollection(admin, id, review.version(id), REASON));
        assertThat(expectPayment(voided)).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00")
                .containsEntry("openRefund", "0.00").containsEntry("refundable", "0.00");
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo("0");
        assertThat(requests(id)).as("the void withdraws the excess request")
                .containsExactly("WITHDRAWN " + text(tenfold.subtract(payable)));

        collections.recorded(admin, id, right, NOTE);
        var shown = collections.detail(moderator, id);
        assertThat(expectPayment(shown)).containsEntry("state", COLLECTED).containsEntry("collected", text(right))
                .containsEntry("excess", "4.00").containsEntry("openRefund", "4.00")
                .containsEntry("refundable", text(payable));
        assertThat(requests(id)).as("the new record opens a new excess request")
                .containsExactly("WITHDRAWN " + text(tenfold.subtract(payable)), "PENDING_REVIEW 4.00");
        assertThat(entries(shown)).hasSize(2);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(right);
        assertThat(collections.activeRows(id)).hasSize(1);
    }

    /** Ticket 35: the Order's {@code COLLECTION_EXCESS} request rows as {@code state amount}, oldest first. */
    private List<String> requests(String id) throws Exception {
        return api.database().query("SELECT state || ' ' || requested_amount::text FROM refund_requests WHERE "
                + "order_id = ?::uuid AND source = 'COLLECTION_EXCESS' ORDER BY order_version",
                row -> row.getString(1), id);
    }

    /** The staff detail is C4-shaped with {@code state}, {@code collected} and {@code entries}; the C8 seam agrees. */
    private void shows(String id, String state, String collected, int entryCount) throws Exception {
        var shown = collections.detail(moderator, id);
        assertThat(expectPayment(shown)).containsEntry("state", state).containsEntry("collected", collected);
        assertThat(entries(shown)).hasSize(entryCount);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(collected);
    }
}
