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
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.midnight;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-03 (AC1, AC2, AC4; implementation plan D3, K1, K15, section 5.2) on real PostgreSQL 18: the Asia/Dhaka
 * day is the report's unit whatever the zone of the JVM or the database session. Rows a to d put events on both sides of
 * Dhaka midnight (18:00 UTC): the placement edge to the microsecond, the collection edge to the minute, the Refund date
 * edge, and the UTC-midnight trap (two events on one UTC calendar day that are two Dhaka days apart in the other
 * direction). Row e runs them again after the JVM default zone becomes Pacific/Kiritimati (UTC+14) and the application
 * restarts, and the bodies stay identical apart from {@code asOf}. Row f covers month ends, the leap day of 2024 and the
 * 366-day window. Rows use weeks 0, 2, 4 and 6 (e: 10, 12, 14, 16); row f uses fixed dates. Written test-first.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-50-03 Asia/Dhaka day edges and the JVM zone (@cross-34-50)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportTimeZoneIT {
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    /** One accepted read and its absolute figures. */
    private record Edge(String label, LocalDate from, LocalDate to, Figures expected) {}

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

    // IT-50-03a: the placement edge, to the microsecond
    @Test
    @DisplayName("IT-50-03a an Order placed at 23:59:59.999999 Dhaka is Monday's, one at 00:00:00 is Tuesday's")
    void thePlacementEdgeIsDhakaMidnight() throws Exception {
        check(placementEdge(0));
    }

    // IT-50-03b: the collection edge, to the minute
    @Test
    @DisplayName("IT-50-03b a collection at 23:59 Dhaka is Monday's money, one at 00:00 is Tuesday's")
    void theCollectionEdgeIsDhakaMidnight() throws Exception {
        check(collectionEdge(2));
    }

    // IT-50-03c: the Refund date edge
    @Test
    @DisplayName("IT-50-03c a Refund dated Monday is Monday's, one dated Tuesday is Tuesday's, whatever its record time")
    void theRefundDateEdgeIsTheMoneyDate() throws Exception {
        check(refundEdge(4));
    }

    // IT-50-03d: the UTC-midnight trap
    @Test
    @DisplayName("IT-50-03d two events on two UTC days that are both Tuesday in Dhaka count on Tuesday only")
    void theUtcMidnightTrapIsTuesdayInDhaka() throws Exception {
        check(utcMidnightTrap(6));
    }

    // IT-50-03e: the same rows under another JVM zone
    @Test
    @DisplayName("IT-50-03e a JVM zone of UTC+14 changes no figure of rows a to d")
    void theJvmZoneChangesNothing() throws Exception {
        var edges = new ArrayList<Edge>();
        edges.addAll(placementEdge(10));
        edges.addAll(collectionEdge(12));
        edges.addAll(refundEdge(14));
        edges.addAll(utcMidnightTrap(16));
        var before = new ArrayList<Map<String, Object>>();
        for (var edge : edges) {
            var body = json(reports.read(moderator, ReportTestApi.range(edge.from(), edge.to())));
            ReportTestApi.expectReport(body);
            body.remove("asOf");
            before.add(body);
        }
        check(edges);

        TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Kiritimati"));
        try {
            reports.restart();
            assertThat(TimeZone.getDefault().getID()).isEqualTo("Pacific/Kiritimati");
            check(edges);
            for (int i = 0; i < edges.size(); i++) {
                var edge = edges.get(i);
                var body = json(reports.read(admin, ReportTestApi.range(edge.from(), edge.to())));
                ReportTestApi.expectReport(body);
                body.remove("asOf");
                assertThat(body).as(edge.label()).isEqualTo(before.get(i));
            }
            var preset = reports.report(moderator, ReportTestApi.period("TODAY"));
            assertThat(preset.from()).as("the pinned Dhaka date, not the JVM's").isEqualTo(ReportTestApi.FUTURE);
        } finally {
            TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
            reports.restart();
        }
        check(edges);
    }

    // IT-50-03f: month ends, a leap day and the 366-day window
    @Test
    @DisplayName("IT-50-03f long ranges across a month end and a leap year count their first and last days only")
    void longRangesCountTheirBoundaryDays() throws Exception {
        // 2026-02-28 to 2026-03-01: the end of February, two days.
        rangeWithOutsideDays(LocalDate.of(2026, 2, 28), LocalDate.of(2026, 3, 1), List.of());
        // 30 days across a month end: 2026-05-20 to 2026-06-18 with the month's last and first days inside.
        rangeWithOutsideDays(LocalDate.of(2026, 5, 20), LocalDate.of(2026, 6, 18),
                List.of(LocalDate.of(2026, 5, 31), LocalDate.of(2026, 6, 1)));
        // 366 days: 2024-03-01 to 2025-03-01 (a leap year behind it): accepted; one more day is refused.
        LocalDate from = LocalDate.of(2024, 3, 1);
        LocalDate to = LocalDate.of(2025, 3, 1);
        assertThat(ChronoUnit.DAYS.between(from, to) + 1).isEqualTo(366);
        rangeWithOutsideDays(from, to, List.of());
        assertError(reports.read(moderator, ReportTestApi.range(from.minusDays(1), to)), 400, "INVALID_REQUEST");
        assertError(reports.read(admin, ReportTestApi.range(from, to.plusDays(1))), 400, "INVALID_REQUEST");
        var leap = reports.report(moderator, LocalDate.of(2024, 2, 29), LocalDate.of(2024, 2, 29));
        assertThat(leap.figures()).as("the leap day alone: the outside Order of the 366 window").isEqualTo(
                Figures.of(1, P, P, "0.00"));
    }

    // ---- Rows ----

    private void check(List<Edge> edges) throws Exception {
        for (var edge : edges) {
            reports.expect(moderator, edge.from(), edge.to(), edge.expected());
            reports.expect(admin, edge.from(), edge.to(), edge.expected());
        }
    }

    private List<Edge> placementEdge(int k) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        var last = stack.review().plain(null);
        var first = stack.review().plain(null);
        reports.shiftOrderTo(last.id(), midnight(tue).minus(1, ChronoUnit.MICROS));
        reports.shiftOrderTo(first.id(), midnight(tue));
        assertThat(midnight(tue).minus(1, ChronoUnit.MICROS).toString()).as("the Monday's last microsecond")
                .endsWith("T17:59:59.999999Z");
        var monday = new Figures(1, reports.originalTotal(last.id()), BigDecimal.ZERO, BigDecimal.ZERO);
        var tuesday = new Figures(1, reports.originalTotal(first.id()), BigDecimal.ZERO, BigDecimal.ZERO);
        return List.of(new Edge("a Monday", mon, mon, monday), new Edge("a Tuesday", tue, tue, tuesday),
                new Edge("a both", mon, tue, monday.plus(tuesday)));
    }

    private List<Edge> collectionEdge(int k) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        Instant lastMinute = midnight(tue).minusSeconds(60);
        Instant firstMinute = midnight(tue);
        reports.collected(P, null, lastMinute.minus(2, ChronoUnit.DAYS), lastMinute.minus(1, ChronoUnit.DAYS), lastMinute);
        reports.collected(P, null, firstMinute.minus(2, ChronoUnit.DAYS), firstMinute.minus(1, ChronoUnit.DAYS),
                firstMinute);
        assertThat(lastMinute.toString()).endsWith("T17:59:00Z");
        assertThat(firstMinute.toString()).endsWith("T18:00:00Z");
        var money = Figures.of(0, "0.00", P, "0.00");
        return List.of(new Edge("b Monday", mon, mon, money), new Edge("b Tuesday", tue, tue, money),
                new Edge("b both", mon, tue, Figures.of(0, "0.00", "2080.00", "0.00")));
    }

    private List<Edge> refundEdge(int k) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        var onMonday = reports.collectedP(null, dhaka(mon, 9, 0), dhaka(mon, 12, 0), dhaka(mon, 13, 0));
        var onTuesday = reports.collectedP(null, dhaka(mon, 9, 30), dhaka(mon, 12, 0), dhaka(mon, 13, 0));
        reports.refund(onMonday, P, mon);
        reports.refund(onTuesday, P, tue);
        // The record times sit on the other side of UTC midnight than the money dates: the date is the money date.
        reports.processedAt(onMonday.id(), null, midnight(tue).plusSeconds(1800));
        reports.processedAt(onTuesday.id(), null, midnight(mon).plusSeconds(1800));
        var mondayMoney = Figures.of(2, "2080.00", "2080.00", P);
        var tuesdayMoney = Figures.of(0, "0.00", "0.00", P);
        return List.of(new Edge("c Monday", mon, mon, mondayMoney), new Edge("c Tuesday", tue, tue, tuesdayMoney),
                new Edge("c both", mon, tue, Figures.of(2, "2080.00", "2080.00", "2080.00")));
    }

    private List<Edge> utcMidnightTrap(int k) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        // Both Orders are placed and collected on Tuesday in Dhaka, on two different UTC dates.
        Instant mondayUtc2330 = midnight(tue).plus(5, ChronoUnit.HOURS).plusSeconds(1800);
        Instant tuesdayUtc0030 = midnight(tue).plus(6, ChronoUnit.HOURS).plusSeconds(1800);
        assertThat(mondayUtc2330.toString()).endsWith("T23:30:00Z");
        assertThat(tuesdayUtc0030.toString()).endsWith("T00:30:00Z");
        assertThat(mondayUtc2330.atZone(java.time.ZoneOffset.UTC).toLocalDate()).isEqualTo(mon);
        assertThat(tuesdayUtc0030.atZone(java.time.ZoneOffset.UTC).toLocalDate()).isEqualTo(tue);
        // each Order: placed, delivered ten and collected twenty minutes later, all on its own UTC day
        for (Instant placed : List.of(mondayUtc2330, tuesdayUtc0030)) {
            reports.collected(P, null, placed, placed.plusSeconds(600), placed.plusSeconds(1200));
        }
        var tuesday = Figures.of(2, "2080.00", "2080.00", "0.00");
        return List.of(new Edge("d Monday", mon, mon, Figures.none()), new Edge("d Tuesday", tue, tue, tuesday),
                new Edge("d both", mon, tue, tuesday));
    }

    /**
     * One Order on each of the first day, the last day and the days just outside the range (and any extra inside days),
     * collected the same day: the range counts the inside ones and nothing else.
     */
    private void rangeWithOutsideDays(LocalDate from, LocalDate to, List<LocalDate> extraInside) throws Exception {
        var inside = new ArrayList<LocalDate>(List.of(from, to));
        inside.addAll(extraInside);
        for (LocalDate day : inside) day(day);
        day(from.minusDays(1));
        day(to.plusDays(1));
        BigDecimal money = new BigDecimal(P).multiply(BigDecimal.valueOf(inside.size()));
        var expected = new Figures(inside.size(), money, money, BigDecimal.ZERO);
        reports.expect(moderator, from, to, expected);
        reports.expect(admin, from, to, expected);
    }

    /** An Order placed, delivered and collected on {@code day} (Asia/Dhaka). */
    private void day(LocalDate day) throws Exception {
        reports.collectedP(null, dhaka(day, 9, 0), dhaka(day, 13, 0), dhaka(day, 14, 0));
    }
}
