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

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-02 (I1; K5, K6; AC1, AC2): the dispatch gate matrix on real PostgreSQL. Each Order is ready for
 * DeliveryPerson D1, who attempts the pickup. A plain Order or an approval of the current contents revision passes;
 * a pending review or an approval of an older revision (Ticket 39 stand-in, {@code setContentsRevision}) is
 * {@code 409} at the current version with nothing written; a rejected Order or a non-assignee caller is {@code 404};
 * the dispatched snapshot never changes afterwards. Every gate refusal is sent at the version just read from D1's
 * list, whose item shows {@code pickupAllowed: false}.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@DisplayName("IT-40-02 dispatch gate (@cross-37-40)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchGateIT {
    private static final String REASON = "Synthetic: prescription missing";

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

    // IT-40-02: a plain
    @Test
    void aPlainOrderIsPickedUp() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", true);
        dispatch.pickedUp(d1, id);
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
    }

    // IT-40-02: b flagged pending
    @Test
    void aPendingReviewRefusesThePickupAtTheCurrentVersion() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        long sent = refusedByTheGate(d1, id);
        assertThat(review.detail(moderator, id)).containsEntry("status", READY).containsEntry("version", (int) sent);
    }

    // IT-40-02: c approved current, g snapshot kept
    @Test
    void anApprovalOfTheCurrentRevisionOpensTheGateAndTheSnapshotIsKept() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        var item = dispatch.pickedUp(d1, id);
        int approved = review.reviewRows(id).getLast().contentsRevision();
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(approved).isEqualTo(review.contentsRevision(id));

        // g: the recorded snapshot survives every later command, each refused at the current version.
        Integer revision = dispatch.dispatchedRevision(id);
        var at = dispatch.dispatchedAt(id);
        var lines = dispatch.lineRows(id);
        review.setContentsRevision(id, review.contentsRevision(id) + 1);       // Ticket 39 stand-in: PENDING again
        long version = review.version(id);
        var before = dispatch.written(id);
        assertError(review.approve(moderator, id, version), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, id, version, REASON), 409, "STALE_UPDATE");
        assertError(dispatch.ready(moderator, id, version, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, id, version, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d1.session(), id, version), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).as("no review, status or outbox row").isEqualTo(before);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(revision);
        assertThat(dispatch.dispatchedAt(id)).isEqualTo(at);
        assertThat(dispatch.lineRows(id)).isEqualTo(lines);
        assertThat(items(dispatch.item(d1.session(), OUT, id), "lines")).isEqualTo(items(item, "lines"));
        assertThat(review.statusChanges(id)).containsExactly("PLACED>CONFIRMED", "CONFIRMED>READY_FOR_DELIVERY",
                "READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
    }

    // IT-40-02: d stale approval
    @Test
    void anApprovalOfAnOlderRevisionNoLongerCounts() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(APPROVED, null, moderator, d1).id();
        assertThat(review.contentsRevision(id)).isOne();
        review.setContentsRevision(id, 2);
        refusedByTheGate(d1, id);

        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).as("re-approve rev 2")
                .isEqualTo(200);
        dispatch.pickedUp(d1, id);
        assertThat(review.reviewRows(id)).extracting(ManualReviewTestApi.ReviewRow::contentsRevision)
                .as("the first approval is kept").containsExactly(1, 2);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(2);
    }

    // IT-40-02: e rejected
    @Test
    void aRejectedOrderIsOutsideVisibility() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        assertThat(review.reject(moderator, id, review.version(id), REASON).statusCode()).isEqualTo(200);
        var before = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, review.version(id)), 404, "NOT_FOUND");
        assertThat(dispatch.written(id)).isEqualTo(before);
        assertThat(dispatch.listed(d1.session(), READY)).doesNotContain(id);
    }

    // IT-40-02: f non-assignee
    @Test
    void onlyTheAssigneePicksUp() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var before = dispatch.written(id);
        for (var other : List.of(d2.session(), moderator)) {
            assertError(dispatch.pickup(other, id, version), 404, "NOT_FOUND");
        }
        assertThat(dispatch.written(id)).isEqualTo(before);
        dispatch.pickedUp(d1, id);
        assertThat(dispatch.statusRow(id, OUT).actor()).isEqualTo(d1.username());
    }

    /** A gate refusal at the version read from D1's list: {@code 409}, nothing written; returns the sent version. */
    private long refusedByTheGate(DispatchTestApi.Person d1, String id) throws Exception {
        var item = dispatch.item(d1.session(), READY, id);
        assertThat(item).containsEntry("pickupAllowed", false);
        long sent = ((Number) item.get("version")).longValue();
        assertThat(sent).isEqualTo(review.version(id));
        var before = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, sent), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).as("no status or outbox row").isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(sent);
        return sent;
    }
}
