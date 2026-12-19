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
import org.springframework.core.env.Environment;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-08 a-d (K13; D8, D19, C4) on real PostgreSQL: a database connection lost while the read waits on a lock
 * answers a bounded {@code 500 INTERNAL_ERROR} with no counts and no {@code asOf}, and the next read is {@code 200} (a);
 * on its own instance with the production {@code socketTimeout=3} a statement held longer than that is a bounded
 * {@code 500} and the retry is {@code 200} (b); a restart keeps every count, bucket, oldest instant and load that earlier
 * work produced (c); and {@code MESSAGES} reflects committed delivery rows only, the read never waiting on the notification
 * worker (d). Row e (a cache) is N/A: the route has no server cache (D8).
 *
 * <p>The class shares one schema, so every row reads the route first, asserts deltas against that baseline, and closes the
 * Orders it opened in {@code finally} (e2e plan section 4). A blocker holds an {@code ACCESS EXCLUSIVE} lock on
 * {@code orders} (the first table both statements read) and is seen with {@code ConcurrentDiscountIT.awaitBlocked}.
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-48-08 work-queue recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class WorkQueueRecoveryIT {
    private static final String ROUTE = WorkQueueTestApi.ROUTE;

    private TimeZone zone;
    private DiscountTestApi api;
    private WorkQueueTestApi.Stack stack;
    private WorkQueueTestApi work;

    @BeforeAll
    void seed() throws Exception {
        zone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        stack = WorkQueueTestApi.stack(api);
        work = stack.work();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(zone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { stack.notifications().drain(); }

    // IT-48-08: a
    @Test
    @DisplayName("a connection lost while the read waits is a bounded 500 and the next read is 200")
    void aConnectionLostMidReadIsABounded500AndTheNextReadSucceeds() throws Exception {
        var baseline = work.body(stack.moderator());
        var headers = Map.of("Authorization", "Bearer " + stack.moderator().token());
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            // Positive control: the route answers 200 through the proxy before it is cut.
            assertThat(WorkQueueTestApi.expectWorkQueues(proxied.send("GET", ROUTE, headers, null)))
                    .containsKey("queues");

            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                lockOrders(blocker);
                int blockerPid = CodCollectionTestApi.pid(blocker);
                var pending = executor.submit(() -> proxied.send("GET", ROUTE, headers, null));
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
            assertBoundedFailure(lost);

            var recovered = WorkQueueTestApi.expectWorkQueues(awaitOk(() -> proxied.send("GET", ROUTE, headers, null)));
            assertThat(WorkQueueTestApi.counts(recovered)).as("the cut changed nothing").isEqualTo(
                    WorkQueueTestApi.counts(baseline));
        }
        // The cut left the primary instance as it was.
        assertThat(WorkQueueTestApi.counts(work.body(stack.admin()))).isEqualTo(WorkQueueTestApi.counts(baseline));
    }

    // IT-48-08: b
    @Test
    @DisplayName("a statement held past the production socketTimeout is a bounded 500 and the retry is 200")
    void aStatementHeldPastTheProductionSocketTimeoutIsABounded500AndTheRetrySucceeds() throws Exception {
        try (var own = DiscountTestApi.start(3, ControlledNotificationProviders.class)) {
            // Own instance with the production application.yaml value (CatalogExportQueriesIT).
            assertThat(own.application().bean(Environment.class).getRequiredProperty("spring.datasource.url"))
                    .containsPattern("[?&]socketTimeout=3(&|$)");
            var ownStack = WorkQueueTestApi.stack(own);
            var moderator = ownStack.moderator();
            var reads = ownStack.work();
            var baseline = reads.body(moderator);

            HttpResponse<String> timedOut;
            long elapsed;
            try (Connection blocker = own.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                lockOrders(blocker);
                int blockerPid = CodCollectionTestApi.pid(blocker);
                long started = System.nanoTime();
                var pending = executor.submit(() -> reads.read(moderator));
                try {
                    ConcurrentDiscountIT.awaitBlocked(own.database(), blockerPid, 1);
                    // The blocker is still holding when the answer arrives: the bound is the socket timeout, not the release.
                    timedOut = pending.get(30, TimeUnit.SECONDS);
                    elapsed = System.nanoTime() - started;
                    assertThat(blockerStillOpen(blocker)).as("answered before the blocker was released").isTrue();
                } finally {
                    blocker.rollback();
                }
            }
            assertError(timedOut, 500, "INTERNAL_ERROR");
            assertBoundedFailure(timedOut);
            assertThat(Duration.ofNanos(elapsed)).as("bounded by the 3 s socket timeout").isBetween(
                    Duration.ofMillis(2_500), Duration.ofSeconds(12));

            var retried = WorkQueueTestApi.expectWorkQueues(awaitOk(() -> reads.read(moderator)));
            assertThat(WorkQueueTestApi.counts(retried)).isEqualTo(WorkQueueTestApi.counts(baseline));
        }
    }

    // IT-48-08: c
    @Test
    @DisplayName("a restart keeps every count, bucket, oldest instant and the delivery load")
    void aRestartKeepsEveryCountBucketAndTheLoad() throws Exception {
        var made = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var moderator = stack.moderator();
            var assignee = stack.assignee();
            // I1-style data across every queue, aged well away from the boundaries so no bucket moves with time.
            made.add(stack.review().flagged(null));
            made.add(stack.dispatch().confirmed(PLAIN, null, moderator));
            made.add(stack.dispatch().readyOrder(PLAIN, null, moderator, assignee).order());
            made.add(stack.outcomes().outOrder(PLAIN, null, moderator, assignee));
            made.add(stack.outcomes().failedOrder(PLAIN, null, moderator, assignee));
            made.add(stack.collections().deliveredOrder(PLAIN, null, moderator, assignee));
            made.add(stack.refunds().pendingRequest(null, moderator, assignee).order());
            made.add(stack.refunds().approvedRequest(null, moderator, assignee, "1.00").order());
            stack.notifications().drain();
            for (var order : made) work.ageBy(order.id(), Duration.ofHours(30));

            var before = work.bothRoles(moderator, stack.admin());
            assertThat(WorkQueueTestApi.count(before, "REVIEW")).isPositive();
            assertThat(WorkQueueTestApi.count(before, "REFUNDS_TO_SEND")).isPositive();
            assertThat(WorkQueueTestApi.people(before)).isNotEmpty();

            api.restart(TODAY);

            var after = work.bothRoles(moderator, stack.admin());
            assertThat(WorkQueueTestApi.withoutAsOf(after)).as("counts, buckets, oldest instants and load")
                    .isEqualTo(WorkQueueTestApi.withoutAsOf(before));
            assertThat(WorkQueueTestApi.asOf(after)).isAfter(WorkQueueTestApi.asOf(before));
            work.expectOracle(after);
        } finally {
            for (var order : made.reversed()) work.closeOut(order);
        }
    }

    // IT-48-08: d
    @Test
    @DisplayName("MESSAGES reflects committed delivery rows only and the read never waits on the worker")
    void messagesReflectCommittedRowsAndTheReadNeverWaitsOnTheWorker() throws Exception {
        var before = work.body(stack.moderator());
        var closing = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            // Section 4 routine: drain, script, place the target after the drain, drive exactly that event to FAILED.
            var failed = work.failedPlacedMessage();
            closing.add(failed);
            var afterFailure = work.body(stack.moderator());
            assertThat(WorkQueueTestApi.count(afterFailure, "MESSAGES")).as("the committed FAILED delivery counts")
                    .isEqualTo(WorkQueueTestApi.count(before, "MESSAGES") + 1);
            assertThat(WorkQueueTestApi.queue(afterFailure, "MESSAGES")).containsEntry("oldestSince", null)
                    .containsEntry("aging", null);

            // The worker is not running (it is only ever driven by runOnce and drain): a second Order's event stays
            // unsent and is neither counted nor awaited.
            var waiting = stack.review().plain(null);
            closing.add(waiting);
            long started = System.nanoTime();
            var whileWaiting = work.body(stack.moderator());
            assertThat(Duration.ofNanos(System.nanoTime() - started)).as("the read does not wait on the worker")
                    .isLessThan(Duration.ofSeconds(5));
            assertThat(WorkQueueTestApi.count(whileWaiting, "MESSAGES")).isEqualTo(
                    WorkQueueTestApi.count(afterFailure, "MESSAGES"));
            assertThat(work.listTotal(stack.moderator(), WorkQueueTestApi.FILTERS.get("MESSAGES")))
                    .isEqualTo(WorkQueueTestApi.count(whileWaiting, "MESSAGES"));

            // A follow-up is a committed row too: the count drops with it.
            work.closeMessages(failed);
            assertThat(WorkQueueTestApi.count(work.body(stack.moderator()), "MESSAGES"))
                    .isEqualTo(WorkQueueTestApi.count(before, "MESSAGES"));
        } finally {
            stack.notifications().drain();
            for (var order : closing.reversed()) work.closeOut(order);
        }
    }

    // ---- Helpers ----

    /** An {@code ACCESS EXCLUSIVE} lock on {@code orders}: both statements of the read queue behind it. */
    private static void lockOrders(Connection blocker) throws Exception {
        try (var statement = blocker.createStatement()) {
            statement.execute("LOCK TABLE orders IN ACCESS EXCLUSIVE MODE");
        }
    }

    private static boolean blockerStillOpen(Connection blocker) throws Exception {
        try (var statement = blocker.createStatement(); var result = statement.executeQuery("SELECT 1")) {
            return result.next();
        }
    }

    /** A failure carries the bounded error only: no counts, no {@code asOf}, no figures, no internals. */
    private static void assertBoundedFailure(HttpResponse<String> response) {
        assertThat(response.body()).doesNotContain("asOf").doesNotContain("queues").doesNotContain("deliveryLoad")
                .doesNotContain("count\"").doesNotContain("SQL").doesNotContain("Exception").doesNotContain("orders");
    }

    /** Retries until the route answers {@code 200} (the pool replaces its dead connections), within 15 s. */
    private static HttpResponse<String> awaitOk(Callable<HttpResponse<String>> read) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        HttpResponse<String> last;
        do {
            last = read.call();
            if (last.statusCode() == 200) return last;
            Thread.sleep(100);
        } while (System.nanoTime() < deadline);
        assertThat(last.statusCode()).as("the next read after the failure").isEqualTo(200);
        return last;
    }
}
