package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.WorkQueueTestApi.count;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-07 (K13; implementation plan D7, D19; @cross-34-48, @cross-38-48, @cross-40-48) on real PostgreSQL 18:
 * the dashboard is one snapshot, so a command in flight is invisible to it and a committed command is visible whole.
 * Rows a and c are real tear detectors: a writer commits one transition at a time (its own transaction each) while 200
 * reads run in parallel, and a body fails when its queue counts do not come from one snapshot (a: Placed plus Confirmed
 * moves only by the Orders that enter; c: the delivery load and the queue counts agree, so the Queues statement and the
 * Load statement share one {@code REPEATABLE_READ} snapshot). Row b holds a confirm open after its update with a table
 * lock and sees exactly the before state, then the after state. Rows d and e read twenty times at once and read beside a
 * demotion. The wait is observed through {@link ConcurrentDiscountIT#awaitBlocked}; nothing sleeps. Every row reads the
 * route first, asserts deltas against that baseline and closes the Orders it opened in {@code finally}. The class starts
 * with a 15 s {@code socketTimeout}: the holds outlast the production 3 s. Written test-first.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-48-07 the work queues beside commands in flight (@cross-34-48, @cross-38-48, @cross-40-48)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkQueueConcurrencyIT {
    private static final int ORDERS = 30;
    private static final int READS = 200;
    private static final int READERS = 8;
    private static final int PARALLEL = 20;

    private TimeZone previousZone;
    private DiscountTestApi api;
    private WorkQueueTestApi.Stack stack;
    private WorkQueueTestApi work;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    /** A connection holding a lock until it is released. */
    private record Blocker(Connection connection, int pid) implements AutoCloseable {
        void release() throws SQLException { connection.rollback(); }

        @Override
        public void close() throws SQLException {
            try {
                connection.rollback();
            } finally {
                connection.close();
            }
        }
    }

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        stack = WorkQueueTestApi.stack(api);
        work = stack.work();
        moderator = stack.moderator();
        admin = stack.admin();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(previousZone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { stack.notifications().drain(); }

    // IT-48-07a: tear detector, queue counts
    @Test
    @Order(1)
    @DisplayName("IT-48-07a Placed plus Confirmed is the same in every body while 30 Orders are confirmed one by one under 200 reads")
    void queueCountsComeFromOneSnapshot() throws Exception {
        var baseline = work.body(moderator);
        long placed = count(baseline, "PLACED");
        long confirmed = count(baseline, "CONFIRMED");
        var orders = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            for (int i = 0; i < ORDERS; i++) orders.add(stack.review().plain(null));
            var populated = work.body(moderator);
            assertThat(count(populated, "PLACED")).as("30 plain Orders placed").isEqualTo(placed + ORDERS);
            assertThat(count(populated, "CONFIRMED")).isEqualTo(confirmed);

            var writer = new AtomicBoolean(true);
            var bodies = Collections.synchronizedList(new ArrayList<Map<String, Object>>());
            var reads = new AtomicInteger();
            try (var executor = Executors.newFixedThreadPool(READERS + 1)) {
                var gate = new CountDownLatch(1);
                Future<?> confirming = executor.submit(() -> {
                    try {
                        gate.await(10, TimeUnit.SECONDS);
                        for (var order : orders) {
                            var response = stack.checkout().staffConfirm(moderator, order.id(),
                                    Map.of("version", stack.review().version(order.id())));
                            assertThat(response.statusCode()).as("confirm").isEqualTo(200);
                        }
                        return null;
                    } finally {
                        writer.set(false);
                    }
                });
                var readers = new ArrayList<Future<?>>();
                for (int r = 0; r < READERS; r++) {
                    var actor = r % 2 == 0 ? moderator : admin;
                    readers.add(executor.submit(() -> {
                        gate.await(10, TimeUnit.SECONDS);
                        // read until the writer is done and at least READS bodies were taken, so reads overlap every commit
                        while (writer.get() || reads.get() < READS) {
                            bodies.add(work.body(actor));
                            reads.incrementAndGet();
                        }
                        return null;
                    }));
                }
                gate.countDown();
                confirming.get(120, TimeUnit.SECONDS);
                for (var reader : readers) reader.get(60, TimeUnit.SECONDS);
            }
            assertThat(bodies).hasSizeGreaterThanOrEqualTo(READS);
            synchronized (bodies) {
                for (var body : bodies) {
                    assertThat(count(body, "PLACED") + count(body, "CONFIRMED"))
                            .as("PLACED + CONFIRMED in one body: one snapshot, no tear").isEqualTo(placed + confirmed + ORDERS);
                    assertThat(count(body, "CONFIRMED")).isBetween(confirmed, confirmed + ORDERS);
                }
            }
            var after = work.body(moderator);
            assertThat(count(after, "PLACED")).as("all confirmed").isEqualTo(placed);
            assertThat(count(after, "CONFIRMED")).isEqualTo(confirmed + ORDERS);
        } finally {
            for (var order : orders) work.closeOut(order);
        }
        var closed = work.body(moderator);
        assertThat(count(closed, "PLACED")).isEqualTo(placed);
        assertThat(count(closed, "CONFIRMED")).isEqualTo(confirmed);
    }

    // IT-48-07b: a confirm held after its update, before commit
    @Test
    @Order(2)
    @DisplayName("IT-48-07b a read beside a confirm held open after its update shows exactly the before state, then the after state")
    void aConfirmInFlightIsInvisible() throws Exception {
        var order = stack.review().plain(null);
        try {
            var before = work.body(moderator);
            long placed = count(before, "PLACED");
            long confirmed = count(before, "CONFIRMED");
            long version = stack.review().version(order.id());

            try (var blocker = tableLock("LOCK TABLE order_status_changes IN SHARE MODE");
                 var executor = Executors.newSingleThreadExecutor()) {
                // the confirm updates the Order and then waits to insert its status change, inside its own transaction
                var confirming = executor.submit(() -> stack.checkout().staffConfirm(moderator, order.id(),
                        Map.of("version", version)));
                ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
                for (var actor : List.of(moderator, admin)) {
                    var held = work.body(actor);
                    assertThat(count(held, "PLACED")).as("the uncommitted confirm is invisible").isEqualTo(placed);
                    assertThat(count(held, "CONFIRMED")).isEqualTo(confirmed);
                }
                blocker.release();
                assertThat(confirming.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            }
            for (var actor : List.of(moderator, admin)) {
                var done = work.body(actor);
                assertThat(count(done, "PLACED")).as("the committed confirm is whole").isEqualTo(placed - 1);
                assertThat(count(done, "CONFIRMED")).isEqualTo(confirmed + 1);
            }
        } finally {
            work.closeOut(order);
        }
    }

    // IT-48-07c: tear detector, queue counts against the delivery load
    @Test
    @Order(3)
    @DisplayName("IT-48-07c the delivery load and the queue counts agree in every body while 30 Ready Orders are picked up under 200 reads")
    void queuesAndLoadShareOneSnapshot() throws Exception {
        var people = List.of(stack.dispatch().deliveryPerson(), stack.dispatch().deliveryPerson(),
                stack.dispatch().deliveryPerson());
        var baseline = work.body(moderator);
        long ready = count(baseline, "READY_FOR_DELIVERY");
        long out = count(baseline, "OUT_FOR_DELIVERY");
        assertThat(WorkQueueTestApi.totalPeople(baseline)).as("every person with load is listed, so the sums are whole")
                .isLessThanOrEqualTo(WorkQueueTestApi.LOAD_LIMIT - people.size());
        var orders = new ArrayList<DispatchTestApi.Ready>();
        var owners = new ArrayList<DispatchTestApi.Person>();
        try {
            for (int i = 0; i < ORDERS; i++) {
                var person = people.get(i % people.size());
                orders.add(stack.dispatch().readyOrder(DispatchTestApi.Kind.PLAIN, null, moderator, person));
                owners.add(person);
            }
            var populated = work.body(moderator);
            assertThat(count(populated, "READY_FOR_DELIVERY")).isEqualTo(ready + ORDERS);

            var writer = new AtomicBoolean(true);
            var bodies = Collections.synchronizedList(new ArrayList<Map<String, Object>>());
            var reads = new AtomicInteger();
            try (var executor = Executors.newFixedThreadPool(READERS + 1)) {
                var gate = new CountDownLatch(1);
                Future<?> picking = executor.submit(() -> {
                    try {
                        gate.await(10, TimeUnit.SECONDS);
                        for (int i = 0; i < orders.size(); i++) stack.dispatch().pickedUp(owners.get(i), orders.get(i).id());
                        return null;
                    } finally {
                        writer.set(false);
                    }
                });
                var readers = new ArrayList<Future<?>>();
                for (int r = 0; r < READERS; r++) {
                    var actor = r % 2 == 0 ? moderator : admin;
                    readers.add(executor.submit(() -> {
                        gate.await(10, TimeUnit.SECONDS);
                        while (writer.get() || reads.get() < READS) {
                            bodies.add(work.body(actor));
                            reads.incrementAndGet();
                        }
                        return null;
                    }));
                }
                gate.countDown();
                picking.get(120, TimeUnit.SECONDS);
                for (var reader : readers) reader.get(60, TimeUnit.SECONDS);
            }
            assertThat(bodies).hasSizeGreaterThanOrEqualTo(READS);
            synchronized (bodies) {
                for (var body : bodies) {
                    long listedReady = WorkQueueTestApi.people(body).stream().mapToLong(p -> ((Number) p.get("ready")).longValue()).sum();
                    long listedOut = WorkQueueTestApi.people(body).stream().mapToLong(p -> ((Number) p.get("out")).longValue()).sum();
                    assertThat(WorkQueueTestApi.totalPeople(body)).as("all people with load are listed")
                            .isLessThanOrEqualTo(WorkQueueTestApi.LOAD_LIMIT);
                    assertThat(listedReady).as("Sum of people.ready = READY_FOR_DELIVERY.count: one snapshot, no tear")
                            .isEqualTo(count(body, "READY_FOR_DELIVERY"));
                    assertThat(listedOut).as("Sum of people.out = OUT_FOR_DELIVERY.count").isEqualTo(count(body, "OUT_FOR_DELIVERY"));
                    assertThat(count(body, "READY_FOR_DELIVERY") + count(body, "OUT_FOR_DELIVERY"))
                            .as("a pickup moves an Order from one queue to the other").isEqualTo(ready + out + ORDERS);
                }
            }
            var after = work.body(moderator);
            assertThat(count(after, "READY_FOR_DELIVERY")).isEqualTo(ready);
            assertThat(count(after, "OUT_FOR_DELIVERY")).isEqualTo(out + ORDERS);
        } finally {
            for (int i = 0; i < orders.size(); i++) work.closeOut(orders.get(i).order(), owners.get(i));
        }
        var closed = work.body(moderator);
        assertThat(count(closed, "READY_FOR_DELIVERY")).isEqualTo(ready);
        assertThat(count(closed, "OUT_FOR_DELIVERY")).isEqualTo(out);
    }

    // IT-48-07d: twenty reads at once
    @Test
    @Order(4)
    @DisplayName("IT-48-07d twenty concurrent reads by both roles give identical bodies apart from asOf and the app still works")
    void concurrentReadsAgree() throws Exception {
        var order = stack.review().plain(null);
        try {
            var gate = new CountDownLatch(1);
            var answers = new ArrayList<Future<Map<String, Object>>>();
            try (var executor = Executors.newFixedThreadPool(PARALLEL)) {
                for (int i = 0; i < PARALLEL; i++) {
                    var actor = i % 2 == 0 ? moderator : admin;
                    answers.add(executor.submit(() -> {
                        gate.await(10, TimeUnit.SECONDS);
                        return work.body(actor);
                    }));
                }
                gate.countDown();
                var first = answers.getFirst().get(30, TimeUnit.SECONDS);
                for (var answer : answers) {
                    var body = answer.get(30, TimeUnit.SECONDS);
                    assertThat(WorkQueueTestApi.withoutAsOf(body)).isEqualTo(WorkQueueTestApi.withoutAsOf(first));
                }
            }
            assertThat(stack.checkout().staffDetail(moderator, order.id()).statusCode()).as("staff detail").isEqualTo(200);
            assertThat(stack.checkout().staffQueue(moderator, "?status=PLACED").statusCode()).as("staff list").isEqualTo(200);
            var another = stack.review().plain(null);
            try {
                assertThat(another.id()).as("checkout still places an Order").isNotBlank();
            } finally {
                work.closeOut(another);
            }
            work.verified(moderator, admin);
        } finally {
            work.closeOut(order);
        }
    }

    // IT-48-07e: a demotion racing reads
    @Test
    @Order(5)
    @DisplayName("IT-48-07e a demotion racing reads gives 200 then 401, never 403 or 500")
    void aDemotionRacingReadsIsNeverForbiddenOrBroken() throws Exception {
        var m2 = stack.dispatch().person("MODERATOR");
        var statuses = new ArrayList<Integer>();
        var seenOk = new CountDownLatch(1);
        var stop = new AtomicBoolean();
        Callable<Void> reader = () -> {
            for (int attempt = 0; attempt < 2000 && !stop.get(); attempt++) {
                int status = work.read(m2.session()).statusCode();
                synchronized (statuses) { statuses.add(status); }
                if (status == 200) seenOk.countDown();
                if (status == 401) return null;
            }
            return null;
        };
        try (var executor = Executors.newFixedThreadPool(3)) {
            var readers = List.of(executor.submit(reader), executor.submit(reader), executor.submit(reader));
            assertThat(seenOk.await(15, TimeUnit.SECONDS)).as("a read before the demotion").isTrue();
            stack.dispatch().changeRole(admin, m2.id(), "CUSTOMER");
            for (var future : readers) future.get(30, TimeUnit.SECONDS);
            stop.set(true);
        }
        synchronized (statuses) {
            assertThat(statuses).as("only 200 before and 401 after, never 403 or 500").isNotEmpty()
                    .allMatch(status -> status == 200 || status == 401).contains(401);
        }
        assertError(work.read(m2.session()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(work.read(moderator).statusCode()).as("others unaffected").isEqualTo(200);
    }

    // ---- Locks ----

    /** A connection holding {@code LOCK TABLE ...} (the statement given). */
    private Blocker tableLock(String lockStatement) throws Exception {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var statement = connection.createStatement()) {
            statement.execute(lockStatement);
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return new Blocker(connection, CodCollectionTestApi.pid(connection));
    }
}
