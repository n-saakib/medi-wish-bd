package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.order.MostSoldJob;
import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestApplication;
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
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.Run;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-17 and 18 (@cross-34-49, @cross-35-49) on real PostgreSQL: the nightly run beside other work and a
 * run that fails. Two calls give one run; a held run row is skipped at once; reads during a run that waits for the
 * Catalog version lock keep the previous list, never a mix, and an Order delivered meanwhile is counted once by the run
 * after; a connection cut during a run changes nothing and the retry succeeds; a Product deactivated while a run is
 * held leaves both reads. Waiting is observed through {@link ConcurrentDiscountIT#awaitBlocked}. Each test uses its own
 * run instants. Ordered: the first test needs a schema without a run, and the second reads that run as the old state.
 */
@Tag("integration")
@Tag("concurrency")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("E2E-49-17/18 the run beside commands and reads, and a failed run (@cross-34-49, @cross-35-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldConcurrencyIT {
    private static final String WARNING = "Most Sold recalculation failed: ";
    /** The warning ends after an exception class name. */
    private static final String CLASS_ONLY = WARNING + "[A-Za-z0-9]+[\"\\r\\n]";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    private String pa;
    private String pb;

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
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(15, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        customer = stack.notifications().customer(false).actor();
        pa = most.plain();
        pb = most.plain();
        most.paid(customer, placed(0), item(pa, 3));
        most.paid(customer, placed(1), item(pb, 2));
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

    @Test
    @Order(1)
    @DisplayName("E2E-49-17a two simultaneous calls give exactly one run; a held run row is skipped at once, without a "
            + "warning (17a2)")
    void twoSimultaneousCallsRunOnce(CapturedOutput output) throws Exception {
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        Callable<Boolean> call = () -> {
            ready.countDown();
            assertThat(go.await(10, TimeUnit.SECONDS)).isTrue();
            return most.runIfDueRaw(at(1));
        };
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(call);
            var second = executor.submit(call);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            var results = List.of(first.get(30, TimeUnit.SECONDS), second.get(30, TimeUnit.SECONDS));
            assertThat(results).as("exactly one call ran").containsExactlyInAnyOrder(true, false);
        }
        assertThat(most.runRow()).isEqualTo(Run.of(at(1)));
        assertThat(most.ranking()).containsOnly(Map.entry(pa, 3L), Map.entry(pb, 2L));
        assertThat(most.count("SELECT count(*) FROM most_sold_runs")).isOne();

        most.resetDateBefore(at(2));
        var row = most.runRow();
        var ranking = most.ranking();
        try (var blocker = lock("SELECT id FROM most_sold_runs WHERE id = 1 FOR UPDATE")) {
            long started = System.nanoTime();
            assertThat(most.runIfDueRaw(at(2))).as("the row is held by another run").isFalse();
            assertThat(Duration.ofNanos(System.nanoTime() - started)).as("it did not wait for the lock")
                    .isLessThan(Duration.ofSeconds(2)); // well under socketTimeout=3: a wait would hit the timeout
            assertThat(blocker.pid()).isPositive();
        }
        assertThat(most.runRow()).isEqualTo(row);
        assertThat(most.ranking()).containsExactlyEntriesOf(ranking);
        assertThat(output.getAll()).doesNotContain(WARNING);

        assertThat(most.runIfDueRaw(at(2))).as("the same call once the holder is gone").isTrue();
        assertThat(most.runRow()).isEqualTo(Run.of(at(2)));
    }

    @Test
    @Order(2)
    @DisplayName("E2E-49-17b reads while the run waits for the Catalog version lock show the old list, then the new one, "
            + "never a mix; an Order delivered meanwhile is counted once by the next run (17c)")
    void readsDuringARunSeeOneCommittedState() throws Exception {
        String pc = most.plain();
        most.paid(customer, placed(2), item(pc, 5));
        // placed inside the window and Out for delivery before the hold: only Deliver and Collect run inside it, so
        // the Order is absent from the held run for one reason only (its INSERT ran before the Order was Delivered)
        String pd = most.plain();
        var order = most.outAt(customer, placed(3), item(pd, 4));
        most.resetDateBefore(at(3));
        var computedBefore = most.runRow().computedAt();
        var before = most.staffRead();
        var oldPublic = most.publicRead();
        var oldPair = pair(before);
        assertThat(oldPair).as("the old list does not hold the new Product").doesNotContain(pc);

        var observed = Collections.synchronizedList(new ArrayList<String>());
        var stop = new AtomicBoolean();
        // the poller starts before the hold and keeps running past the release; the job blocks at markChanged()
        // after its delete, insert and run-row update, so the held transaction is uncommitted while the reads run
        try (var blocker = lock("SELECT version FROM catalog_version WHERE id = 1 FOR UPDATE");
             var executor = Executors.newFixedThreadPool(2)) {
            var poller = executor.submit(() -> {
                while (!stop.get()) observed.add(pair(most.staffRead()));
                return null;
            });
            var running = executor.submit(() -> most.runIfDueRaw(at(3)));
            ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
            // the hold must be released within socketTimeout=3: at most 10 read pairs and about 1.5 s of work inside it
            // (the poller adds the volume of reads), then one delivery and one collection; the run row and the
            // committed pair are checked after
            long holdBudget = System.nanoTime() + Duration.ofMillis(1_500).toNanos();
            for (int i = 0; i < 10 && (i < 3 || System.nanoTime() < holdBudget); i++) {
                assertThat(pair(most.staffRead())).as("staff read %d during the run", i).isEqualTo(oldPair);
                assertThat(MostSoldTestApi.ids(most.publicRead())).isEqualTo(MostSoldTestApi.ids(oldPublic));
            }
            assertThat(most.runRow().computedAt()).as("nothing committed yet").isEqualTo(computedBefore);
            most.deliver(order);
            most.moveDelivered(order, placed(3).plus(Duration.ofHours(1)));
            most.collect(order, placed(3).plus(Duration.ofHours(2)));
            blocker.release();
            assertThat(running.get(30, TimeUnit.SECONDS)).isTrue();
            // positive control: the commit happened during the loop, so the new pair is seen as well
            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (System.nanoTime() < deadline && !observedNew(observed, oldPair)) Thread.yield();
            stop.set(true);
            poller.get(30, TimeUnit.SECONDS);
        }
        assertThat(most.runRow()).isEqualTo(Run.of(at(3)));
        assertThat(most.stored(pd)).as("the held run's insert ran before the Order was Delivered").isZero();
        var after = pair(most.staffRead());
        assertThat(after).as("the new list holds the new Product").contains(pc).isNotEqualTo(oldPair);
        synchronized (observed) {
            assertThat(observed).as("every poll saw the old pair or the new one, nothing in between")
                    .contains(oldPair, after).allMatch(seen -> seen.equals(oldPair) || seen.equals(after));
        }
        most.assertParity();

        most.runAt(at(4));

        assertThat(most.stored(pd)).as("the next run counts it exactly once").isEqualTo(4);
    }

    @Test
    @Order(3)
    @Tag("recovery")
    @DisplayName("E2E-49-18a a connection cut while the run waits at the Catalog version row changes nothing and logs one "
            + "warning with a class name only (18e); the retry counts the new sale once (18c)")
    void aConnectionCutDuringARunChangesNothing(CapturedOutput output) throws Exception {
        most.runAt(at(5));
        var expected = new LinkedHashMap<>(most.ranking());
        most.paid(customer, placed(4), item(pa, 4));
        expected.merge(pa, 4L, Long::sum);
        most.resetDateBefore(at(6));
        var row = most.runRow();
        var ranking = most.ranking();
        var oldStaff = most.staffRead();
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 3), MovableDiscountCalendar.class,
                     MovableReportCalendar.class, ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var job = proxied.bean(MostSoldJob.class);
            boolean lost;
            try (var executor = Executors.newSingleThreadExecutor()) {
                try (var blocker = lock("SELECT version FROM catalog_version WHERE id = 1 FOR UPDATE")) {
                    var pending = executor.submit(() -> job.runIfDue(at(6)));
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
                    proxy.disconnect();
                    blocker.release();
                    lost = pending.get(30, TimeUnit.SECONDS);
                }
            } finally {
                proxy.reconnect();
            }
            assertThat(lost).as("the run did not commit").isFalse();

            assertThat(output.getAll()).containsPattern(CLASS_ONLY);
            assertThat(output.getAll().split(WARNING, -1).length - 1).as("one warning").isEqualTo(1);
            var secrets = new ArrayList<>(expected.keySet());
            secrets.add(customer.userId().toString());
            ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
            assertThat(most.runRow()).as("the run row is as before the failure").isEqualTo(row);
            assertThat(most.ranking()).containsExactlyEntriesOf(ranking);
            var now = most.staffRead();
            assertThat(now.get("calculatedAt")).as("honest freshness: the old time").isEqualTo(oldStaff.get("calculatedAt"));
            assertThat(now.get("items")).isEqualTo(oldStaff.get("items"));
            assertThat(MostSoldTestApi.ids(most.publicRead()))
                    .isEqualTo(MostSoldTestApi.productIds(MostSoldTestApi.expectStaff(now)));

            // the retry, once the connection returns, polled within a bound
            assertThat(eventually(() -> job.runIfDue(at(6)))).as("the next call after the cause is gone").isTrue();
        }
        assertThat(most.runRow()).isEqualTo(Run.of(at(6)));
        assertThat(most.ranking()).as("the retry counts the new sale exactly once").containsExactlyInAnyOrderEntriesOf(
                expected);
        assertThat(most.count("SELECT count(*) FROM most_sold_products")).as("one row per Product")
                .isEqualTo(most.count("SELECT count(DISTINCT product_id) FROM most_sold_products"));
        most.assertParity();
    }

    @Test
    @Order(4)
    @DisplayName("E2E-49-17d a Product deactivated while a run is held leaves both reads once both commit")
    void aDeactivationDuringTheHoldLeavesTheReads() throws Exception {
        String pe = most.plain();
        most.paid(customer, placed(4), item(pe, 20)); // ranks first
        // one-unit Products, so that more than ten are stored and rank 11 can back-fill the list
        for (int i = 0; i < 7; i++) most.paid(customer, placed(5 + i), item(most.plain(), 1));
        most.runAt(at(7));
        var ranked = new ArrayList<>(most.ranking().keySet());
        assertThat(ranked).as("more than ten stored Products").hasSizeGreaterThan(10);
        String eleventh = ranked.get(10);
        assertThat(MostSoldTestApi.ids(most.publicRead())).hasSize(10).contains(pe).doesNotContain(eleventh);
        most.resetDateBefore(at(8));

        // the deactivation also calls markChanged(), so it queues behind the held run and is sent asynchronously
        try (var blocker = lock("SELECT version FROM catalog_version WHERE id = 1 FOR UPDATE");
             var executor = Executors.newFixedThreadPool(2)) {
            var running = executor.submit(() -> most.runIfDueRaw(at(8)));
            ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
            var deactivating = executor.submit(() -> {
                most.deactivate(pe);
                return null;
            });
            ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 2);
            assertThat(MostSoldTestApi.ids(most.publicRead())).as("neither has committed").contains(pe);
            blocker.release();
            assertThat(running.get(30, TimeUnit.SECONDS)).as("the run committed").isTrue();
            deactivating.get(30, TimeUnit.SECONDS);
        }

        assertThat(most.runRow()).isEqualTo(Run.of(at(8)));
        assertThat(MostSoldTestApi.ids(most.publicRead())).as("public list").doesNotContain(pe).hasSize(10)
                .contains(eleventh);
        assertThat(MostSoldTestApi.productIds(most.staffItems())).as("staff list").doesNotContain(pe).hasSize(10)
                .contains(eleventh);
        assertThat(most.stored(pe)).as("the row stays until the next run").isEqualTo(20);
        most.assertParity();
    }

    private static boolean observedNew(List<String> observed, String oldPair) {
        synchronized (observed) {
            return observed.stream().anyMatch(seen -> !seen.equals(oldPair));
        }
    }

    /** The staff read as one comparable string: the computed time and every Product id with its units, in order. */
    private static String pair(Map<String, Object> staff) {
        @SuppressWarnings("unchecked")
        var items = (List<Map<String, Object>>) staff.get("items");
        return staff.get("calculatedAt") + "|" + MostSoldTestApi.productIds(items) + "|" + MostSoldTestApi.units(items);
    }

    /** Calls until the condition holds or fifteen seconds pass; returns the last answer. */
    private static boolean eventually(BooleanSupplier call) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        boolean answer;
        do {
            answer = call.getAsBoolean();
            if (answer) return true;
            Thread.sleep(100);
        } while (System.nanoTime() < deadline);
        return answer;
    }

    /** A connection holding the lock the statement takes until it is released. */
    private Blocker lock(String statement) throws Exception {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var prepared = connection.createStatement()) {
            prepared.execute(statement);
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return new Blocker(connection, CodCollectionTestApi.pid(connection));
    }
}
