package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.Map;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.ManualReviewTestApi.latestReview;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-02 (I1; C2, C4, C5; AC1, AC2): the review part of the dispatch gate, read as Tickets 39 and 40 will
 * read it ({@code ReviewState.permitsDispatch()} of the staff detail, P1). An unreviewed flagged Order is blocked, an
 * approval of the current contents revision opens the gate, a new contents revision (seeded by SQL, P2) closes it
 * again until a new approval, a rejection closes it for good, and an unflagged Order is never blocked by review.
 * An unflagged-line change (Ticket 39) and a late payment (release 1 is COD only) are not exercisable here.
 * Cross-story: 34.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewDispatchGateIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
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

    // IT-37-02: a missing approval, b approved current revision
    @Test
    void onlyAnApprovalOfTheCurrentRevisionOpensTheGate() throws Exception {
        var order = review.flagged(notifications.customer(false).actor());
        assertThat(checkout.staffConfirm(moderator, order.id(), Map.of("version", 0)).statusCode()).isEqualTo(200);
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "PENDING");
        assertThat(review.dispatchEligible(moderator, order.id())).as("confirmed but unreviewed").isFalse();

        assertThat(review.approve(moderator, order.id(), 1).statusCode()).isEqualTo(200);
        assertThat(review.dispatchEligible(moderator, order.id())).isTrue();
        var shown = review.detail(moderator, order.id());
        assertThat(latestReview(shown)).containsEntry("contentsRevision", 1);
        assertThat(review.contentsRevision(order.id())).isOne();
        assertThat(review.reviewRows(order.id())).singleElement()
                .satisfies(row -> assertThat(row.orderVersion()).isEqualTo(review.version(order.id())).isEqualTo(2));
    }

    // IT-37-02: c stale approval (C5)
    @Test
    void aNewContentsRevisionRequiresARenewedApproval() throws Exception {
        var order = review.flagged(null);
        assertThat(review.approve(moderator, order.id(), 0).statusCode()).isEqualTo(200);
        assertThat(review.dispatchEligible(moderator, order.id())).isTrue();
        long approvedVersion = review.version(order.id());

        review.setContentsRevision(order.id(), 2);
        var stale = review.detail(moderator, order.id());
        assertThat(stale).containsEntry("review", "PENDING");
        assertThat(review.dispatchEligible(moderator, order.id())).as("approval of revision 1 is stale").isFalse();
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, order.id())).as("back in the Review queue").isNotNull();
        assertThat(items(stale, "reviews")).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("decision", "APPROVED")
                        .containsEntry("contentsRevision", 1));

        assertError(review.approve(moderator, order.id(), approvedVersion), 409, "STALE_UPDATE");
        long current = review.version(order.id());
        assertThat(current).isEqualTo(approvedVersion + 1);
        assertThat(review.approve(moderator, order.id(), current).statusCode()).isEqualTo(200);
        assertThat(review.dispatchEligible(moderator, order.id())).isTrue();
        assertThat(review.reviewRows(order.id())).extracting(ManualReviewTestApi.ReviewRow::contentsRevision)
                .containsExactly(1, 2);
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, order.id())).isNull();
    }

    // IT-37-02: e rejected (C4)
    @Test
    void aRejectionClosesTheGateForGood() throws Exception {
        var order = review.flagged(null);
        assertThat(review.reject(moderator, order.id(), 0, "Synthetic: not suitable").statusCode()).isEqualTo(200);
        assertThat(review.dispatchEligible(moderator, order.id())).isFalse();
        assertError(review.approve(moderator, order.id(), review.version(order.id())), 409, "STALE_UPDATE");
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "REJECTED")
                .containsEntry("status", "CANCELLED");
    }

    // IT-37-02: f not required
    @Test
    void reviewNeverBlocksAnUnflaggedOrder() throws Exception {
        var order = review.plain(null);
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "NOT_REQUIRED");
        assertThat(review.dispatchEligible(moderator, order.id())).isTrue();
    }
}
