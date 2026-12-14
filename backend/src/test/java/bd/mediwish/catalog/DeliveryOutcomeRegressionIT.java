package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.util.List;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-04 (R1; AC4): an outcome implies no money or stock movement. Delivered is not collected and Returned
 * is not refunded (money fingerprint identical, payment {@code NOT_COLLECTED}, no Ticket 42 {@code cod_collections}
 * row, no collection or refund outbox type);
 * no path touches the catalog or any stock-bearing table; the dispatched revision, lines and totals stay as at pickup;
 * a terminal Order cannot be reopened at an old or the current version; Ticket 40's ready, assignment and pickup and
 * Ticket 37's review commands stay refused after dispatch with nothing written.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-41-04 outcomes imply no money or stock (@cross-25-41, @cross-37-41, @cross-40-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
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

    // IT-41-04: a Delivered is not collected (@cross-25-41)
    @Test
    void deliveredCollectsNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var money = review.moneyFingerprint(id);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), id, review.version(id)));
        assertThat(review.moneyFingerprint(id)).isEqualTo(money);
        assertThat(object(review.detail(moderator, id).get("payment"))).containsEntry("state", "NOT_COLLECTED");
        assertThat(collectionRows(id)).as("Ticket 42: Delivered writes no cod_collections row").isZero();
        assertThat(review.outboxEvents(id)).noneMatch(type -> type.contains("COLLECT") || type.contains("PAY"));
    }

    // IT-41-04: b Returned is not refunded
    @Test
    void returnedRefundsNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var money = review.moneyFingerprint(id);
        outcomes.markFailed(d1, id, NOTE);
        StaffOrderIT.detail(outcomes.returned(moderator, id, review.version(id)));
        assertThat(review.moneyFingerprint(id)).isEqualTo(money);
        assertThat(object(review.detail(moderator, id).get("payment"))).containsEntry("state", "NOT_COLLECTED");
        assertThat(review.outboxEvents(id)).noneMatch(type -> type.contains("REFUND"));
        assertThat(collectionRows(id)).as("Ticket 42: Returned writes no cod_collections row").isZero();
        assertThat(review.moneyTables()).as("Ticket 42's cod_collections, Ticket 35's refund_requests and Ticket 36's refunds "
                + "are release 1's money tables").containsExactly("cod_collections", "refund_requests", "refunds");
        assertThat(api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid", Long.class,
                id)).as("Ticket 35: Returned writes no refund request").isZero();
    }

    // IT-41-04: c No stock and d dispatched quantities, over every path of IT-41-02
    @Test
    void noPathTouchesTheCatalogOrTheDispatchedQuantities() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var orders = List.of(outcomes.outOrder(PLAIN, null, moderator, d1).id(),
                outcomes.outOrder(PLAIN, null, moderator, d1).id(), outcomes.outOrder(PLAIN, null, moderator, d1).id(),
                outcomes.outOrder(APPROVED, null, moderator, d1).id());
        var snapshots = orders.stream().map(this::snapshot).toList();
        var catalog = outcomes.catalogFingerprint();

        String success = orders.get(0);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), success, review.version(success)));
        String second = orders.get(1);
        outcomes.markFailed(d1, second, NOTE);
        outcomes.retried(moderator, second, d2);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d2.session(), second, review.version(second)));
        String returned = orders.get(2);
        outcomes.markFailed(d1, returned, NOTE);
        StaffOrderIT.detail(outcomes.returned(moderator, returned, review.version(returned)));
        String repeated = orders.get(3);
        outcomes.markFailed(d1, repeated, NOTE);
        outcomes.retried(moderator, repeated, d1);
        outcomes.markFailed(d1, repeated, NOTE);
        StaffOrderIT.detail(outcomes.returned(moderator, repeated, review.version(repeated)));

        assertThat(outcomes.catalogFingerprint()).as("catalog and stock").isEqualTo(catalog);
        assertThat(orders.stream().map(this::snapshot).toList()).as("dispatched snapshots").isEqualTo(snapshots);
    }

    // IT-41-04: e Terminal not reopened
    @Test
    void aTerminalOrderIsNotReopenedAtAnOldOrTheCurrentVersion() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String delivered = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long before = review.version(delivered);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered, before));
        refused(delivered, () -> outcomes.failed(d1.session(), delivered, before, NOTE),
                () -> outcomes.failed(d1.session(), delivered, before + 1, NOTE));
        assertThat(review.detail(moderator, delivered)).containsEntry("status", DELIVERED);

        String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long failedAt = review.version(returned);
        StaffOrderIT.detail(outcomes.returned(moderator, returned, failedAt));
        refused(returned, () -> outcomes.retry(moderator, returned, failedAt, d2.id()),
                () -> outcomes.retry(moderator, returned, failedAt + 1, d2.id()));
        assertThat(review.detail(moderator, returned)).containsEntry("status", RETURNED);
    }

    // IT-41-04: f Ticket 40 and 37 guards hold after dispatch (retry is the only reassignment, OD4)
    @Test
    void readyAssignmentPickupAndReviewStayRefusedAfterDispatch() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(APPROVED, null, moderator, d1).id();
        String failed = outcomes.failedOrder(APPROVED, null, moderator, d1).id();
        for (String id : List.of(out, failed)) {
            long v = review.version(id);
            refused(id, () -> dispatch.ready(moderator, id, v, d2.id()),
                    () -> dispatch.assignment(moderator, id, v, d2.id()), () -> review.approve(moderator, id, v),
                    () -> review.reject(moderator, id, v, "Synthetic reason"));
        }
        var before = outcomes.written(failed);
        assertError(dispatch.pickup(d1.session(), failed, review.version(failed)), 404, "NOT_FOUND");
        assertThat(outcomes.written(failed)).isEqualTo(before);
        assertThat(review.detail(moderator, out)).containsEntry("status", OUT);
        assertThat(review.detail(moderator, failed)).containsEntry("status", FAILED);
    }

    // IT-43-10: the delivery reload rule (K11; @cross-41-43)
    @Test
    @DisplayName("IT-43-10 A staff Returned on an Out Order with a request leaves the delivery list and stales the "
            + "assignee's Delivered (@cross-41-43)")
    void staffReturnOnOutLeavesTheDeliveryList() throws Exception {
        var requests = new CancellationRequestTestApi(new CancellationTestApi(outcomes));
        var d1 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(PLAIN, null, moderator, d1);
        String id = order.id();
        String control = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        requests.requestedOrder(moderator, order, CancellationRequestTestApi.CUSTOMER_REQUEST);
        assertThat(dispatch.listed(d1.session(), OUT)).as("listed with the request").containsExactlyInAnyOrder(id,
                control);
        assertThat(dispatch.item(d1.session(), OUT, id)).containsEntry("cancellationRequested", true);

        long stale = review.version(id);
        StaffOrderIT.detail(outcomes.returned(moderator, id, stale));
        assertThat(dispatch.listed(d1.session(), OUT)).as("the returned Order leaves the list")
                .containsExactly(control);
        assertThat(dispatch.item(d1.session(), OUT, control)).containsEntry("cancellationRequested", false);

        var before = outcomes.written(id);
        long current = review.version(id);
        assertError(outcomes.delivered(d1.session(), id, stale), 409, "STALE_UPDATE");
        assertError(outcomes.delivered(d1.session(), id, current), 409, "STALE_UPDATE");
        assertThat(outcomes.written(id)).as("nothing written by the stale Delivered").isEqualTo(before);
        assertThat(review.detail(moderator, id)).containsEntry("status", RETURNED);
        assertThat(collectionRows(id)).isZero();
    }

    private List<String> snapshot(String id) {
        try {
            return outcomes.dispatchedSnapshot(id);
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Each command answers {@code 409 STALE_UPDATE}; nothing is written. */
    @SafeVarargs
    private void refused(String id, Callable<HttpResponse<String>>... commands) throws Exception {
        long version = review.version(id);
        var before = outcomes.written(id);
        for (var command : commands) {
            assertError(command.call(), 409, "STALE_UPDATE");
            assertThat(outcomes.written(id)).as("nothing written").isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(version);
        }
    }

    /** Ticket 42: the Order's {@code cod_collections} rows, voided ones included. */
    private long collectionRows(String orderId) throws Exception {
        return api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid", Long.class,
                orderId);
    }
}
