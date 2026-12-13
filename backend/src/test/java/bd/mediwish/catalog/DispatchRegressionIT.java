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

import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-04 (R1; K5, K6, K7; AC2, AC3): no stale authority dispatches. A revoked assignment, a revoked role,
 * a closure request or a promotion takes pickup away at once ({@code 404}, or {@code 401}/{@code 403} after a
 * demotion), leaving the Order Ready with {@code eligible: false} until staff reassign; an approval of an older
 * contents revision or a later catalog flag change never opens the gate. No cancellation cutoff value opens the gate
 * either (Ticket 38 IT-38-04g, K16): the class shares one API, so that test asserts the default first and restores
 * {@code READY_FOR_DELIVERY} in {@code finally}.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-40-04 no stale authority dispatches (@cross-37-40, @cross-08-40, @cross-14-40, @cross-38-40, @cross-39-40)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchRegressionIT {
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

    // IT-40-04: a revoked assignment
    @Test
    void aReassignedOrderCannotBePickedUpByTheOldAssignee() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long seen = review.version(id);
        assertThat(dispatch.assignment(moderator, id, seen, d2.id()).statusCode()).isEqualTo(200);
        var before = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, seen), 404, "NOT_FOUND");
        assertError(dispatch.pickup(d1.session(), id, review.version(id)), 404, "NOT_FOUND");
        assertThat(dispatch.written(id)).isEqualTo(before);
        dispatch.pickedUp(d2, id);
        assertThat(dispatch.assignmentRows(id)).hasSize(2);
    }

    // IT-40-04: b revoked role (@cross-08-40)
    @Test
    void aDemotedAssigneeLosesAccessAndStaffReassign() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d3 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d3).id();
        dispatch.changeRole(admin, d3.id(), "CUSTOMER");
        var before = dispatch.written(id);

        assertError(dispatch.pickup(d3.session(), id, review.version(id)), 401, "AUTHENTICATION_REQUIRED");
        var customer = dispatch.signIn(d3);
        assertError(dispatch.pickup(customer, id, review.version(id)), 403, "ACCESS_DENIED");
        assertError(dispatch.deliveryOrders(customer, "?status=" + READY), 403, "ACCESS_DENIED");
        assertThat(dispatch.written(id)).isEqualTo(before);
        assertIneligible(id, d3);

        assertThat(dispatch.assignment(moderator, id, review.version(id), d1.id()).statusCode()).isEqualTo(200);
        dispatch.pickedUp(d1, id);
    }

    // IT-40-04: c old review (@cross-37-40)
    @Test
    void anApprovalOfAnOlderRevisionDoesNotDispatch() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(APPROVED, null, moderator, d1).id();
        review.setContentsRevision(id, 2);                                  // Ticket 39 stand-in
        refused(d1, id);
    }

    // IT-40-04: d catalog flag off (@cross-14-40)
    @Test
    void turningTheCatalogFlagOffDoesNotOpenTheGate() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var product = review.flaggedProduct();
        var order = review.place(null, PublicCartQuoteIT.line(product.get("id"), 1));
        assertThat(checkout.staffConfirm(moderator, order.id(), Map.of("version", review.version(order.id())))
                .statusCode()).isEqualTo(200);
        dispatch.markReady(order, moderator, d1);
        assertThat(api.edit(admin, product, Map.of("requireValidation", false)))
                .containsEntry("requireValidation", false);
        refused(d1, order.id());
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "PENDING");
    }

    // IT-40-04: e closure-requested assignee
    @Test
    void aClosureRequestedAssigneeCannotPickUp() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        var before = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, review.version(id)), 404, "NOT_FOUND");
        assertThat(dispatch.written(id)).as("nothing written").isEqualTo(before);
        assertIneligible(id, d1);
        assertThat(dispatch.assignment(moderator, id, review.version(id), d2.id()).statusCode()).isEqualTo(200);
        dispatch.pickedUp(d2, id);
    }

    // IT-40-04: f promoted assignee
    @Test
    void aPromotedAssigneeCannotPickUp() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        dispatch.changeRole(admin, d1.id(), "MODERATOR");
        var promoted = dispatch.signIn(d1);
        var before = dispatch.written(id);
        assertError(dispatch.pickup(promoted, id, review.version(id)), 404, "NOT_FOUND");
        assertThat(dispatch.written(id)).as("nothing written").isEqualTo(before);
        assertIneligible(id, d1);
        assertThat(dispatch.assignment(moderator, id, review.version(id), d2.id()).statusCode()).isEqualTo(200);
    }

    // IT-38-04: g no cutoff value opens the dispatch gate (K16; moved from Ticket 40; @cross-38-40)
    @Test
    void noCutoffValueOpensTheDispatchGate() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var product = review.flaggedProduct();
        var order = review.place(null, PublicCartQuoteIT.line(product.get("id"), 1));
        assertThat(checkout.staffConfirm(moderator, order.id(), Map.of("version", review.version(order.id())))
                .statusCode()).isEqualTo(200);
        dispatch.markReady(order, moderator, d1);
        assertThat(api.database().single("SELECT cancellation_cutoff FROM store_settings WHERE id = 1", String.class))
                .as("starts at the default").isEqualTo(DEFAULT_CUTOFF);
        try {
            for (String cutoff : List.of("CONFIRMED", READY, "OUT_FOR_DELIVERY")) {
                var answer = api.send("PUT", CUTOFF_ROUTE, admin, Map.of("cutoff", cutoff));
                assertThat(answer.statusCode()).as("cutoff %s", cutoff).isEqualTo(200);
                refused(d1, order.id());
            }
        } finally {
            assertThat(api.send("PUT", CUTOFF_ROUTE, admin, Map.of("cutoff", DEFAULT_CUTOFF)).statusCode())
                    .as("default restored").isEqualTo(200);
        }
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "PENDING");
        assertThat(review.approve(moderator, order.id(), review.version(order.id())).statusCode()).isEqualTo(200);
        dispatch.pickedUp(d1, order.id());                                  // positive control
    }

    // IT-39-04g: a material revision re-gates a Ready approved Order (@cross-39-40; AC4)
    @Test
    void revisionRegatesReadyOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var products = revisions.revisionProducts();
        var order = revisions.flaggedMixedOrder(products, api.actor("CUSTOMER"));
        String id = order.id();
        revisions.ready(moderator, order, d1, true);
        int contents = review.contentsRevision(id);
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", true);
        assertThat(dispatch.dispatchedRevision(id)).isNull();

        revisions.revised(admin, id, OrderRevisionTestApi.to(revisions.lineOf(id, products.flagged()), 1));
        assertThat(review.contentsRevision(id)).isEqualTo(contents + 1);
        refused(d1, id);                                                        // 409, item shows pickupAllowed false
        assertThat(dispatch.dispatchedRevision(id)).isNull();

        // Positive control: after re-approval at the then-current version the same assignee picks it up.
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", true);
        dispatch.pickedUp(d1, id);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(contents + 1);
    }

    /** A gate refusal at the current version: {@code 409}, version and rows unchanged. */
    private void refused(DispatchTestApi.Person d1, String id) throws Exception {
        long version = review.version(id);
        assertThat(dispatch.item(d1.session(), READY, id)).containsEntry("pickupAllowed", false)
                .containsEntry("version", (int) version);
        var before = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, version), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);
    }

    /** The staff detail keeps the Order Ready with the assignee shown {@code eligible: false}. */
    private void assertIneligible(String id, DispatchTestApi.Person assignee) throws Exception {
        var shown = review.detail(moderator, id);
        assertThat(shown).containsEntry("status", READY);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", assignee.username())
                .containsEntry("eligible", false);
        assertThat(dispatch.pickerUsernames(moderator)).doesNotContain(assignee.username());
        assertThat(List.of(dispatch.assignee(id))).containsExactly(assignee.username());
    }
}
