package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.TestApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_ORDERS;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-06 h–k (AC3) on real PostgreSQL: a database connection lost while an outcome waits for the Order row
 * lock writes nothing and the retry succeeds once (h); a failure at commit after the status row, the outbox row or a
 * retry's assignment row rolls the whole command back and the retry succeeds once (i; triggers installed after the
 * fixtures); a replay of a committed command is {@code 409} with one status and one outbox row (j); statuses, notes,
 * history, the dispatched snapshot and pending notices survive a restart and the notices are sent once (k).
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-41-06 outcome recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeRecoveryIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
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

    // IT-41-06: h
    @Test
    void aConnectionLostDuringTheOutcomeLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(PLAIN, null, moderator, d1);
        long version = review.version(order.id());
        var before = outcomes.written(order.id());
        String path = DELIVERY_ORDERS + "/" + order.id() + "/failed";
        String body = encode(DeliveryOutcomeTestApi.failedBody(version, NOTE));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + d1.session().token(), "Content-Type",
                    "application/json");
            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                try (var statement = blocker.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
                    statement.setString(1, order.id());
                    statement.execute();
                }
                int blockerPid = pid(blocker);
                var pending = executor.submit(() -> proxied.send("POST", path, headers, body));
                try {
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                    proxy.disconnect();
                } finally {
                    blocker.rollback();
                }
                lost = pending.get(30, TimeUnit.SECONDS);
            } finally {
                proxy.reconnect();
            }
            assertError(lost, 500, "INTERNAL_ERROR");
            assertOmits(lost, List.of(order.id(), order.tracking(), NOTE));
            assertThat(outcomes.written(order.id())).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(DeliveryOutcomeTestApi.outcomeItem(recovered)).containsEntry("status", FAILED);
        }
        assertThat(review.statusChanges(order.id())).containsOnlyOnce(OUT + ">" + FAILED);
        assertThat(outcomes.events(order.id(), "ORDER_DELIVERY_FAILED")).isOne();
    }

    // IT-41-06: i
    @Test
    void aFailureAtCommitRollsTheWholeOutcomeBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        for (String table : List.of("order_status_changes", "outbox_events")) {
            String delivered = outcomes.outOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(delivered, table,
                    () -> outcomes.delivered(d1.session(), delivered, review.version(delivered)));
            assertThat(review.detail(moderator, delivered)).containsEntry("status", DELIVERED);
            String failed = outcomes.outOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(failed, table, () -> outcomes.failed(d1.session(), failed, review.version(failed), NOTE));
            assertThat(outcomes.statusNotes(failed)).containsExactly(NOTE);
            String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(returned, table, () -> outcomes.returned(moderator, returned, review.version(returned)));
            assertThat(review.detail(moderator, returned)).containsEntry("status", RETURNED);
        }
        for (String table : List.of("order_status_changes", "outbox_events", "order_assignments")) {
            String retried = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
            int assignments = dispatch.assignmentRows(retried).size();
            failThenRetry(retried, table, () -> outcomes.retry(moderator, retried, review.version(retried), d2.id()));
            assertThat(dispatch.assignee(retried)).isEqualTo(d2.username());
            assertThat(dispatch.assignmentRows(retried)).hasSize(assignments + 1);
            assertThat(outcomes.events(retried, "ORDER_OUT_FOR_DELIVERY")).isEqualTo(2);
        }
    }

    // IT-41-06: j
    @Test
    void aReplayedCommittedOutcomeIsStaleWithOneRowEach() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long ov = review.version(out);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), out, ov, NOTE));
        var after = outcomes.written(out);
        assertError(outcomes.failed(d1.session(), out, ov, NOTE), 409, "STALE_UPDATE");
        assertThat(outcomes.written(out)).isEqualTo(after);
        long fv = review.version(out);
        StaffOrderIT.detail(outcomes.retry(moderator, out, fv, d2.id()));
        var retried = outcomes.written(out);
        assertError(outcomes.retry(moderator, out, fv, d2.id()), 409, "STALE_UPDATE");
        assertThat(outcomes.written(out)).isEqualTo(retried);
        assertThat(review.statusChanges(out)).containsOnlyOnce(OUT + ">" + FAILED).containsOnlyOnce(FAILED + ">" + OUT);
        assertThat(outcomes.events(out, "ORDER_DELIVERY_FAILED")).isOne();
        assertThat(outcomes.events(out, "ORDER_OUT_FOR_DELIVERY")).isEqualTo(2);
    }

    // IT-41-06: k
    @Test
    void outcomesAndTheirPendingNoticesSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var delivered = outcomes.outOrder(PLAIN, null, moderator, d1);
        var failed = outcomes.outOrder(PLAIN, null, moderator, d1);
        var returned = outcomes.failedOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        outcomes.markFailed(d1, failed.id(), NOTE);
        StaffOrderIT.detail(outcomes.returned(moderator, returned.id(), review.version(returned.id())));
        var orders = List.of(delivered, failed, returned);
        var details = new ArrayList<Map<String, Object>>();
        var rows = new ArrayList<Object>();
        for (var order : orders) {
            details.add(review.detail(moderator, order.id()));
            rows.add(List.of(outcomes.statusEvents(order.id()), outcomes.dispatchedSnapshot(order.id()),
                    outcomes.written(order.id())));
        }

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        for (int i = 0; i < orders.size(); i++) {
            String id = orders.get(i).id();
            assertThat(review.detail(staff, id)).isEqualTo(details.get(i));
            assertThat(List.of(outcomes.statusEvents(id), outcomes.dispatchedSnapshot(id), outcomes.written(id)))
                    .isEqualTo(rows.get(i));
        }
        assertThat(outcomes.statusNotes(failed.id())).containsExactly(NOTE);
        notifications.runOnce(t0());
        var types = List.of("ORDER_DELIVERED", "ORDER_DELIVERY_FAILED", "ORDER_RETURNED");
        var sent = new ArrayList<NotificationTestApi.Delivery>();
        for (int i = 0; i < orders.size(); i++) {
            var delivery = notifications.delivery(orders.get(i).tracking(), types.get(i), "SMS");
            assertThat(delivery.state()).as(types.get(i)).isEqualTo("SENT");
            sent.add(delivery);
        }
        notifications.runOnce(t0());
        for (var delivery : sent) {
            assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("once").hasSize(1);
        }
    }

    /** The command fails at commit with the trigger on {@code table}, writes nothing, then succeeds once. */
    private void failThenRetry(String orderId, String table, Callable<HttpResponse<String>> command)
            throws Exception {
        long version = review.version(orderId);
        var before = outcomes.written(orderId);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, orderId);
        try (var ignored = notifications.withFailingTrigger(table)) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking, NOTE));
        }
        assertThat(outcomes.written(orderId)).as("%s: nothing written", table).isEqualTo(before);
        assertThat(review.version(orderId)).isEqualTo(version);
        assertThat(command.call().statusCode()).as("%s: the retry succeeds", table).isEqualTo(200);
        assertThat(review.version(orderId)).isEqualTo(version + 1);
        assertThat(outcomes.statusEvents(orderId)).filteredOn(event -> event.orderVersion() == version + 1)
                .as("%s: one status row", table).hasSize(1);
    }

    private static int pid(Connection connection) throws Exception {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }
}
