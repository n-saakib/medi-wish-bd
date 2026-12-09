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
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_ORDERS;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-06 h–j (K15; AC3, AC6) on real PostgreSQL: a database connection lost while pickup waits for the
 * Order row lock writes nothing and the retry succeeds once (h); a failure at commit after the assignment row
 * ({@code ready}, {@code assignment}) or the status change (pickup) rolls the whole command back and the retry succeeds
 * once (i; the pickup outbox insert is IT-40-09's); status, assignee, assignments and the dispatched columns survive a
 * restart (j). The failing triggers are installed only after the fixture Orders are built.
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-40-06 dispatch recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchRecoveryIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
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

    // IT-40-06: h
    @Test
    void aConnectionLostDuringThePickupLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = dispatch.readyOrder(PLAIN, null, moderator, d1);
        long version = review.version(order.id());
        var before = dispatch.written(order.id());
        String path = DELIVERY_ORDERS + "/" + order.id() + "/pickup";
        String body = encode(DispatchTestApi.pickupBody(version));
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
            assertOmits(lost, List.of(order.id(), order.tracking()));
            assertThat(dispatch.written(order.id())).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(DispatchTestApi.deliveryItem(recovered)).containsEntry("status", OUT);
        }
        assertThat(review.statusChanges(order.id())).containsOnlyOnce("READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
        assertThat(dispatch.outForDeliveryEvents(order.id())).isOne();
    }

    // IT-40-06: i
    @Test
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        String reassigned = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String picked = dispatch.readyOrder(PLAIN, null, moderator, d1).id();

        failThenRetry(confirmed, "order_assignments",
                () -> dispatch.ready(moderator, confirmed, review.version(confirmed), d1.id()));
        assertThat(review.detail(moderator, confirmed)).containsEntry("status", READY);
        failThenRetry(reassigned, "order_assignments",
                () -> dispatch.assignment(moderator, reassigned, review.version(reassigned), d2.id()));
        assertThat(dispatch.assignmentRows(reassigned)).hasSize(2);
        failThenRetry(picked, "order_status_changes",
                () -> dispatch.pickup(d1.session(), picked, review.version(picked)));
        assertThat(dispatch.dispatchedRevision(picked)).isOne();
        assertThat(dispatch.outForDeliveryEvents(picked)).isOne();
    }

    // IT-40-06: j
    @Test
    void readyAndPickupSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String out = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        dispatch.pickedUp(d1, out);
        var readyBefore = review.detail(moderator, ready);
        var outBefore = review.detail(moderator, out);
        var rows = List.of(dispatch.assignmentRows(ready), dispatch.assignmentRows(out));
        var dispatched = List.of(String.valueOf(dispatch.dispatchedRevision(out)),
                String.valueOf(dispatch.dispatchedAt(out)));

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        assertThat(review.detail(staff, ready)).isEqualTo(readyBefore);
        assertThat(review.detail(staff, out)).isEqualTo(outBefore);
        assertThat(List.of(dispatch.assignmentRows(ready), dispatch.assignmentRows(out))).isEqualTo(rows);
        assertThat(List.of(String.valueOf(dispatch.dispatchedRevision(out)),
                String.valueOf(dispatch.dispatchedAt(out)))).isEqualTo(dispatched);
        var session = dispatch.signIn(d1);
        assertThat(dispatch.listed(session, READY)).containsExactly(ready);
        assertThat(dispatch.listed(session, OUT)).containsExactly(out);
    }

    /** The command fails at commit with the trigger on {@code table}, writes nothing, then succeeds once. */
    private void failThenRetry(String orderId, String table, Callable<HttpResponse<String>> command)
            throws Exception {
        long version = review.version(orderId);
        var before = dispatch.written(orderId);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, orderId);
        try (var ignored = notifications.withFailingTrigger(table)) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking));
        }
        assertThat(dispatch.written(orderId)).as("%s: nothing written", table).isEqualTo(before);
        assertThat(review.version(orderId)).isEqualTo(version);
        assertThat(command.call().statusCode()).as("%s: the retry succeeds", table).isEqualTo(200);
        assertThat(review.version(orderId)).isEqualTo(version + 1);
    }

    private static int pid(Connection connection) throws Exception {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }
}
