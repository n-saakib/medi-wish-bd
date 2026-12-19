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
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.Run;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-18 (AC3, AC7; implementation plan D3, D6, K5) on real PostgreSQL 18: a run that fails changes
 * nothing, logs one warning with an exception class name and nothing else, and the next call after the cause is gone
 * succeeds with the same rows a clean run would give. A connection cut while the run waits at its Catalog version
 * barrier (the application's datasource goes through {@link DisconnectableTcpProxy}; the holder connects directly); a
 * table lock held past {@code socketTimeout=3}; the retry equals a clean run; a restart with the worker on catches up
 * at its next poll; and after a failure the staff body still carries the old {@code calculatedAt}. Written test-first.
 */
@Tag("integration")
@Tag("recovery")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("E2E-49-18 a failed run changes nothing and the next call recovers (@cross-35-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldRecoveryIT {
    private static final String WARNING = "Most Sold recalculation failed: ";
    private static final String CLASS_ONLY = WARNING + "[A-Za-z0-9]+[\"\\r\\n]";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    private String pa;
    private String pb;
    private Map<String, Long> clean;

    @BeforeAll
    void seed() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        customer = stack.notifications().customer(false).actor();
        pa = most.plain();
        pb = most.plain();
        most.paid(customer, placed(0), item(pa, 3));
        most.paid(customer, placed(1), item(pb, 2));
        most.runAt(at(1));
        clean = most.ranking();
        assertThat(clean).containsOnly(Map.entry(pa, 3L), Map.entry(pb, 2L));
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
    @DisplayName("E2E-49-18a a connection cut while the run waits at the Catalog version barrier changes nothing; the retry succeeds")
    void aConnectionCutDuringARunChangesNothing(CapturedOutput output) throws Exception {
        most.resetDateBefore(at(2));
        var row = most.runRow();
        var oldStaff = most.staffRead();
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 3), MovableDiscountCalendar.class,
                     MovableReportCalendar.class, ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var job = proxied.bean(MostSoldJob.class);
            boolean lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                try (var statement = blocker.createStatement()) {
                    statement.execute("SELECT version FROM catalog_version WHERE id = 1 FOR UPDATE");
                }
                int blockerPid = CodCollectionTestApi.pid(blocker);
                var pending = executor.submit(() -> job.runIfDue(at(2)));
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
            assertThat(lost).as("the run did not commit").isFalse();
            assertOneBoundedWarning(output);
            assertUnchanged(row, oldStaff);

            // the retry, once the connection returns, polled within a bound
            assertThat(eventually(() -> job.runIfDue(at(2)))).as("the next call after the cause is gone").isTrue();
        }
        assertThat(most.runRow()).isEqualTo(Run.of(at(2)));
        assertThat(most.ranking()).as("the retry equals a clean run").containsExactlyEntriesOf(clean);
    }

    @Test
    @Order(2)
    @DisplayName("E2E-49-18b a table lock held past socketTimeout is a bounded failure; reads keep the old ranking; the next call after release runs")
    void aLockHeldPastTheTimeoutChangesNothing(CapturedOutput output) throws Exception {
        most.resetDateBefore(at(3));
        var row = most.runRow();
        var oldStaff = most.staffRead();
        boolean failed;
        try (Connection blocker = api.database().connect()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.createStatement()) {
                statement.execute("LOCK TABLE most_sold_products IN SHARE MODE");
            }
            try {
                failed = most.runIfDueRaw(at(3));
                assertThat(failed).as("the delete waited past socketTimeout=3").isFalse();
                assertOneBoundedWarning(output);
                assertUnchanged(row, oldStaff);
                // the orphaned backend may still hold the run-row lock: a call in between skips quietly
                assertThat(most.runIfDueRaw(at(3))).isFalse();
                assertThat(output.getAll().split(WARNING, -1).length - 1).as("no second warning").isEqualTo(1);
            } finally {
                blocker.rollback();
            }
        }
        assertThat(eventually(() -> most.runIfDueRaw(at(3)))).as("the first call after release, within a bound").isTrue();
        assertThat(most.runRow()).isEqualTo(Run.of(at(3)));
        assertThat(most.ranking()).containsExactlyEntriesOf(clean);
    }

    @Test
    @Order(3)
    @DisplayName("E2E-49-18c a retry over new data equals a clean run over that data, with no duplicate counting")
    void aRetryEqualsACleanRun() throws Exception {
        most.paid(customer, placed(2), item(pa, 4));
        most.resetDateBefore(at(4));
        try (Connection blocker = api.database().connect()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.createStatement()) {
                statement.execute("LOCK TABLE most_sold_products IN SHARE MODE");
            }
            try {
                assertThat(most.runIfDueRaw(at(4))).isFalse();
            } finally {
                blocker.rollback();
            }
        }
        assertThat(eventually(() -> most.runIfDueRaw(at(4)))).isTrue();

        assertThat(most.ranking()).containsOnly(Map.entry(pa, 7L), Map.entry(pb, 2L));
        assertThat(most.count("SELECT count(*) FROM most_sold_products")).isEqualTo(2);
        assertThat(most.runRow()).isEqualTo(Run.of(at(4)));
        most.assertParity();
    }

    @Test
    @Order(4)
    @DisplayName("E2E-49-18d a restart with the worker on catches up at its next poll")
    void aRestartCatchesUp() throws Exception {
        most.undoDateForRealClock();
        var before = most.runRow();
        try {
            api.application().restart(Map.of("app.most-sold.run-at", "00:00", "app.most-sold.check-interval", "PT1S",
                    "app.most-sold.worker-enabled", "true"));
            api.today(TODAY);
            stack.reports().today(ReportTestApi.FUTURE);

            assertThat(eventually(() -> {
                try {
                    return !before.computedAt().equals(most.runRow().computedAt());
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            })).as("the poll recalculated after the restart").isTrue();
            // the rows themselves are not asserted: the window now follows the real date, past the fixture's Orders
            assertThat(most.runRow().businessDate()).isEqualTo(ReportTestApi.dhakaDate(Instant.now()));
        } finally {
            api.application().restart(Map.of("app.most-sold.run-at", "03:00", "app.most-sold.check-interval", "PT5M",
                    "app.most-sold.worker-enabled", "false"));
            api.today(TODAY);
            stack.reports().today(ReportTestApi.FUTURE);
        }
    }

    /** E2E-49-18e: one bounded warning (an exception class name, nothing of the data), and the old rows and body. */
    private void assertOneBoundedWarning(CapturedOutput output) {
        assertThat(output.getAll()).containsPattern(CLASS_ONLY);
        assertThat(output.getAll().split(WARNING, -1).length - 1).as("one warning").isEqualTo(1);
        ApiAssertions.assertOmits("captured output", output.getAll(), List.of(pa, pb, customer.userId().toString()));
    }

    private void assertUnchanged(Run row, Map<String, Object> oldStaff) throws Exception {
        assertThat(most.runRow()).as("the run row is as before the failure").isEqualTo(row);
        assertThat(most.ranking()).containsExactlyEntriesOf(clean);
        var now = most.staffRead();
        assertThat(now.get("calculatedAt")).as("honest freshness: the old time").isEqualTo(oldStaff.get("calculatedAt"));
        assertThat(now.get("items")).isEqualTo(oldStaff.get("items"));
        assertThat(MostSoldTestApi.ids(most.publicRead())).isEqualTo(MostSoldTestApi.productIds(
                MostSoldTestApi.expectStaff(now)));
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
}
