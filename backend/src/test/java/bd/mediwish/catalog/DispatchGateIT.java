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
import java.util.Map;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.ManualReviewTestApi.latestReview;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 (I1; K5, K6; AC1, AC2): the dispatch gate on real PostgreSQL, tried with the assignee's real pickup. Only
 * an approval of the current contents revision opens it: a pending review, the catalog flag switched off, every
 * cancellation cutoff value and an approval of older contents leave it closed ({@code 409} at the current version,
 * {@code pickupAllowed} false, nothing written, no dispatched revision). The dispatched snapshot never changes
 * afterwards; an assignee who is no longer eligible cannot pick up and staff reassign; decisions and assignments
 * outlive the demotion of their author. Cross-story: 08, 14, 37, 38, 39.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@DisplayName("IT-40-02 dispatch gate (@cross-37-40)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchGateIT {
    private static final String REASON = "Synthetic: prescription missing";
    private static final String CUTOFF_ROUTE = "/api/admin/settings/cancellation-cutoff";
    private static final String DEFAULT_CUTOFF = "READY_FOR_DELIVERY";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private OrderRevisionTestApi revisions;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        revisions = new OrderRevisionTestApi(new CancellationTestApi(new DeliveryOutcomeTestApi(dispatch)));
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

    // IT-40-02: b flagged pending, c approved current; IT-37-02: a, b; IT-40-04: d catalog flag off (@cross-14-40);
    // IT-38-04: g no cutoff value opens the gate (K16; @cross-38-40)
    @Test
    void onlyAnApprovalOfTheCurrentRevisionOpensTheGate() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var product = review.flaggedProduct();
        var order = review.place(null, line(product.get("id"), 1));
        String id = order.id();
        assertThat(checkout.staffConfirm(moderator, id, Map.of("version", review.version(id))).statusCode())
                .isEqualTo(200);
        dispatch.markReady(order, moderator, d1);                       // Ready does not wait for the review
        assertThat(review.detail(moderator, id)).containsEntry("status", READY).containsEntry("review", "PENDING");
        assertThat(review.reviewRows(id)).isEmpty();

        assertClosed("review pending", d1, id);
        assertThat(api.edit(admin, product, Map.of("requireValidation", false)))
                .containsEntry("requireValidation", false);
        assertClosed("flag switched off", d1, id);
        assertThat(api.database().single("SELECT cancellation_cutoff FROM store_settings WHERE id = 1", String.class))
                .as("starts at the default").isEqualTo(DEFAULT_CUTOFF);
        try {
            for (String cutoff : List.of("CONFIRMED", READY, "OUT_FOR_DELIVERY")) {
                assertThat(api.send("PUT", CUTOFF_ROUTE, admin, Map.of("cutoff", cutoff)).statusCode())
                        .as("cutoff %s", cutoff).isEqualTo(200);
                assertClosed("cutoff " + cutoff, d1, id);
            }
        } finally {
            assertThat(api.send("PUT", CUTOFF_ROUTE, admin, Map.of("cutoff", DEFAULT_CUTOFF)).statusCode())
                    .as("default restored").isEqualTo(200);
        }
        assertThat(review.detail(moderator, id)).containsEntry("review", "PENDING");

        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(review.reviewRows(id)).singleElement().satisfies(row -> {
            assertThat(row.contentsRevision()).isOne();
            assertThat(row.orderVersion()).isEqualTo(review.version(id));
        });
        assertThat(latestReview(review.detail(moderator, id))).containsEntry("contentsRevision", 1);
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", true);
        dispatch.pickedUp(d1, id);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(review.contentsRevision(id)).isOne();
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
    }

    // IT-39-04g: a material revision re-gates a Ready approved Order (@cross-39-40; AC4); IT-37-02: c (C5);
    // IT-40-02: d stale approval; IT-40-04: c old review
    @Test
    void revisionRegatesReadyOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var products = revisions.revisionProducts();
        var order = revisions.flaggedMixedOrder(products, api.actor("CUSTOMER"));
        String id = order.id();
        revisions.ready(moderator, order, d1, true);
        int contents = review.contentsRevision(id);
        assertThat(contents).isOne();
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", true);
        assertThat(dispatch.dispatchedRevision(id)).isNull();
        long beforeRevision = review.version(id);

        revisions.revised(admin, id, OrderRevisionTestApi.to(revisions.lineOf(id, products.flagged()), 1));
        assertThat(review.contentsRevision(id)).isEqualTo(contents + 1);
        assertClosed("revised", d1, id);
        var stale = review.detail(moderator, id);
        assertThat(stale).containsEntry("review", "PENDING");
        assertThat(items(stale, "reviews")).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("decision", "APPROVED").containsEntry("contentsRevision", 1));
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, id)).as("back in the Review queue").isNotNull();
        var written = dispatch.written(id);
        assertError(review.approve(moderator, id, beforeRevision), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).isEqualTo(written);

        // Positive control: after re-approval at the then-current version the same assignee picks it up.
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(review.reviewRows(id)).extracting(ManualReviewTestApi.ReviewRow::contentsRevision)
                .as("the first approval is kept").containsExactly(1, 2);
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, id)).isNull();
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", true);
        dispatch.pickedUp(d1, id);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(contents + 1);
    }

    // IT-40-02: c, g snapshot kept; IT-40-01: g after dispatch (@cross-34-40)
    @Test
    void aDispatchedOrderStaysAsItWasWithItsReviewPendingAgain() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        var item = dispatch.pickedUp(d1, id);
        int approved = review.reviewRows(id).getLast().contentsRevision();
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(approved).isEqualTo(review.contentsRevision(id));

        // The recorded snapshot survives every later command, each refused at the current version.
        Integer revision = dispatch.dispatchedRevision(id);
        var at = dispatch.dispatchedAt(id);
        var lines = dispatch.lineRows(id);
        // Ticket 39 stand-in (no command revises a dispatched Order): PENDING again.
        review.setContentsRevision(id, review.contentsRevision(id) + 1);
        long version = review.version(id);
        var before = dispatch.written(id);
        var reviews = review.reviewRows(id);
        assertError(review.approve(moderator, id, version), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, id, version, REASON), 409, "STALE_UPDATE");
        assertError(dispatch.ready(moderator, id, version, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, id, version, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d1.session(), id, version), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).as("no review, status or outbox row").isEqualTo(before);
        assertThat(review.reviewRows(id)).isEqualTo(reviews);
        assertThat(review.version(id)).isEqualTo(version);
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(revision);
        assertThat(dispatch.dispatchedAt(id)).isEqualTo(at);
        assertThat(dispatch.lineRows(id)).isEqualTo(lines);
        assertThat(items(dispatch.item(d1.session(), OUT, id), "lines")).isEqualTo(items(item, "lines"));
        assertThat(review.statusChanges(id)).containsExactly("PLACED>CONFIRMED", "CONFIRMED>READY_FOR_DELIVERY",
                "READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
    }

    // IT-40-04: b revoked role, e closure-requested, f promoted assignee (@cross-08-40)
    @Test
    @DisplayName("IT-40-04 no stale authority dispatches (@cross-37-40, @cross-08-40, @cross-14-40, @cross-38-40, "
            + "@cross-39-40)")
    void anAssigneeWhoIsNoLongerEligibleCannotPickUpAndStaffReassign() throws Exception {
        var customerNow = dispatch.deliveryPerson();
        String first = dispatch.readyOrder(PLAIN, null, moderator, customerNow).id();
        dispatch.changeRole(admin, customerNow.id(), "CUSTOMER");
        var before = dispatch.written(first);
        assertError(dispatch.pickup(customerNow.session(), first, review.version(first)), 401,
                "AUTHENTICATION_REQUIRED");
        var customer = dispatch.signIn(customerNow);
        assertError(dispatch.pickup(customer, first, review.version(first)), 403, "ACCESS_DENIED");
        assertError(dispatch.deliveryOrders(customer, "?status=" + READY), 403, "ACCESS_DENIED");
        assertReassigned("became a Customer", first, customerNow, before);

        var moderatorNow = dispatch.deliveryPerson();
        String second = dispatch.readyOrder(PLAIN, null, moderator, moderatorNow).id();
        dispatch.changeRole(admin, moderatorNow.id(), "MODERATOR");
        before = dispatch.written(second);
        assertError(dispatch.pickup(moderatorNow.session(), second, review.version(second)), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(dispatch.pickup(dispatch.signIn(moderatorNow), second, review.version(second)), 404, "NOT_FOUND");
        assertReassigned("became a Moderator", second, moderatorNow, before);

        var closing = dispatch.deliveryPerson();
        String third = dispatch.readyOrder(PLAIN, null, moderator, closing).id();
        dispatch.accountState(closing.id(), "CLOSURE_REQUESTED");
        before = dispatch.written(third);
        assertError(dispatch.pickup(closing.session(), third, review.version(third)), 404, "NOT_FOUND");
        assertReassigned("closing account", third, closing, before);
    }

    // IT-40-04: what a staff member decided stays after their role ends (@cross-08-40)
    @Test
    void decisionsAndAssignmentsOutliveTheDemotionOfTheirAuthor() throws Exception {
        var second = dispatch.person("MODERATOR");
        var d1 = dispatch.deliveryPerson();
        var a = dispatch.confirmed(APPROVED, null, second.session());
        dispatch.markReady(a, second.session(), d1);
        var b = review.flagged(null);
        notifications.drain();
        assertThat(review.reject(second.session(), b.id(), review.version(b.id()), REASON).statusCode())
                .isEqualTo(200);
        var written = dispatch.written(a.id());

        dispatch.changeRole(admin, second.id(), "CUSTOMER");

        assertThat(dispatch.written(a.id())).isEqualTo(written);
        var shown = review.detail(moderator, a.id());
        assertThat(shown).containsEntry("status", READY).containsEntry("review", "APPROVED");
        assertThat(items(shown, "reviews")).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("actor", second.username()));
        assertThat(items(shown, "assignments")).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("actor", second.username()));
        assertThat(dispatch.item(d1.session(), READY, a.id())).containsEntry("pickupAllowed", true);

        var rejected = review.detail(moderator, b.id());
        assertThat(rejected).containsEntry("status", "CANCELLED").containsEntry("review", "REJECTED");
        assertThat(latestReview(rejected)).containsEntry("reason", REASON).containsEntry("actor", second.username());
        assertThat(NotificationTestApi.deliveries(api.database(), b.tracking(), "ORDER_REJECTED"))
                .as("not sent yet").isEmpty();
        notifications.runOnce(t0());
        notifications.runOnce(t0());
        var notice = notifications.delivery(b.tracking(), "ORDER_REJECTED", "SMS");
        assertThat(notice.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(notice.dedupeKey())).as("sent once").singleElement()
                .satisfies(call -> assertThat(call.text()).endsWith("Reason: " + REASON));

        dispatch.pickedUp(d1, a.id());
    }

    /** A closed gate at the current version: {@code 409}, the item says so, and nothing is written or dispatched. */
    private void assertClosed(String state, DispatchTestApi.Person assignee, String id) throws Exception {
        long version = review.version(id);
        assertThat(dispatch.item(assignee.session(), READY, id)).as(state).containsEntry("pickupAllowed", false)
                .containsEntry("version", (int) version);
        var before = dispatch.written(id);
        var answer = dispatch.pickup(assignee.session(), id, version);
        assertThat(answer.statusCode()).as(state).isEqualTo(409);
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).as("%s: no status or outbox row", state).isEqualTo(before);
        assertThat(dispatch.dispatchedRevision(id)).as(state).isNull();
        assertThat(review.version(id)).as(state).isEqualTo(version);
    }

    /**
     * After the refused pickups of {@code former}: nothing written, the Order still Ready with the assignee shown
     * {@code eligible: false} and not offered; staff give it to another person, who picks it up.
     */
    private void assertReassigned(String row, String id, DispatchTestApi.Person former, List<String> before)
            throws Exception {
        assertThat(dispatch.written(id)).as("%s: nothing written", row).isEqualTo(before);
        assertIneligible(row, id, former);
        var other = dispatch.deliveryPerson();
        assertThat(dispatch.assignment(moderator, id, review.version(id), other.id()).statusCode()).as(row)
                .isEqualTo(200);
        dispatch.pickedUp(other, id);
    }

    private void assertIneligible(String row, String id, DispatchTestApi.Person assignee)
            throws Exception {
        var shown = review.detail(moderator, id);
        assertThat(shown).as(row).containsEntry("status", READY);
        assertThat(object(shown.get("deliveryPerson"))).as(row).containsEntry("username", assignee.username())
                .containsEntry("eligible", false);
        assertThat(dispatch.pickerUsernames(moderator)).as(row).doesNotContain(assignee.username());
        assertThat(dispatch.assignee(id)).as(row).isEqualTo(assignee.username());
    }
}
