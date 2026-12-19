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

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldTestApi.D;
import static bd.mediwish.catalog.MostSoldTestApi.Run;
import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-22 (D6) on real PostgreSQL 18: the schedule and idempotence of {@code MostSoldJob.runIfDue}. A call
 * before {@code run-at} does nothing; at {@code run-at} it runs; a second call the same day, at a later instant, does
 * not and leaves the run row and the rows unchanged (with the same instant a wrong run would leave {@code computed_at}
 * unchanged too, so the later instant makes the check sound); a rerun after a date reset gives identical rows; the next
 * day recomputes with the moved window; a stored date later than today skips; a 22:00 run uses the 03:00 window. The
 * poll path runs last on the real clock with the worker on. Written test-first.
 */
@Tag("integration")
@Tag("contract")
@Tag("recovery")
@DisplayName("E2E-49-22 schedule and idempotence")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldScheduleIT {
    /** 03:00 Dhaka on D. */
    private static final Instant RUN_AT = T0.minus(Duration.ofMinutes(30));

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private String oldest;
    private String middle;

    @BeforeAll
    void start() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        var customer = stack.notifications().customer(false).actor();
        oldest = most.plain();
        most.paid(customer, W_START.plus(Duration.ofHours(1)), item(oldest, 2));
        middle = most.plain();
        most.paid(customer, T0.minus(Duration.ofDays(10)), item(middle, 3));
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
    @DisplayName("E2E-49-22a a call before run-at does nothing; at run-at it runs")
    void beforeRunAtNothingAtRunAtARun() throws Exception {
        assertThat(most.runIfDueRaw(RUN_AT.minus(Duration.ofMinutes(1)))).as("02:59 Dhaka").isFalse();
        assertThat(most.runRow().calculated()).isFalse();
        assertThat(most.ranking()).isEmpty();

        assertThat(most.runIfDueRaw(RUN_AT)).as("03:00 Dhaka").isTrue();

        assertThat(most.runRow()).isEqualTo(Run.of(RUN_AT));
        assertThat(most.ranking()).containsEntry(oldest, 2L).containsEntry(middle, 3L).hasSize(2);
    }

    @Test
    @Order(2)
    @DisplayName("E2E-49-22b a second call the same day, at a later instant, returns false and changes nothing")
    void aSecondCallTheSameDayDoesNothing() throws Exception {
        var row = most.runRow();
        var ranking = most.ranking();

        assertThat(most.runIfDueRaw(at(1))).isFalse();

        assertThat(most.runRow()).isEqualTo(row);
        assertThat(most.ranking()).containsExactlyEntriesOf(ranking);
    }

    @Test
    @Order(3)
    @DisplayName("E2E-49-22c a rerun after a date reset, at a later instant, gives identical rows and that computed time")
    void aRerunAfterAResetIsIdentical() throws Exception {
        var ranking = most.ranking();

        most.runAt(at(2));

        assertThat(most.runRow()).isEqualTo(Run.of(at(2)));
        assertThat(most.ranking()).containsExactlyEntriesOf(ranking);
    }

    @Test
    @Order(4)
    @DisplayName("E2E-49-22d a 22:00 run on the same date uses the same window as 03:00")
    void aLateRunUsesTheSameWindow() throws Exception {
        Instant night = Instant.parse("2026-12-13T16:00:00Z");

        most.runAt(night);

        assertThat(most.runRow().businessDate()).isEqualTo(D);
        assertThat(most.runRow().windowStart()).isEqualTo(W_START);
        assertThat(most.ranking()).containsEntry(oldest, 2L).containsEntry(middle, 3L);
    }

    @Test
    @Order(5)
    @DisplayName("E2E-49-22e the next day recomputes with the moved window")
    void theNextDayMovesTheWindow() throws Exception {
        most.runAt(T0.plus(Duration.ofDays(1)));

        assertThat(most.runRow().windowStart()).isEqualTo(Instant.parse("2026-11-13T18:00:00Z"));
        assertThat(most.stored(oldest)).as("placed at the first hour of the old window").isZero();
        assertThat(most.stored(middle)).isEqualTo(3);
    }

    @Test
    @Order(6)
    @DisplayName("E2E-49-22f a stored date later than today skips")
    void aStoredDateInTheFutureSkips() throws Exception {
        var row = most.runRow();
        assertThat(row.businessDate()).isEqualTo(D.plusDays(1));
        var ranking = most.ranking();

        assertThat(most.runIfDueRaw(at(3))).as("today is D, the stored date is D + 1").isFalse();

        assertThat(most.runRow()).isEqualTo(row);
        assertThat(most.ranking()).containsExactlyEntriesOf(ranking);
    }

    @Test
    @Order(7)
    @DisplayName("E2E-49-22g the poll runs once per business date on the real clock and later ticks skip")
    void thePollRunsOncePerBusinessDate() throws Exception {
        most.undoDateForRealClock();
        var before = most.runRow();
        try {
            api.application().restart(Map.of("app.most-sold.run-at", "00:00", "app.most-sold.check-interval", "PT1S",
                    "app.most-sold.worker-enabled", "true"));
            api.today(DiscountTestApi.TODAY);
            stack.reports().today(ReportTestApi.FUTURE);

            var first = awaitComputedAtChange(before.computedAt());
            assertThat(first.businessDate()).isEqualTo(ReportTestApi.dhakaDate(Instant.now()));
            for (int tick = 0; tick < 3; tick++) {
                Thread.sleep(1_100);
                assertThat(most.runRow()).as("tick %d skips", tick + 1).isEqualTo(first);
            }
        } finally {
            api.application().restart(Map.of("app.most-sold.run-at", "03:00", "app.most-sold.check-interval", "PT5M",
                    "app.most-sold.worker-enabled", "false"));
            api.today(DiscountTestApi.TODAY);
            stack.reports().today(ReportTestApi.FUTURE);
        }
    }

    /** Polls the run row until its computed time differs from {@code previous}; a timeout is a failure. */
    private Run awaitComputedAtChange(Instant previous) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        while (System.nanoTime() < deadline) {
            var row = most.runRow();
            if (!previous.equals(row.computedAt())) return row;
            Thread.sleep(200);
        }
        throw new AssertionError("The poll did not run within the bound");
    }
}
