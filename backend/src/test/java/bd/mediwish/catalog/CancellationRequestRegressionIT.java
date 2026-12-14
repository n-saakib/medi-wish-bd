package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.List;

import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.CancellationRequestTestApi.STORE_CAUSED;
import static bd.mediwish.catalog.CancellationRequestTestApi.requestBody;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticCoordinationNote;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticRequestNote;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 43 IT-43-05 rows a to e (R1; K8): a Cancellation Request or coordination note moves no money and no line, so
 * the inputs the later Most Sold ticket reads (status, quantities, dispatched snapshot, active collection) are
 * unchanged. The backend R1 fingerprint ({@code CancellationRequestTestApi.r1Fingerprint}) is taken after every Order
 * is built and compared across each command; only {@code orders.version} and the request and note rows may change.
 * Delivered and Returned are reached only by an outcome command (D8). Release 1 is cash on delivery: a Returned parcel
 * was never collected, so no refund obligation exists (implementation plan 2.1). Written test-first: red until the
 * Ticket 43 implementation lands.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-43-05 a request moves no money, line or stock (@cross-35-43, @cross-39-43, @cross-41-43, "
        + "@cross-42-43)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRequestRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CancellationTestApi cancels;
    private OrderRevisionTestApi revisions;
    private CancellationRequestTestApi requests;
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
        collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
        cancels = new CancellationTestApi(outcomes);
        revisions = new OrderRevisionTestApi(cancels);
        requests = new CancellationRequestTestApi(cancels);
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

    // IT-43-05: a request and notes alone (K8)
    @Test
    @DisplayName("IT-43-05a A request and three notes on an Out Order, and a request on a Failed Order, change only "
            + "the version and the request rows")
    void aRequestAndNotesAloneChangeNothingButTheVersionAndTheirOwnRows() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var out = requests.outOrder(k, moderator, d1);
        var failed = requests.failedOrder(null, moderator, d1);
        var catalog = outcomes.catalogFingerprint();
        var outboxBefore = requests.outbox(out.id());

        var outBefore = requests.r1Fingerprint(out.id());
        var outSnapshot = outcomes.dispatchedSnapshot(out.id());
        long version = review.version(out.id());
        requests.requestedOrder(moderator, out, CUSTOMER_REQUEST);
        for (int i = 0; i < 3; i++) requests.noted(i == 1 ? admin : moderator, out.id(), syntheticCoordinationNote());
        assertThat(review.version(out.id())).as("one bump per command").isEqualTo(version + 4);
        assertThat(requests.r1Fingerprint(out.id())).as("backend R1 fingerprint of the Out Order")
                .isEqualTo(outBefore);
        assertThat(requests.status(out.id())).isEqualTo(OUT);
        assertThat(outcomes.dispatchedSnapshot(out.id())).isEqualTo(outSnapshot);
        assertThat(requests.cancelRequestRows(out.id()).notes()).hasSize(3);

        var failedBefore = requests.r1Fingerprint(failed.id());
        requests.requestedOrder(admin, failed, STORE_CAUSED);
        assertThat(requests.r1Fingerprint(failed.id())).as("backend R1 fingerprint of the Failed Order")
                .isEqualTo(failedBefore);
        assertThat(requests.status(failed.id())).isEqualTo(FAILED);
        assertThat(outcomes.statusNotes(failed.id())).as("the failure note is kept")
                .containsExactly(DeliveryOutcomeTestApi.NOTE);

        assertThat(outcomes.catalogFingerprint()).as("catalog, discounts and any stock table: no restock")
                .isEqualTo(catalog);
        assertThat(requests.outbox(out.id())).as("a request and notes write no notice").isEqualTo(outboxBefore);
    }

    // IT-43-05: b collected money is not reversed (K8)
    @Test
    @DisplayName("IT-43-05b A request on a collected Order with a pending refund request is refused and reverses "
            + "nothing")
    void aRequestOnACollectedOrderWithAPendingRefundIsRefusedAndMoneyStaysPut() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var pending = refunds.pendingRequest(k, moderator, d1);
        String id = pending.id();
        var control = requests.outOrder(null, moderator, d1);

        var collection = collections.collectionText(id);
        var refundRows = refunds.refundText(id);
        var money = review.moneyFingerprint(id);
        var r1 = requests.r1Fingerprint(id);
        requests.refusedRequest(moderator, id, requestBody(review.version(id), CUSTOMER_REQUEST,
                syntheticRequestNote()), 409, "STALE_UPDATE");
        requests.refusedRequest(admin, id, requestBody(review.version(id), STORE_CAUSED, syntheticRequestNote()),
                409, "STALE_UPDATE");
        assertThat(collections.collectionText(id)).as("collection").isEqualTo(collection);
        assertThat(refunds.refundText(id)).as("the pending refund request").isEqualTo(refundRows);
        assertThat(refunds.openRequests(id)).isOne();
        assertThat(review.moneyFingerprint(id)).as("money fingerprint").isEqualTo(money);
        assertThat(requests.r1Fingerprint(id)).isEqualTo(r1);
        assertThat(requests.cancelRequestRows(id).request()).isNull();

        requests.requestedOrder(moderator, control, CUSTOMER_REQUEST);                  // positive control
    }

    // IT-43-05: c a revision is still frozen after dispatch (K8; LIFE-REV)
    @Test
    @DisplayName("IT-43-05c A revised-then-dispatched Order with a request: revise is still refused and the "
            + "dispatched revision stays")
    void aRevisedThenDispatchedOrderWithARequestStaysFrozen() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        revisions.revised(moderator, id, to(pack, 2));
        revisions.ready(moderator, order, d1, false);
        dispatch.pickedUp(d1, id);
        var r1 = requests.r1Fingerprint(id);
        var dispatched = dispatch.dispatchedRevision(id);
        var revisionRows = revisions.revisionText(id);
        int number = revisions.revisionNumber(id);

        requests.requestedOrder(admin, order, CUSTOMER_REQUEST);
        revisions.refusedNow(moderator, id, List.of(change(pack, 1)), 409, "STALE_UPDATE");

        assertThat(dispatch.dispatchedRevision(id)).as("dispatched revision").isEqualTo(dispatched);
        assertThat(revisions.revisionText(id)).as("revision rows").isEqualTo(revisionRows);
        assertThat(revisions.revisionNumber(id)).isEqualTo(number);
        assertThat(requests.r1Fingerprint(id)).as("backend R1 fingerprint").isEqualTo(r1);
        assertThat(requests.status(id)).isEqualTo(OUT);
    }

    // IT-43-05: d the Delivered branch, then the Ticket 42 collection (K8, AC4)
    @Test
    @DisplayName("IT-43-05d Delivered despite the request still takes the Ticket 42 collection of the payable")
    void deliveredDespiteTheRequestStillAcceptsTheCollectionOfThePayable() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var order = requests.outOrder(k, moderator, d1);
        String id = order.id();
        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);

        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), id, review.version(id)));
        assertThat(requests.status(id)).isEqualTo(DELIVERED);
        assertThat(object(requests.staffView(moderator, id).get("cancellationRequest")))
                .containsEntry("outcome", DELIVERED);

        var shown = collections.recorded(moderator, id, null, null);
        assertThat(CodCollectionTestApi.expectPayment(shown)).containsEntry("state", CodCollectionTestApi.COLLECTED);
        assertThat(collections.activeRows(id)).as("one active collection").hasSize(1);
        assertThat(refunds.refundRows(id)).as("no refund request").isEmpty();
        assertThat(requests.cancelRequestRows(id).request()).as("the request row is untouched").isNotNull();
    }

    // IT-43-05: e Returned writes no money (K8, K6)
    @Test
    @DisplayName("IT-43-05e Returned from Out after a request writes no collection or refund row")
    void returnedFromOutAfterARequestWritesNoMoneyRow() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(null, moderator, d1);
        String id = order.id();
        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
        var money = review.moneyFingerprint(id);
        var snapshot = outcomes.dispatchedSnapshot(id);

        var shown = requests.staffDetail(outcomes.returned(admin, id, review.version(id)));
        assertThat(shown).containsEntry("status", RETURNED);
        assertThat(object(shown.get("cancellationRequest"))).containsEntry("outcome", RETURNED);
        assertThat(collections.collectionText(id)).as("no cod_collections row").isEmpty();
        assertThat(refunds.refundText(id)).as("no refund_requests row").isEmpty();
        assertThat(review.moneyFingerprint(id)).as("money fingerprint").isEqualTo(money);
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
    }
}
