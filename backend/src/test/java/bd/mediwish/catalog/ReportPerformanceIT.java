package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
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

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.TimeZone;

import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.midnight;
import static bd.mediwish.catalog.ReportTestApi.query;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-09 (no SLA, Ticket 59; implementation plan D4 and the statement-count row of section 11) on real
 * PostgreSQL 18: whole-request prepared-statement counts. A report read costs the authentication statements plus exactly
 * one (the single aggregate); that count is the same for a day with 0, 1, 50 and 5,000 Orders and for a one-day range
 * and a 366-day range. The body stays under 1 KB. At the K16 volume (100,000 Orders, 80,000 collections, 2,000 Refunds)
 * the timings and the {@code EXPLAIN (ANALYZE, BUFFERS)} plans of the production {@code ReportRepository.SUMMARY} for a
 * 30-day and a 366-day range are printed as evidence and not asserted; a read over the 3 s {@code socketTimeout} is a
 * {@code 500} and fails. Bulk rows are seeded by SQL in this class's own instance (clones of one real Order with new
 * identifiers), so the figures are still checked against the SQL oracle. Written test-first.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-50-09 report statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ReportPerformanceIT {
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private long authentication;
    private long zero;
    private long one;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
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

    // IT-50-09a: the authentication cost and an empty day
    @Test
    @Order(1)
    @DisplayName("IT-50-09a a read of an empty day costs the authentication statements plus one")
    void anEmptyDayCostsAuthenticationPlusOne() throws Exception {
        LocalDate day = week(0);
        statements("warm-up", moderator, range(day, day));
        // a refusal after authorization runs the authentication statements and no report query
        var refused = reports.statements(() -> reports.read(moderator, query("period", "nonsense")));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        authentication = refused.statements();
        zero = statements("0 Orders", moderator, range(day, day));
        assertThat(zero).as("authentication plus the one aggregate").isEqualTo(authentication + 1);
        assertThat(statements("0 Orders, Admin", admin, range(day, day))).isEqualTo(zero);
        assertThat(reports.report(moderator, day, day).figures()).isEqualTo(ReportTestApi.Figures.none());
    }

    // IT-50-09b: one Order
    @Test
    @Order(2)
    @DisplayName("IT-50-09b one Order costs the same as none")
    void oneOrderCostsTheSame() throws Exception {
        LocalDate day = week(0);
        var customer = stack.notifications().customer(false).actor();
        var order = reports.collectedP(customer, dhaka(day, 9, 0), dhaka(day, 12, 0), dhaka(day, 14, 0));
        reports.refund(order, "100.00", day);
        one = statements("1 Order", moderator, range(day, day));
        assertThat(one).isEqualTo(zero);
        reports.assertMatchesOracle(moderator, day, day);
        assertThat(reports.report(moderator, day, day).ordersPlaced()).isEqualTo(1);
    }

    // IT-50-09c: fifty and five thousand Orders on one day
    @Test
    @Order(3)
    @DisplayName("IT-50-09c 50 and 5,000 Orders on one day cost the same, and the body stays under 1 KB")
    void fiftyAndFiveThousandOrdersCostTheSame() throws Exception {
        LocalDate day = week(0);
        reports.bulkOrders(49, day);
        api.database().update("ANALYZE orders");
        long fifty = statements("50 Orders", moderator, range(day, day));
        assertThat(reports.report(moderator, day, day).ordersPlaced()).isEqualTo(50);
        reports.assertMatchesOracle(moderator, day, day);

        reports.bulkOrders(4950, day);
        api.database().update("ANALYZE orders");
        long thousands = statements("5,000 Orders", moderator, range(day, day));
        var response = reports.read(admin, range(day, day));
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(ReportTestApi.expectReport(response).ordersPlaced()).isEqualTo(5000);
        reports.assertMatchesOracle(admin, day, day);
        int bytes = response.body().getBytes(StandardCharsets.UTF_8).length;
        System.out.printf("Ticket 50 IT-50-09 body, 5,000 Orders: %d bytes%n", bytes);
        assertThat(bytes).as("the body does not grow with the Orders").isLessThan(1024);

        assertThat(fifty).isEqualTo(one).isEqualTo(zero);
        assertThat(thousands).isEqualTo(zero);
    }

    // IT-50-09d: the range length
    @Test
    @Order(4)
    @DisplayName("IT-50-09d a 366-day range, a preset and a one-day range cost the same")
    void theRangeLengthDoesNotChangeTheCount() throws Exception {
        LocalDate today = ReportTestApi.FUTURE;
        long oneDay = statements("1 day", moderator, range(today, today));
        long wide = statements("366 days", moderator, range(today.minusDays(365), today));
        long month = statements("LAST_30_DAYS", moderator, ReportTestApi.period("LAST_30_DAYS"));
        assertThat(List.of(wide, month)).containsOnly(oneDay);
        assertThat(oneDay).isEqualTo(zero);
    }

    // IT-50-09e: the K16 volume
    @Test
    @Order(5)
    @DisplayName("IT-50-09e a 30-day and a 366-day read at 100,000 Orders, 80,000 collections and 2,000 Refunds")
    void theLaunchVolumeIsRecordedAsEvidence() throws Exception {
        LocalDate to = ReportTestApi.FUTURE;
        LocalDate year = to.minusDays(365);
        reports.seedVolume(year, to);
        for (LocalDate from : List.of(to.minusDays(29), year)) {
            long started = System.nanoTime();
            long count = statements("K16 " + from + " to " + to, moderator, range(from, to));
            System.out.printf("Ticket 50 IT-50-09 K16 %s to %s: %d ms%n", from, to,
                    (System.nanoTime() - started) / 1_000_000);
            assertThat(count).isEqualTo(zero);
            reports.assertMatchesOracle(admin, from, to);
            explain(from, to);
        }
        assertThat(reports.report(moderator, year, to).ordersPlaced()).isEqualTo(100_000);
    }

    /** The statement count of one accepted read, printed for the pins. */
    private long statements(String label, CatalogTestApi.Actor actor, String query) throws Exception {
        long count = reports.statementCount(() -> reports.read(actor, query));
        System.out.printf("Ticket 50 IT-50-09 %s: %d statements%n", label, count);
        return count;
    }

    /** The plan of the production statement, bound as the repository binds it; printed as evidence only. */
    private void explain(LocalDate from, LocalDate to) throws Exception {
        var summary = Class.forName("bd.mediwish.report.ReportRepository").getDeclaredField("SUMMARY");
        summary.setAccessible(true);
        try (var entities = api.application().bean(EntityManagerFactory.class).createEntityManager()) {
            var plan = entities.createNativeQuery("EXPLAIN (ANALYZE, BUFFERS) " + summary.get(null))
                    .setParameter("start", midnight(from)).setParameter("end", midnight(to.plusDays(1)))
                    .setParameter("from", from).setParameter("to", to).getResultList();
            System.out.println("Ticket 50 IT-50-09 plan of " + from + " to " + to + ":");
            plan.forEach(line -> System.out.println("  " + line));
        }
    }
}
