package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-06 (AC1, AC3, AC5; implementation plan D4, D8, K7, K13; @cross-34-50, @cross-35-50, @cross-36-50,
 * @cross-42-50) on real PostgreSQL 18: the report is one read-only statement, so a command in flight is invisible to it
 * and a committed command is visible whole. Table and Order-row locks hold a collection, a void, a re-record and a Refund
 * record open while the report is read (before-figures while held, after-figures once released, never a mix); twenty
 * concurrent reads by both roles give identical figures; a demotion racing a read gives {@code 200} or {@code 401} and
 * never {@code 403} or {@code 500}. The wait is observed through {@link ConcurrentDiscountIT#awaitBlocked}; nothing
 * sleeps. Each case uses its own weeks, so the cases do not see each other's figures. Written test-first.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-50-06 the report beside commands in flight (@cross-35-50, @cross-36-50, @cross-42-50)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportConcurrencyIT {
    private static final int READERS = 20;

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private CatalogTestApi.Actor customer;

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
        api = DiscountTestApi.start(15, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
        collections = stack.collections();
        refunds = stack.refunds();
        moderator = stack.moderator();
        admin = stack.admin();
        customer = stack.notifications().customer(false).actor();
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

    // IT-50-06a: an over-payable collection in flight is invisible, then whole
    @Test
    @DisplayName("IT-50-06a a collection held open by a table lock is not in the figures until it commits, then is whole")
    void aCollectionInFlightIsInvisible() throws Exception {
        LocalDate mon = week(0);
        var order = reports.delivered(P, customer, dhaka(mon, 9, 0), dhaka(mon, 12, 0));
        BigDecimal original = reports.originalTotal(order.id());
        var before = new Figures(1, original, BigDecimal.ZERO, BigDecimal.ZERO);
        var after = new Figures(1, original, new BigDecimal("1044.00"), BigDecimal.ZERO);
        long version = stack.review().version(order.id());

        try (var blocker = tableLock("LOCK TABLE refund_requests IN SHARE MODE");
             var executor = Executors.newSingleThreadExecutor()) {
            // 4.00 over payable: the excess request insert waits for the table lock inside the collection's transaction
            var record = executor.submit(() -> collections.recordCollection(moderator, order.id(), version, "1044.00",
                    dhaka(mon, 13, 0), CodCollectionTestApi.NOTE));
            ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
            reports.expect(moderator, mon, mon, before);
            reports.expect(admin, mon, mon.plusDays(6), before);
            blocker.release();
            assertThat(record.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        }
        reports.expect(moderator, mon, mon, after);
        reports.expect(admin, mon, mon.plusDays(6), after);
    }

    // IT-50-06b: void, then re-record on another day: three committed states, never both rows
    @Test
    @DisplayName("IT-50-06b a void and a re-record on another day show three committed states and never both rows")
    void aVoidAndReRecordShowThreeCommittedStates() throws Exception {
        LocalDate mon = week(3);
        LocalDate tue = mon.plusDays(1);
        LocalDate thu = mon.plusDays(3);
        var order = reports.collectedP(customer, dhaka(mon, 9, 0), dhaka(mon, 12, 0), dhaka(thu, 14, 0));
        String id = order.id();
        BigDecimal original = reports.originalTotal(id);
        var onThursday = new Figures(1, original, new BigDecimal(P), BigDecimal.ZERO);
        var none = new Figures(1, original, BigDecimal.ZERO, BigDecimal.ZERO);
        var observed = new ArrayList<BigDecimal>();
        var stop = new AtomicBoolean();
        var started = new CountDownLatch(1);

        try (var executor = Executors.newFixedThreadPool(2)) {
            // a reader that polls the whole week while the two commands run: every answer is one committed state
            Future<?> reader = executor.submit(() -> {
                started.countDown();
                while (!stop.get()) {
                    var seen = reports.report(moderator, mon, mon.plusDays(6));
                    synchronized (observed) { observed.add(seen.collected()); }
                }
                return null;
            });
            assertThat(started.await(10, TimeUnit.SECONDS)).isTrue();

            // state 1 while the void waits for the Order row
            try (var blocker = orderLock(id)) {
                long version = stack.review().version(id);
                var voiding = executor.submit(() -> collections.voidCollection(moderator, id, version,
                        CodCollectionTestApi.REASON));
                ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
                reports.expect(moderator, thu, thu, new Figures(0, BigDecimal.ZERO, new BigDecimal(P), BigDecimal.ZERO));
                reports.expect(admin, mon, mon.plusDays(6), onThursday);
                blocker.release();
                assertThat(voiding.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            }
            // state 2: nothing collected
            reports.expect(moderator, mon, mon.plusDays(6), none);

            // state 2 still holds while the re-record waits; state 3 once it commits
            try (var blocker = orderLock(id)) {
                long version = stack.review().version(id);
                var recording = executor.submit(() -> collections.recordCollection(moderator, id, version, P,
                        dhaka(tue, 14, 0), null));
                ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
                reports.expect(admin, mon, mon.plusDays(6), none);
                blocker.release();
                assertThat(recording.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            }
            stop.set(true);
            reader.get(30, TimeUnit.SECONDS);
        }
        reports.expect(moderator, tue, tue, new Figures(0, BigDecimal.ZERO, new BigDecimal(P), BigDecimal.ZERO));
        reports.expect(moderator, thu, thu, Figures.none());
        reports.expect(admin, mon, mon.plusDays(6), new Figures(1, original, new BigDecimal(P), BigDecimal.ZERO));
        synchronized (observed) {
            assertThat(observed).as("every poll saw one committed state, never both rows")
                    .isNotEmpty().allSatisfy(collected -> assertThat(collected)
                            .isIn(new BigDecimal("0.00"), new BigDecimal(P)));
        }
    }

    // IT-50-06c: a Refund record in flight is invisible, then whole
    @Test
    @DisplayName("IT-50-06c a Refund record held open by a table lock is not refunded money until it commits")
    void aRefundRecordInFlightIsInvisible() throws Exception {
        LocalDate mon = week(6);
        LocalDate tue = mon.plusDays(1);
        var order = reports.collectedP(customer, dhaka(mon, 9, 0), dhaka(mon, 12, 0), dhaka(mon, 14, 0));
        String id = order.id();
        BigDecimal original = reports.originalTotal(id);
        refunds.pending(order, moderator);
        refunds.approved(moderator, id, P);
        var before = new Figures(1, original, new BigDecimal(P), BigDecimal.ZERO);
        var after = new Figures(1, original, new BigDecimal(P), new BigDecimal(P));
        var body = RefundTestApi.recordBody(stack.review().version(id), P, tue.toString(),
                RefundTestApi.syntheticRefundReference(), null);

        try (var blocker = tableLock("LOCK TABLE refund_requests IN SHARE MODE");
             var executor = Executors.newSingleThreadExecutor()) {
            // the record's completion update of the approved request waits inside its transaction
            var record = executor.submit(() -> refunds.recordRefund(moderator, id, body));
            ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
            reports.expect(moderator, mon, mon.plusDays(6), before);
            reports.expect(admin, tue, tue, Figures.none());
            blocker.release();
            assertThat(record.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        }
        reports.expect(moderator, mon, mon.plusDays(6), after);
        reports.expect(admin, tue, tue, Figures.of(0, "0.00", "0.00", P));
    }

    // IT-50-06d: twenty reads at once
    @Test
    @DisplayName("IT-50-06d twenty concurrent reads by both roles give identical figures and no 500, and the app still works")
    void concurrentReadsAgree() throws Exception {
        LocalDate mon = week(9);
        var order = reports.collectedP(customer, dhaka(mon, 9, 0), dhaka(mon, 12, 0), dhaka(mon, 14, 0));
        reports.refund(order, "200.00", mon.plusDays(2));
        BigDecimal original = reports.originalTotal(order.id());
        var expected = new Figures(1, original, new BigDecimal(P), new BigDecimal("200.00"));
        var gate = new CountDownLatch(1);
        var answers = new ArrayList<Future<ReportTestApi.Report>>();
        try (var executor = Executors.newFixedThreadPool(READERS)) {
            for (int i = 0; i < READERS; i++) {
                var actor = i % 2 == 0 ? moderator : admin;
                answers.add(executor.submit(() -> {
                    gate.await(10, TimeUnit.SECONDS);
                    return reports.report(actor, mon, mon.plusDays(6));
                }));
            }
            gate.countDown();
            for (var answer : answers) {
                var report = answer.get(30, TimeUnit.SECONDS);
                assertThat(report.figures()).isEqualTo(expected);
                assertThat(report.sameAs(answers.getFirst().get())).isTrue();
            }
        }
        assertThat(stack.checkout().staffDetail(moderator, order.id()).statusCode()).as("staff detail").isEqualTo(200);
        assertThat(stack.review().plain(null).id()).as("checkout still places an Order").isNotBlank();
        reports.expect(moderator, mon, mon.plusDays(6), expected);
    }

    // IT-50-06e: a demotion racing reads
    @Test
    @DisplayName("IT-50-06e a demotion racing reads gives 200 then 401, never 403 or 500")
    void aDemotionRacingReadsIsNeverForbiddenOrBroken() throws Exception {
        var m2 = stack.dispatch().person("MODERATOR");
        var statuses = new ArrayList<Integer>();
        var seenOk = new CountDownLatch(1);
        var stop = new AtomicBoolean();
        Callable<Void> reader = () -> {
            for (int attempt = 0; attempt < 2000 && !stop.get(); attempt++) {
                int status = reports.read(m2.session(), ReportTestApi.period("LAST_7_DAYS")).statusCode();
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
        assertError(reports.read(m2.session(), ReportTestApi.period("TODAY")), 401, "AUTHENTICATION_REQUIRED");
        assertThat(reports.read(moderator, ReportTestApi.period("TODAY")).statusCode()).as("others unaffected").isEqualTo(200);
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

    /** A connection holding the Order row lock ({@code FOR UPDATE}). */
    private Blocker orderLock(String orderId) throws Exception {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try {
            CodCollectionTestApi.lockOrder(connection, orderId);
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return new Blocker(connection, CodCollectionTestApi.pid(connection));
    }
}
