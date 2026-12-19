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
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

import static bd.mediwish.catalog.ReportTestApi.CSV_KEYS;
import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.midnight;
import static bd.mediwish.catalog.ReportTestApi.period;
import static bd.mediwish.catalog.ReportTestApi.query;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 51 IT-51-01 (AC1, AC5, I1; implementation plan C3, D6, D8, D11, K1, K2, K8 success half, K14; @cross-35-51,
 * @cross-36-51, @cross-42-51, @cross-50-51) on real PostgreSQL 18 with the real migrations: the export route's contract.
 * Every accepted file is parsed and held against the JSON summary of the same query and the SQL oracle
 * ({@link ReportTestApi#expectExport}), so each row proves the figures of the file, not only its layout. The I1 Order
 * (placed Monday, collected Tuesday, refunded Friday) is in week 0; a corrected collection in week 3, a short one in
 * week 6, the presets around week 46, the Dhaka-edge placements in week 20, the empty week is week 44. The JVM zone is
 * pinned to UTC; row e runs again under Pacific/Kiritimati. Written against the finished route: red until it exists.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-51-01 the CSV export is the summary as a file (@cross-35-51, @cross-36-51, @cross-42-51, @cross-50-51)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportExportIT {
    private static final BigDecimal TOTAL = new BigDecimal(P);
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private CatalogTestApi.Actor customer;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class, MovableReportCalendar.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
        notifications = stack.notifications();
        moderator = stack.moderator();
        admin = stack.admin();
        customer = notifications.customer(false).actor();
        // I1 on week 0: placed Monday, collected Tuesday, refunded Friday
        LocalDate mon = week(0);
        var order = reports.collectedP(customer, dhaka(mon, 10, 0), dhaka(mon.plusDays(1), 13, 0),
                dhaka(mon.plusDays(1), 14, 0));
        reports.refund(order, P, mon.plusDays(4));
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
    void drain() throws Exception { notifications.drain(); }

    // IT-51-01a: the layout on an empty week
    @Test
    @Tag("regression")
    @DisplayName("IT-51-01a an empty week is a BOM, the exact header, CRLF, one data row of zeros and the response headers")
    void anEmptyWeekHasTheExactLayout() throws Exception {
        LocalDate monday = week(44);
        var response = reports.export(moderator, range(monday, monday.plusDays(6)));
        var file = ReportTestApi.expectCsv(response);
        String text = new String(response.body(), StandardCharsets.UTF_8);
        assertThat(response.body()).startsWith((byte) 0xEF, (byte) 0xBB, (byte) 0xBF);
        assertThat(text).isEqualTo("\uFEFF" + String.join(",", CSV_KEYS) + "\r\n" + String.join(",", file.row().values())
                + "\r\n");
        assertThat(file.row()).containsEntry("period", "CUSTOM").containsEntry("from", monday.toString())
                .containsEntry("to", monday.plusDays(6).toString()).containsEntry("timezone", "Asia/Dhaka")
                .containsEntry("ordersPlaced", "0").containsEntry("originalOrderValue", "0.00")
                .containsEntry("collected", "0.00").containsEntry("refunded", "0.00")
                .containsEntry("netCollections", "0.00");
        assertThat(file.fileName()).isEqualTo("medi-wish-report-" + monday.toString().replace("-", "") + "-"
                + monday.plusDays(6).toString().replace("-", "") + ".csv");
        reports.expectExport(admin, monday, monday.plusDays(6));
    }

    // IT-51-01b: both roles, three ranges of the I1 week
    @Test
    @Tag("regression")
    @DisplayName("IT-51-01b Moderator and Admin files for Monday, Tuesday and the week equal the JSON summary and the oracle")
    void bothRolesExportTheSameFigures() throws Exception {
        LocalDate mon = week(0);
        LocalDate tue = mon.plusDays(1);
        record Row(LocalDate from, LocalDate to, Figures expected) {}
        var rows = List.of(new Row(mon, mon, Figures.of(1, P, "0.00", "0.00")),
                new Row(tue, tue, Figures.of(0, "0.00", P, "0.00")),
                new Row(mon, mon.plusDays(6), Figures.of(1, P, P, P)));
        for (var row : rows) {
            var asModerator = reports.expectExport(moderator, row.from(), row.to());
            var asAdmin = reports.expectExport(admin, row.from(), row.to());
            assertThat(asModerator.report().figures()).as("%s to %s", row.from(), row.to()).isEqualTo(row.expected());
            assertThat(asAdmin.figuresRow()).as("Admin's file is the Moderator's apart from the two times")
                    .isEqualTo(asModerator.figuresRow());
        }
    }

    // IT-51-01c: a negative net is a raw number
    @Test
    @Tag("regression")
    @DisplayName("IT-51-01c the Refund day is a negative net written raw, never prefixed")
    void aNegativeNetIsWrittenRaw() throws Exception {
        LocalDate fri = week(0).plusDays(4);
        var file = reports.expectExport(moderator, fri, fri);
        assertThat(file.row()).containsEntry("refunded", P).containsEntry("collected", "0.00")
                .containsEntry("netCollections", "-1040.00");
        assertThat(file.row().values()).noneMatch(cell -> cell.startsWith("'"));
    }

    // IT-51-01d: a correction is in the very next export; a short collection is what was collected
    @Test
    @Tag("regression")
    @DisplayName("IT-51-01d a voided and re-recorded collection moves to its right day at once; a short one is its amount")
    void aCorrectionAndAShortCollectionAreInTheNextExport() throws Exception {
        LocalDate mon = week(3);
        LocalDate tue = mon.plusDays(1);
        LocalDate thu = mon.plusDays(3);
        var order = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        BigDecimal wrong = TOTAL.multiply(BigDecimal.TEN);
        reports.collect(order, CodCollectionTestApi.text(wrong), dhaka(thu, 14, 0));
        var before = reports.expectExport(moderator, thu, thu);
        assertThat(before.report().collected()).isEqualByComparingTo(wrong);

        long version = stack.refunds().version(order.id());
        assertThat(stack.collections().voidCollection(moderator, order.id(), version, CodCollectionTestApi.REASON)
                .statusCode()).isEqualTo(200);
        reports.collect(order, null, dhaka(tue, 14, 0));
        Instant mutated = Instant.now();
        var thursday = reports.expectExport(admin, thu, thu);
        var tuesday = reports.expectExport(moderator, tue, tue);
        assertThat(before.report().collected().subtract(thursday.report().collected()))
                .as("Thursday drops by P x 10").isEqualByComparingTo(wrong);
        assertThat(tuesday.report().collected()).as("Tuesday gains P on the very next export").isEqualByComparingTo(P);
        assertThat(tuesday.dataAsOf().toInstant()).as("dataAsOf is not before the last change")
                .isAfterOrEqualTo(mutated.truncatedTo(ChronoUnit.SECONDS));

        LocalDate shortMonday = week(6);
        var shortOrder = reports.delivered(P, customer, dhaka(shortMonday, 10, 0), dhaka(shortMonday.plusDays(1), 13, 0));
        reports.collect(shortOrder, "1024.00", dhaka(shortMonday.plusDays(1), 14, 0));
        var shortWeek = reports.expectExport(moderator, shortMonday, shortMonday.plusDays(6));
        assertThat(shortWeek.row()).containsEntry("collected", "1024.00").containsEntry("ordersPlaced", "1");
    }

    // IT-51-01e: presets echo their name and resolved dates; the JVM zone changes nothing
    @Test
    @Tag("regression")
    @DisplayName("IT-51-01e Today, Last 7 and Last 30 days name the preset and the resolved dates, in UTC and under Kiritimati")
    void presetsEchoTheirResolvedDates() throws Exception {
        LocalDate friday = week(46).plusDays(4);
        for (int back : new int[] {0, 7, 29}) {
            LocalDate day = friday.minusDays(back);
            reports.collectedP(null, dhaka(day, 9, 0), dhaka(day, 13, 0), dhaka(day, 14, 0));
        }
        reports.today(friday);
        try {
            var expectedFrom = List.of(friday, friday.minusDays(6), friday.minusDays(29));
            var presets = List.of("TODAY", "LAST_7_DAYS", "LAST_30_DAYS");
            var utc = new ArrayList<ReportTestApi.Exported>();
            for (int i = 0; i < presets.size(); i++) {
                var file = reports.expectExport(i % 2 == 0 ? moderator : admin, period(presets.get(i)));
                assertThat(file.report().period()).isEqualTo(presets.get(i));
                assertThat(file.report().from()).isEqualTo(expectedFrom.get(i));
                assertThat(file.report().to()).isEqualTo(friday);
                assertThat(file.fileName()).isEqualTo("medi-wish-report-" + expectedFrom.get(i).toString().replace("-", "")
                        + "-" + friday.toString().replace("-", "") + ".csv");
                utc.add(file);
            }
            assertThat(utc.stream().map(file -> file.report().ordersPlaced())).containsExactly(1, 1, 3);

            TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Kiritimati"));
            try {
                for (int i = 0; i < presets.size(); i++) {
                    var file = reports.expectExport(moderator, period(presets.get(i)));
                    assertThat(file.figuresRow()).as("%s under Kiritimati", presets.get(i))
                            .isEqualTo(utc.get(i).figuresRow());
                    assertThat(file.generatedAt().getOffset().getId()).isEqualTo("+06:00");
                }
            } finally {
                TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
            }
        } finally {
            reports.today(FUTURE);
        }
    }

    // IT-51-01f: the date bounds are the summary's, and the Dhaka day edges land on the right day
    @Test
    @DisplayName("IT-51-01f tomorrow and 367 days are 400, today and 366 days 200; 23:59:59.999999 and 00:00 fall on their own days")
    void theBoundsAreTheSummarysAndTheDayEdgesAreExact() throws Exception {
        reports.today(FUTURE);
        assertError(reports.exportText(moderator, range(FUTURE, FUTURE.plusDays(1)), null), 400, "INVALID_REQUEST");
        reports.expectExport(moderator, FUTURE, FUTURE);
        reports.expectExport(admin, FUTURE.minusDays(365), FUTURE);
        assertError(reports.exportText(admin, range(FUTURE.minusDays(366), FUTURE), null), 400, "INVALID_REQUEST");

        LocalDate day = week(20).plusDays(2);
        Instant lastMoment = midnight(day.plusDays(1)).minus(1, ChronoUnit.MICROS);
        reports.delivered(P, customer, lastMoment, dhaka(day.plusDays(1), 10, 0));
        reports.delivered(P, customer, midnight(day.plusDays(1)), dhaka(day.plusDays(1), 11, 0));
        assertThat(reports.expectExport(moderator, day, day).report().ordersPlaced()).as("23:59:59.999999").isOne();
        assertThat(reports.expectExport(admin, day.plusDays(1), day.plusDays(1)).report().ordersPlaced()).as("00:00")
                .isOne();
        assertThat(reports.expectExport(moderator, day, day.plusDays(1)).report().ordersPlaced()).isEqualTo(2);
    }

    // IT-51-01g: read-only and bounded
    @Test
    @DisplayName("IT-51-01g twenty exports change no table, cost authentication plus one statement on any week and stay under 1 KB")
    void exportsAreReadOnlyAndCostTheSameOnAnyWeek() throws Exception {
        LocalDate empty = week(44);
        LocalDate populated = week(0);
        // an unmeasured warm-up on both weeks and both roles: first-use costs (plan caches, lazy beans) are not counted
        for (var week : List.of(empty, populated)) {
            for (var actor : List.of(moderator, admin)) reports.expectExport(actor, range(week, week.plusDays(6)));
        }
        var refused = reports.statements(() -> reports.exportText(moderator, query("period", "nonsense"), null));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        long authentication = refused.statements();
        reports.expectExport(moderator, period("TODAY"));
        var before = reports.tableHashes();
        assertThat(before).containsKeys("orders", "cod_collections", "refunds", "users");
        for (int i = 0; i < 5; i++) {
            for (var week : List.of(empty, populated)) {
                String query = range(week, week.plusDays(6));
                for (var actor : List.of(moderator, admin)) {
                    long count = reports.statementCount(() -> reports.export(actor, query));
                    assertThat(count).as("authentication plus the one aggregate").isEqualTo(authentication + 1);
                }
            }
        }
        assertThat(reports.tableHashes()).as("no table changed").isEqualTo(before);
        var big = reports.export(admin, range(populated, populated.plusDays(6)));
        assertThat(big.body().length).isLessThan(1024);
        assertThat(reports.expectExport(admin, populated, populated.plusDays(6)).report().figures())
                .isEqualTo(Figures.of(1, P, P, P));
    }
}
