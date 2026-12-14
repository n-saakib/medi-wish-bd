package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Instant;
import java.util.List;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-03 (AC1; D6, D13, OD8, OD9) on real PostgreSQL: the delivery lists stay Ready and Out only; a failed,
 * delivered or returned Order leaves them; a retried Order carries {@code previousAttempt} with the time and note of
 * its latest failed attempt, whoever recorded it, and every other item {@code null}; other DeliveryPeople, Moderators
 * and Admins list none; an ineligible caller lists nothing and gets {@code 404} on the outcome commands until restored;
 * the outcome statuses are not list filters. Ticket 43 IT-43-10 (K11; {@code @cross-41-43}): every list item and
 * outcome answer carries {@code cancellationRequested}, true only at Out with a Cancellation Request and false
 * without one, in the pickup answer and in the Failed and Delivered answers.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-41-03 delivery projection with outcomes (@cross-40-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeViewIT {
    private static final String LATER_NOTE = "Second attempt: customer asked for evening.";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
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
        requests = new CancellationRequestTestApi(new CancellationTestApi(outcomes));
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

    // IT-41-03: membership and previousAttempt (OD8, OD9)
    @Test
    void outcomesLeaveTheListsAndARetriedOrderCarriesItsLatestAttempt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String p = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        String p2 = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        String p3 = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), p3, review.version(p3)));
        String p4 = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        StaffOrderIT.detail(outcomes.returned(moderator, p4, review.version(p4)));
        String p5 = dispatch.readyOrder(PLAIN, null, moderator, d1).id();

        assertThat(dispatch.listed(d1.session(), OUT)).containsExactly(p);
        assertThat(dispatch.listed(d1.session(), READY)).containsExactly(p5);
        assertThat(DeliveryOutcomeTestApi.expectOutcomeItem(dispatch.item(d1.session(), OUT, p)))
                .containsEntry("previousAttempt", null);
        assertThat(dispatch.item(d1.session(), READY, p5)).containsEntry("previousAttempt", null);

        // P fails twice around a retry: the card shows the latest failure only.
        outcomes.markFailed(d1, p, NOTE);
        outcomes.retried(moderator, p, d1);
        outcomes.markFailed(d1, p, LATER_NOTE);
        outcomes.retried(moderator, p, d1);
        var item = DeliveryOutcomeTestApi.expectOutcomeItem(dispatch.item(d1.session(), OUT, p));
        var latest = outcomes.statusEvents(p).stream().filter(event -> event.note() != null).toList().getLast();
        assertThat(object(item.get("previousAttempt"))).containsEntry("note", LATER_NOTE);
        assertThat(Instant.parse((String) object(item.get("previousAttempt")).get("at"))).isEqualTo(latest.at());

        // P2 retried: listed again with its note.
        outcomes.retried(moderator, p2, d1);
        assertThat(object(dispatch.item(d1.session(), OUT, p2).get("previousAttempt"))).containsEntry("note", NOTE);
        assertThat(dispatch.listed(d1.session(), OUT)).containsExactlyInAnyOrder(p, p2);

        for (var other : List.of(d2.session(), moderator, admin)) {
            for (String status : List.of(READY, OUT)) {
                assertThat(dispatch.listed(other, status)).doesNotContain(p, p2, p3, p4, p5);
            }
        }
        assertThat(items(deliveryPage(dispatch.deliveryOrders(moderator, "?status=" + OUT)), "items")).isEmpty();
    }

    // IT-41-03: a staff-recorded failure (OD3) shows as the previous attempt after a retry
    @Test
    void aStaffRecordedFailureIsThePreviousAttemptAfterARetry() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d3 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d3).id();
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        String staffNote = "Assignee unreachable; parcel back at store.";
        StaffOrderIT.detail(outcomes.staffFailed(moderator, id, review.version(id), staffNote));
        outcomes.retried(moderator, id, d1);
        var item = DeliveryOutcomeTestApi.expectOutcomeItem(dispatch.item(d1.session(), OUT, id));
        assertThat(object(item.get("previousAttempt"))).containsEntry("note", staffNote);
        assertThat(dispatch.listed(d1.session(), OUT)).containsExactly(id);
    }

    // IT-41-03: ineligible caller (D6, K11)
    @Test
    void anIneligibleCallerListsNothingAndTheOutcomesAreNotFoundUntilRestored() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String p = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var before = outcomes.written(p);

        dispatch.changeRole(admin, d1.id(), "MODERATOR");
        var promoted = dispatch.signIn(d1);
        assertThat(dispatch.listed(promoted, OUT)).isEmpty();
        assertError(outcomes.delivered(promoted, p, review.version(p)), 404, "NOT_FOUND");
        assertError(outcomes.failed(promoted, p, review.version(p), NOTE), 404, "NOT_FOUND");

        dispatch.changeRole(admin, d1.id(), "DELIVERY_PERSON");
        var restored = dispatch.signIn(d1);
        assertThat(dispatch.listed(restored, OUT)).containsExactly(p);
        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        assertThat(dispatch.listed(restored, OUT)).isEmpty();
        assertError(outcomes.delivered(restored, p, review.version(p)), 404, "NOT_FOUND");
        assertError(outcomes.failed(restored, p, review.version(p), NOTE), 404, "NOT_FOUND");
        assertThat(outcomes.written(p)).as("nothing written").isEqualTo(before);

        dispatch.accountState(d1.id(), "ACTIVE");
        assertThat(dispatch.listed(restored, OUT)).as("positive control").containsExactly(p);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(restored, p, review.version(p)));
    }

    // IT-43-10: the flag in list items and outcome answers (K11, D11; @cross-41-43)
    @Test
    @DisplayName("IT-43-10 cancellationRequested is true only at Out with a request (@cross-41-43)")
    void theListItemsCarryTheCancellationFlagOnlyAtOutWithARequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(PLAIN, null, moderator, d1);
        String plain = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var asked = outcomes.outOrder(PLAIN, null, moderator, d1);
        var failingOrder = outcomes.outOrder(PLAIN, null, moderator, d1);
        var deliveringOrder = outcomes.outOrder(PLAIN, null, moderator, d1);
        String failing = failingOrder.id();
        String delivering = deliveringOrder.id();

        String readyId = ready.order().id();
        assertThat(dispatch.item(d1.session(), READY, readyId)).containsEntry("cancellationRequested", false);
        for (String id : List.of(plain, asked.id(), failing, delivering)) {
            assertThat(dispatch.item(d1.session(), OUT, id)).as("no request yet").containsEntry(
                    "cancellationRequested", false);
        }

        requests.requestedOrder(moderator, asked, CancellationRequestTestApi.CUSTOMER_REQUEST);
        requests.requestedOrder(moderator, failingOrder, CancellationRequestTestApi.STORE_CAUSED);
        requests.requestedOrder(moderator, deliveringOrder, CancellationRequestTestApi.CUSTOMER_REQUEST);
        assertThat(dispatch.item(d1.session(), OUT, asked.id())).containsEntry("cancellationRequested", true);
        assertThat(dispatch.item(d1.session(), OUT, plain)).containsEntry("cancellationRequested", false);
        assertThat(dispatch.item(d1.session(), READY, readyId)).containsEntry("cancellationRequested", false);
        assertThat(DispatchTestApi.keys(deliveryPage(dispatch.deliveryOrders(d1.session(), "?status=" + OUT))))
                .doesNotContainAnyElementsOf(CancellationRequestTestApi.NON_STAFF_FORBIDDEN_KEYS);

        // The pickup answer, and the Failed and Delivered answers of an Order that has a request, carry false.
        assertThat(DispatchTestApi.deliveryItem(dispatch.pickup(d1.session(), readyId, ready.version())))
                .containsEntry("cancellationRequested", false);
        assertThat(DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), failing, review.version(failing),
                NOTE))).containsEntry("cancellationRequested", false);
        assertThat(DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivering,
                review.version(delivering)))).containsEntry("cancellationRequested", false);
        assertThat(dispatch.listed(d1.session(), OUT)).as("only the Out Orders remain").containsExactlyInAnyOrder(
                plain, asked.id(), readyId);
    }

    // IT-41-03: the outcome statuses are not list filters
    @Test
    void theOutcomeStatusesAreNotListFilters() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (String query : List.of("?status=FAILED_DELIVERY", "?status=DELIVERED", "?status=RETURNED",
                "?status=OUT_FOR_DELIVERY&page=-1")) {
            assertError(dispatch.deliveryOrders(d1.session(), query), 400, "INVALID_REQUEST");
        }
        var page = deliveryPage(dispatch.deliveryOrders(d1.session(), "?status=" + OUT));
        assertThat(page).containsEntry("size", 20);
    }
}
