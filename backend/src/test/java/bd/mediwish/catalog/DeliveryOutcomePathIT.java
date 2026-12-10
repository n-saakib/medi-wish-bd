package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-02 (I1; AC1–AC3) on real PostgreSQL: each outcome path from pickup to its final status, step by step.
 * Every step adds exactly the expected status row (transition, actor, note), raises the version by one, writes exactly
 * one outbox row of its type (OD1), keeps the dispatched snapshot, and adds an assignment row only for a retry to
 * another person. A reviewed Order keeps its approved revision and review rows; a guest Order reads the status only.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@DisplayName("IT-41-02 outcome path matrix (@cross-37-41, @cross-40-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomePathIT {
    private static final String SECOND_NOTE = "Second try: gate locked, no answer.";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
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

    // IT-41-02: a Success
    @Test
    void outThenDelivered() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var path = new Path(outcomes.outOrder(PLAIN, null, moderator, d1), d1);
        path.delivered(d1);
        path.ends(DELIVERED);
    }

    // IT-41-02: b Second attempt, to the same person and to another one
    @Test
    void failedRetriedThenDeliveredOnTheSecondAttempt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var same = new Path(outcomes.outOrder(PLAIN, null, moderator, d1), d1);
        same.failed(d1, DeliveryOutcomeTestApi.NOTE);
        same.retry(moderator, d1);
        same.delivered(d1);
        same.ends(DELIVERED);
        assertThat(outcomes.statusNotes(same.id)).containsExactly(DeliveryOutcomeTestApi.NOTE);

        var other = new Path(outcomes.outOrder(PLAIN, null, moderator, d1), d1);
        other.failed(d1, DeliveryOutcomeTestApi.NOTE);
        other.retry(admin, d2);
        other.delivered(d2);
        other.ends(DELIVERED);
    }

    // IT-41-02: c Return
    @Test
    void failedThenReturned() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var path = new Path(outcomes.outOrder(PLAIN, null, moderator, d1), d1);
        path.failed(d1, DeliveryOutcomeTestApi.NOTE);
        path.returned(moderator);
        path.ends(RETURNED);
    }

    // IT-41-02: d Repeated failure, both notes kept in order
    @Test
    void failedRetriedFailedAgainThenReturned() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var path = new Path(outcomes.outOrder(PLAIN, null, moderator, d1), d1);
        path.failed(d1, DeliveryOutcomeTestApi.NOTE);
        path.retry(moderator, d1);
        path.failed(d1, SECOND_NOTE);
        path.returned(admin);
        path.ends(RETURNED);
        assertThat(outcomes.statusNotes(path.id)).containsExactly(DeliveryOutcomeTestApi.NOTE, SECOND_NOTE);
        assertThat(outcomes.events(path.id, "ORDER_DELIVERY_FAILED")).isEqualTo(2);
    }

    // IT-41-02: e Reviewed contents (@cross-37-41)
    @Test
    void aReviewedOrderKeepsItsApprovedRevisionThroughTheSecondAttempt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(APPROVED, null, moderator, d1);
        int approved = review.reviewRows(order.id()).getLast().contentsRevision();
        var reviews = review.reviewRows(order.id());
        var path = new Path(order, d1);
        path.failed(d1, DeliveryOutcomeTestApi.NOTE);
        path.retry(moderator, d1);
        path.delivered(d1);
        path.ends(DELIVERED);
        assertThat(dispatch.dispatchedRevision(order.id())).isEqualTo(approved);
        assertThat(review.reviewRows(order.id())).isEqualTo(reviews);
    }

    // IT-41-02: f Guest
    @Test
    void aGuestOrderReturnsAndTheGuestReadsTheStatusOnly() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(PLAIN, null, moderator, d1);
        var path = new Path(order, d1);
        path.failed(d1, DeliveryOutcomeTestApi.NOTE);
        assertThat(GuestOrderTrackingIT.tracked(review.customerView(order))).containsEntry("status", FAILED);
        path.returned(moderator);
        path.ends(RETURNED);
        var tracked = review.customerView(order);
        assertThat(GuestOrderTrackingIT.tracked(tracked)).containsEntry("status", RETURNED);
        assertOmits(tracked,
                List.of(DeliveryOutcomeTestApi.NOTE, d1.username(), moderator.username()));
    }

    /** One Order walked from pickup: the expected status rows, assignment rows and outbox rows, checked per step. */
    private final class Path {
        private final String id;
        private final List<String> snapshot;
        private final List<String> expected;
        private final long pickedUpVersion;
        private int assignments;
        private int steps;
        private DispatchTestApi.Person assignee;

        Path(ManualReviewTestApi.Placed order, DispatchTestApi.Person assignee) throws Exception {
            this.id = order.id();
            this.assignee = assignee;
            this.snapshot = outcomes.dispatchedSnapshot(id);
            this.pickedUpVersion = review.version(id);
            this.assignments = dispatch.assignmentRows(id).size();
            this.expected = new ArrayList<>(outcomes.statusEvents(id).stream()
                    .map(event -> event.transition() + "|" + event.actor() + "|" + event.note()).toList());
            assertThat(expected.getLast()).startsWith(READY + ">" + OUT + "|" + assignee.username());
        }

        void delivered(DispatchTestApi.Person by) throws Exception {
            step(OUT + ">" + DELIVERED, by.username(), null, "ORDER_DELIVERED",
                    () -> DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(by.session(), id,
                            review.version(id))));
        }

        void failed(DispatchTestApi.Person by, String note) throws Exception {
            step(OUT + ">" + FAILED, by.username(), note, "ORDER_DELIVERY_FAILED",
                    () -> outcomes.markFailed(by, id, note));
        }

        void retry(CatalogTestApi.Actor staff, DispatchTestApi.Person to) throws Exception {
            if (!to.username().equals(assignee.username())) assignments++;
            assignee = to;
            step(FAILED + ">" + OUT, staff.username(), null, "ORDER_OUT_FOR_DELIVERY",
                    () -> outcomes.retried(staff, id, to));
        }

        void returned(CatalogTestApi.Actor staff) throws Exception {
            step(FAILED + ">" + RETURNED, staff.username(), null, "ORDER_RETURNED",
                    () -> StaffOrderIT.detail(outcomes.returned(staff, id, review.version(id))));
        }

        /** The final status, version and history as staff see it. */
        void ends(String status) throws Exception {
            var shown = review.detail(moderator, id);
            assertThat(shown).containsEntry("status", status)
                    .containsEntry("version", (int) (pickedUpVersion + steps));
            assertThat(DiscountTestApi.items(shown, "history")).last()
                    .satisfies(entry -> assertThat(entry).containsEntry("status", status));
        }

        private void step(String transition, String actor, String note, String eventType,
                          Callable<?> command) throws Exception {
            steps++;
            long version = review.version(id);
            long events = outcomes.events(id, eventType);
            int outbox = review.outboxEvents(id).size();
            command.call();
            expected.add(transition + "|" + actor + "|" + note);
            assertThat(outcomes.statusEvents(id)).extracting(event -> event.transition() + "|" + event.actor() + "|"
                    + event.note()).as("status rows in order").containsExactlyElementsOf(expected);
            assertThat(outcomes.statusEvents(id).getLast()).satisfies(event -> {
                assertThat(event.orderVersion()).isEqualTo(version + 1);
                assertThat(event.hasRequestId()).isTrue();
            });
            assertThat(review.version(id)).isEqualTo(version + 1);
            assertThat(outcomes.events(id, eventType)).as("one " + eventType).isEqualTo(events + 1);
            assertThat(review.outboxEvents(id)).as("one outbox row per transition").hasSize(outbox + 1);
            assertThat(outcomes.dispatchedSnapshot(id)).as("dispatched snapshot").isEqualTo(snapshot);
            assertThat(dispatch.assignmentRows(id)).hasSize(assignments);
            assertThat(dispatch.assignee(id)).isEqualTo(assignee.username());
        }
    }
}
