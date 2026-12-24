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
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.ReportTestApi.CSV_KEYS;
import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.midnight;
import static bd.mediwish.catalog.ReportTestApi.period;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Tickets 50 and 51, IT-50-01 to IT-50-04, IT-51-01 (AC1 to AC5, U1; implementation plan C1 to C3, D3, D4, K1, I1) on
 * real PostgreSQL 18 with the real migrations: the figures of the dated report, as the JSON summary and as the CSV file.
 * Where a case says "both routes", {@link ReportTestApi#expectExport} holds the file against the JSON summary of the same
 * query and the independent SQL oracle. Each case has its own Monday-to-Sunday weeks, so every expected figure is
 * absolute: week 44 (empty, must stay empty), weeks 42 to 46 (presets), 0 (the I1 chain on one Order of 1,040.00), 3
 * (revision), 6 (unpaid), 9 and 10 (requests), 12 (correction), 15 (short and over), 18 to 24 (Dhaka day edges). The
 * report calendar is pinned to {@link ReportTestApi#FUTURE} unless a case sets another day, and the JVM zone is pinned to
 * UTC so that a default-zone date bug cannot hide behind this machine's Asia/Dhaka zone. Cost, parameters, privacy and
 * recovery are {@link ReportExportIT}.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-50-01 to IT-50-04 and IT-51-01 dated report figures (@cross-34-50, @cross-35-50, @cross-36-50, "
        + "@cross-38-50, @cross-39-50, @cross-41-50, @cross-42-50, @cross-43-50, @cross-35-51, @cross-36-51, "
        + "@cross-42-51, @cross-50-51)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportIT {
    private static final BigDecimal TOTAL = new BigDecimal(P);
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private CatalogTestApi.Actor customer;

    /** One accepted range of days and its absolute figures. */
    private record Edge(String label, LocalDate from, LocalDate to, Figures expected) {}

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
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

    // IT-50-01a, IT-51-01a: the exact shape on an empty week, as JSON and as a file
    @Test
    @DisplayName("IT-50-01a and IT-51-01a an empty week answers exact zeros as JSON and as a file of one row, both roles")
    void anEmptyWeekHasTheExactShape() throws Exception {
        LocalDate monday = week(44);
        LocalDate sunday = monday.plusDays(6);
        Instant before = Instant.now();
        var shown = reports.report(moderator, monday, sunday);
        Instant after = Instant.now();
        assertThat(shown.period()).isEqualTo("CUSTOM");
        assertThat(shown.from()).isEqualTo(monday);
        assertThat(shown.to()).isEqualTo(sunday);
        assertThat(shown.figures()).isEqualTo(Figures.none());
        assertThat(shown.netCollections()).isEqualByComparingTo("0.00");
        assertThat(Instant.parse(shown.asOf())).as("asOf is the database time of the read")
                .isBetween(before.minusSeconds(5), after.plusSeconds(5));

        var today = reports.report(admin, period("TODAY"));
        assertThat(today.period()).isEqualTo("TODAY");
        assertThat(today.from()).isEqualTo(FUTURE);
        assertThat(today.to()).isEqualTo(FUTURE);
        assertThat(today.figures()).isEqualTo(Figures.none());
        var raw = api.send("GET", ReportTestApi.ROUTE + period("LAST_7_DAYS"), moderator, null);
        assertThat(raw.statusCode()).isEqualTo(200);
        assertThat(raw.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(raw.headers().firstValue("X-Request-ID")).isPresent();
        assertThat(json(raw).get("timezone")).isEqualTo("Asia/Dhaka");

        for (var actor : List.of(moderator, admin)) {
            var response = reports.export(actor, range(monday, sunday));
            var file = ReportTestApi.expectCsv(response);
            assertThat(response.body()).startsWith((byte) 0xEF, (byte) 0xBB, (byte) 0xBF);
            assertThat(new String(response.body(), StandardCharsets.UTF_8)).isEqualTo("\uFEFF"
                    + String.join(",", CSV_KEYS) + "\r\n" + String.join(",", file.row().values()) + "\r\n");
            assertThat(file.row()).containsEntry("period", "CUSTOM").containsEntry("from", monday.toString())
                    .containsEntry("to", sunday.toString()).containsEntry("timezone", "Asia/Dhaka")
                    .containsEntry("ordersPlaced", "0").containsEntry("originalOrderValue", "0.00")
                    .containsEntry("collected", "0.00").containsEntry("refunded", "0.00")
                    .containsEntry("netCollections", "0.00");
            assertThat(file.fileName()).isEqualTo(fileName(monday, sunday));
            reports.expectExport(actor, monday, sunday);
        }
    }

    // IT-50-01e, IT-51-01e: the presets are the explicit dates around the Dhaka today
    @Test
    @DisplayName("IT-50-01e and IT-51-01e Today, Last 7 and Last 30 days are the explicit Dhaka dates, edges included")
    void presetsMatchTheExplicitDates() throws Exception {
        LocalDate friday = week(46).plusDays(4);
        for (int back : new int[] {0, 6, 7, 29, 30}) {
            LocalDate day = friday.minusDays(back);
            reports.collectedP(null, dhaka(day, 9, 0), dhaka(day, 13, 0), dhaka(day, 14, 0));
        }
        record Preset(String name, LocalDate from, Figures expected) {}
        reports.today(friday);
        try {
            for (var preset : List.of(new Preset("TODAY", friday, Figures.of(1, P, P, "0.00")),
                    // Friday and Friday minus 6; minus 7 is outside
                    new Preset("LAST_7_DAYS", friday.minusDays(6), Figures.of(2, "2080.00", "2080.00", "0.00")),
                    // down to Friday minus 29; minus 30 is outside
                    new Preset("LAST_30_DAYS", friday.minusDays(29), Figures.of(4, "4160.00", "4160.00", "0.00")))) {
                var shown = reports.report(moderator, period(preset.name()));
                assertThat(shown.period()).isEqualTo(preset.name());
                assertThat(List.of(shown.from(), shown.to())).as(preset.name()).containsExactly(preset.from(), friday);
                assertThat(shown.figures()).as(preset.name()).isEqualTo(preset.expected());
                var file = reports.expectExport(admin, period(preset.name()));
                assertThat(file.row()).containsEntry("period", preset.name())
                        .containsEntry("from", preset.from().toString()).containsEntry("to", friday.toString());
                assertThat(file.fileName()).isEqualTo(fileName(preset.from(), friday));
                var explicit = reports.expectExport(admin, preset.from(), friday);
                assertThat(explicit.report().period()).isEqualTo("CUSTOM");
                assertThat(explicit.report().figures()).as("%s as dates", preset.name()).isEqualTo(preset.expected());
            }
        } finally {
            reports.today(FUTURE);
        }
    }

    // IT-50-02a to f and l, IT-50-04c, d and f, IT-51-01b and c: one Order through its days, then late processing
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02a-f P is counted Monday, collected Tuesday, refunded Friday and nowhere else, whatever the "
            + "processing days and replays")
    void oneAccountOrderMovesTheFiguresOnItsEventDays() throws Exception {
        RefundTestApi.withinDhakaDay(this::theChainOfOneOrder);
    }

    private void theChainOfOneOrder(LocalDate runDay) throws Exception {
        LocalDate mon = week(0);
        LocalDate tue = mon.plusDays(1);
        LocalDate wed = mon.plusDays(2);
        LocalDate thu = mon.plusDays(3);
        LocalDate fri = mon.plusDays(4);
        LocalDate sun = mon.plusDays(6);
        var runDayBefore = reports.figures(runDay, runDay);

        var order = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        var collectBody = CodCollectionTestApi.recordBody(stack.review().version(order.id()), P,
                CodCollectionTestApi.minuteText(dhaka(tue, 14, 0)), null);
        assertThat(collections.recordCollection(moderator, order.id(), collectBody).statusCode()).isEqualTo(200);
        assertError(collections.recordCollection(moderator, order.id(), collectBody), 409, "STALE_UPDATE");
        refunds.pending(order, moderator);
        refunds.approved(moderator, order.id(), P);
        var recordBody = RefundTestApi.recordBody(stack.review().version(order.id()), P, fri.toString(),
                RefundTestApi.syntheticRefundReference(), null);
        assertThat(refunds.recordRefund(moderator, order.id(), recordBody).statusCode()).isEqualTo(200);
        assertError(refunds.recordRefund(moderator, order.id(), recordBody), 409, "STALE_UPDATE");

        // the processing times move away from the money dates; the Delivered day moves to Wednesday
        Instant lateCollection = dhaka(tue, 14, 0).plus(31, ChronoUnit.DAYS);
        Instant lateRefund = dhaka(fri, 12, 0).plus(21, ChronoUnit.DAYS);
        reports.processedAt(order.id(), lateCollection, lateRefund);
        reports.moveDeliveredTo(order.id(), dhaka(wed, 9, 0));
        assertThat(api.database().single("SELECT (recorded_at - collected_at) >= interval '30 days' FROM cod_collections "
                + "WHERE order_id = ?::uuid AND voided_at IS NULL", Boolean.class, order.id())).isTrue();

        both(mon, mon, Figures.of(1, P, "0.00", "0.00"));
        both(tue, tue, Figures.of(0, "0.00", P, "0.00"));
        both(wed, wed, Figures.none());
        both(thu, thu, Figures.none());
        var friday = both(fri, fri, Figures.of(0, "0.00", "0.00", P));
        // a negative net is not clamped, and is written raw, never prefixed
        assertThat(friday.report().netCollections()).isEqualByComparingTo("-1040.00");
        assertThat(json(reports.read(admin, range(fri, fri)))).containsEntry("netCollections", "-1040.00")
                .containsEntry("refunded", P).containsEntry("collected", "0.00");
        assertThat(friday.row()).containsEntry("netCollections", "-1040.00").containsEntry("refunded", P)
                .containsEntry("collected", "0.00");
        assertThat(friday.row().values()).noneMatch(cell -> cell.startsWith("'"));
        assertThat(new String(reports.export(admin, range(fri, fri)).body(), StandardCharsets.UTF_8))
                .contains(",-1040.00\r\n").doesNotContain("'");
        both(mon.plusDays(5), sun, Figures.none());
        for (Instant processed : List.of(lateCollection, lateRefund)) {
            both(ReportTestApi.dhakaDate(processed), ReportTestApi.dhakaDate(processed), Figures.none());
        }
        both(tue, thu, Figures.of(0, "0.00", P, "0.00"));
        assertThat(both(mon, sun, Figures.of(1, P, P, P)).report().netCollections()).isEqualByComparingTo("0.00");

        // Admin's answer is the Moderator's apart from the times
        for (var days : List.of(List.of(mon, mon), List.of(tue, tue), List.of(mon, sun))) {
            var asModerator = json(reports.read(moderator, range(days.get(0), days.get(1))));
            var asAdmin = json(reports.read(admin, range(days.get(0), days.get(1))));
            asModerator.remove("asOf");
            asAdmin.remove("asOf");
            assertThat(asAdmin).as("JSON %s to %s", days.get(0), days.get(1)).isEqualTo(asModerator);
            assertThat(reports.expectExport(admin, days.get(0), days.get(1)).figuresRow())
                    .as("file %s to %s", days.get(0), days.get(1))
                    .isEqualTo(reports.expectExport(moderator, days.get(0), days.get(1)).figuresRow());
        }

        // the run day gained nothing from the whole fixture (a delta: the run day holds the other fixtures' writes)
        assertThat(reports.figures(runDay, runDay)).as("the run day").isEqualTo(runDayBefore);
        assertThat(reports.report(moderator, runDay, runDay).figures()).isEqualTo(runDayBefore);
    }

    // IT-50-02g, IT-50-04g: a revision keeps the placement value
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02g a revision before dispatch keeps the placement value; the lower total is what is collected")
    void aRevisionKeepsTheOriginalValueOnTheFirstDay() throws Exception {
        LocalDate mon = week(3);
        LocalDate tue = mon.plusDays(1);
        var order = reports.revisedCollected(customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        BigDecimal original = reports.originalTotal(order.id());
        BigDecimal revised = collections.payable(order.id());
        assertThat(api.database().single("SELECT count(*) FROM order_revisions WHERE order_id = ?::uuid", Long.class,
                order.id())).as("a stored revision").isPositive();
        assertThat(revised).isLessThan(original);
        reports.expect(moderator, mon, mon, new Figures(1, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(admin, tue, tue, new Figures(0, BigDecimal.ZERO, revised, BigDecimal.ZERO));
        reports.expect(moderator, mon.plusDays(2), mon.plusDays(6), Figures.none());
        reports.expect(moderator, mon, mon.plusDays(6), new Figures(1, original, revised, BigDecimal.ZERO));
    }

    // IT-50-02h, IT-50-04b: unpaid and cancelled Orders are placed, not collected
    @Test
    @Tag("regression")
    @DisplayName("IT-50-04b Delivered-not-collected, Out, Failed, Returned, Cancelled and rejected Orders are placed "
            + "with collected 0.00")
    void unpaidOrdersAreCountedAsPlacedOnly() throws Exception {
        LocalDate mon = week(6);
        var unpaid = new ArrayList<ManualReviewTestApi.Placed>();
        unpaid.add(reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(mon.plusDays(1), 13, 0)));
        var out = stack.outcomes().outOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, stack.assignee());
        var failed = stack.outcomes().failedOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, stack.assignee());
        reports.shiftOrderTo(out.id(), dhaka(mon, 11, 0));
        reports.shiftOrderTo(failed.id(), dhaka(mon, 12, 0));
        unpaid.add(out);
        unpaid.add(failed);
        unpaid.add(reports.cancelledAfterDispatchAndReturned(customer, dhaka(mon, 13, 0)));
        unpaid.add(reports.cancelledBeforeDispatch(customer, dhaka(mon, 14, 0)));
        var flagged = stack.cancels().rejected(customer, moderator);
        reports.shiftOrderTo(flagged.id(), dhaka(mon, 15, 0));
        unpaid.add(flagged);
        BigDecimal original = BigDecimal.ZERO;
        for (var order : unpaid) {
            original = original.add(reports.originalTotal(order.id()));
            assertThat(api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid", Long.class,
                    order.id())).as("nothing collected so far").isZero();
        }

        reports.expect(moderator, mon, mon, new Figures(6, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(admin, mon, mon.plusDays(6), new Figures(6, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(moderator, mon.plusDays(1), mon.plusDays(6), Figures.none());

        // positive control: the Delivered Order collected becomes money on the collection day only
        reports.collect(unpaid.getFirst(), null, dhaka(mon.plusDays(1), 14, 0));
        reports.expect(moderator, mon, mon.plusDays(6), new Figures(6, original, TOTAL, BigDecimal.ZERO));
        reports.expect(moderator, mon, mon, new Figures(6, original, BigDecimal.ZERO, BigDecimal.ZERO));
    }

    // IT-50-02i, IT-50-04a: a request or an approval is not money; the record date is
    @Test
    @Tag("regression")
    @DisplayName("IT-50-04a pending, approved, rejected and withdrawn requests are not refunded money; a recorded "
            + "Refund counts on its recorded date")
    void requestsThatAreNotRecordedAreNotMoney() throws Exception {
        LocalDate mon = week(9);
        LocalDate tue = mon.plusDays(1);
        LocalDate fri = mon.plusDays(4);
        LocalDate nextMonday = mon.plusDays(7);
        reports.expect(moderator, mon, mon.plusDays(6), Figures.none());
        var pending = collectedP(mon);
        var approved = collectedP(mon);
        var rejected = collectedP(mon);
        var withdrawn = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));

        refunds.pending(pending, moderator);
        refunds.pending(approved, moderator);
        refunds.approved(moderator, approved.id(), P);
        refunds.pending(rejected, moderator);
        refunds.rejected(moderator, rejected.id(), RefundTestApi.REJECTION);
        reports.collect(withdrawn, "1044.00", dhaka(tue, 14, 0));
        assertThat(state(withdrawn.id())).as("the excess request is open").isEqualTo(RefundTestApi.PENDING);
        var money = new BigDecimal("4160.00");
        reports.expect(moderator, mon, mon.plusDays(6),
                new Figures(4, money, money.add(new BigDecimal("4.00")), BigDecimal.ZERO));
        refunds.voided(moderator, withdrawn.id());
        assertThat(state(withdrawn.id())).as("a void withdraws the excess request").isEqualTo(RefundTestApi.WITHDRAWN);
        // the void alone: exactly the voided amount leaves, the other three stay
        reports.expect(moderator, mon, mon.plusDays(6), new Figures(4, money, new BigDecimal("3120.00"), BigDecimal.ZERO));
        reports.collect(withdrawn, null, dhaka(tue, 14, 0));

        assertThat(List.of(state(pending.id()), state(approved.id()), state(rejected.id())))
                .containsExactly(RefundTestApi.PENDING, RefundTestApi.APPROVED, RefundTestApi.REJECTED);
        assertThat(api.database().single("SELECT count(*) FROM refunds WHERE order_id IN (?::uuid, ?::uuid, ?::uuid, "
                + "?::uuid)", Long.class, pending.id(), approved.id(), rejected.id(), withdrawn.id())).as("no Refund row")
                .isZero();
        for (var actor : List.of(moderator, admin)) {
            reports.expect(actor, mon, mon.plusDays(6), new Figures(4, money, money, BigDecimal.ZERO));
        }
        reports.expect(moderator, mon.plusDays(2), mon.plusDays(6), Figures.none());

        // the approved request recorded for the next Monday: that day has it, the days before stay empty
        refunds.recordedRefund(moderator, approved.id(), P, nextMonday, RefundTestApi.syntheticRefundReference(), null);
        reports.expect(moderator, fri, fri, Figures.none());
        reports.expect(moderator, nextMonday, nextMonday, Figures.of(0, "0.00", "0.00", P));
        reports.expect(admin, mon, nextMonday.plusDays(6), new Figures(4, money, money, TOTAL));
    }

    // IT-50-02j, IT-50-04e, IT-51-01d: a corrected collection moves the money to its corrected day at once (no cache)
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02j a wrong collection voided and re-recorded on its right day is counted there at once, in "
            + "each committed state")
    void aCorrectedCollectionIsCountedOnTheCorrectedDay() throws Exception {
        LocalDate mon = week(12);
        LocalDate tue = mon.plusDays(1);
        LocalDate thu = mon.plusDays(3);
        LocalDate sun = mon.plusDays(6);
        var order = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        BigDecimal wrong = TOTAL.multiply(BigDecimal.TEN);
        reports.collect(order, CodCollectionTestApi.text(wrong), dhaka(thu, 14, 0));
        // recorded wrong: ten times the price on Thursday
        var thursday = both(thu, thu, new Figures(0, BigDecimal.ZERO, wrong, BigDecimal.ZERO));
        both(tue, tue, Figures.none());
        both(mon, sun, new Figures(1, TOTAL, wrong, BigDecimal.ZERO));

        long version = refunds.version(order.id());
        assertThat(collections.voidCollection(moderator, order.id(), version, CodCollectionTestApi.REASON).statusCode())
                .isEqualTo(200);
        // voided: 0.00 on every day of the week, and the voided row stays
        for (int day = 0; day < 7; day++) {
            LocalDate date = mon.plusDays(day);
            both(date, date, day == 0 ? Figures.of(1, P, "0.00", "0.00") : Figures.none());
        }
        both(mon, sun, Figures.of(1, P, "0.00", "0.00"));
        assertThat(api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid "
                + "AND voided_at IS NOT NULL", Long.class, order.id())).as("the voided row stays").isOne();

        reports.collect(order, null, dhaka(tue, 14, 0));
        Instant changed = Instant.now();
        var tuesday = both(tue, tue, Figures.of(0, "0.00", P, "0.00"));
        both(thu, thu, Figures.none());
        both(mon, sun, Figures.of(1, P, P, "0.00"));
        assertThat(tuesday.dataAsOf().toInstant()).as("the file's dataAsOf is not before the last change")
                .isAfterOrEqualTo(changed.truncatedTo(ChronoUnit.SECONDS));
        assertThat(thursday.report().collected()).as("the first file had the wrong amount").isEqualByComparingTo(wrong);
        assertThat(collections.collectionRows(order.id())).as("the voided row stays as history").hasSize(2);
    }

    // IT-50-02k, IT-51-01d: a short and an over payment
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02k a short collection counts what was collected; an excess is money until it is refunded")
    void shortAndOverCollectionsCountTheAmountsActuallyCollected() throws Exception {
        LocalDate mon = week(15);
        LocalDate tue = mon.plusDays(1);
        LocalDate fri = mon.plusDays(4);
        var shortOrder = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        reports.collect(shortOrder, "1024.00", dhaka(tue, 14, 0));
        var overOrder = reports.delivered(P, customer, dhaka(mon, 11, 0), dhaka(tue, 13, 0));
        reports.collectOverAndRefundExcess(overOrder, "4.00", dhaka(tue, 14, 0), fri);

        both(mon, mon, Figures.of(2, "2080.00", "0.00", "0.00"));
        both(tue, tue, Figures.of(0, "0.00", "2068.00", "0.00"));
        var friday = both(fri, fri, Figures.of(0, "0.00", "0.00", "4.00"));
        assertThat(friday.report().netCollections()).isEqualByComparingTo("-4.00");
        var weekly = both(mon, mon.plusDays(6), Figures.of(2, "2080.00", "2068.00", "4.00"));
        assertThat(weekly.report().netCollections()).isEqualByComparingTo("2064.00");
        assertThat(api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid "
                + "AND source = 'COLLECTION_EXCESS' AND state = 'COMPLETED'", Long.class, overOrder.id())).isOne();
    }

    // IT-50-03a to e, IT-50-07b, IT-51-01e and f: Dhaka day edges, under another JVM zone and after a restart
    @Test
    @Tag("recovery")
    @DisplayName("IT-50-03a-e every day edge is a Dhaka midnight, in a UTC JVM and in a JVM at UTC+14 after a restart")
    void theJvmZoneChangesNothing() throws Exception {
        var edges = new ArrayList<Edge>();
        edges.addAll(placementEdge(18));
        edges.addAll(collectionEdge(20));
        edges.addAll(refundEdge(22));
        edges.addAll(utcMidnightTrap(24));
        check(edges);
        var bodies = new ArrayList<Map<String, Object>>();
        for (var edge : edges) bodies.add(body(moderator, edge));
        var presets = List.of("TODAY", "LAST_7_DAYS", "LAST_30_DAYS");
        var files = new ArrayList<ReportTestApi.Exported>();
        for (String preset : presets) files.add(reports.expectExport(moderator, period(preset)));

        TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Kiritimati"));
        try {
            reports.restart();
            assertThat(TimeZone.getDefault().getID()).isEqualTo("Pacific/Kiritimati");
            check(edges);
            for (int i = 0; i < edges.size(); i++) {
                assertThat(body(admin, edges.get(i))).as(edges.get(i).label()).isEqualTo(bodies.get(i));
            }
            assertThat(reports.report(moderator, period("TODAY")).from()).as("the pinned Dhaka date, not the JVM's")
                    .isEqualTo(FUTURE);
            for (int i = 0; i < presets.size(); i++) {
                var file = reports.expectExport(admin, period(presets.get(i)));
                assertThat(file.figuresRow()).as("%s under Kiritimati", presets.get(i))
                        .isEqualTo(files.get(i).figuresRow());
                assertThat(file.fileName()).isEqualTo(files.get(i).fileName());
                assertThat(file.generatedAt().getOffset()).isEqualTo(ZoneOffset.ofHours(6));
                assertThat(file.dataAsOf().getOffset()).isEqualTo(ZoneOffset.ofHours(6));
            }
        } finally {
            TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
            reports.restart();
        }
        check(edges);
    }

    // ---- Dhaka day edges ----

    /** Each edge on both routes, for both roles, and against the oracle; a failure names the edge. */
    private void check(List<Edge> edges) throws Exception {
        for (var edge : edges) {
            for (var actor : List.of(moderator, admin)) {
                assertThat(reports.report(actor, edge.from(), edge.to()).figures()).as(edge.label())
                        .isEqualTo(edge.expected());
                assertThat(reports.expectExport(actor, edge.from(), edge.to()).report().figures())
                        .as("%s: file", edge.label()).isEqualTo(edge.expected());
            }
            assertThat(reports.figures(edge.from(), edge.to())).as("%s: oracle", edge.label()).isEqualTo(edge.expected());
        }
    }

    /** The JSON body of the edge without {@code asOf}. */
    private Map<String, Object> body(CatalogTestApi.Actor actor, Edge edge) throws Exception {
        var body = json(reports.read(actor, range(edge.from(), edge.to())));
        ReportTestApi.expectReport(body);
        body.remove("asOf");
        return body;
    }

    /** IT-50-03a: an Order placed at 23:59:59.999999 Dhaka is Monday's, one at 00:00:00 is Tuesday's. */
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
        return List.of(new Edge("placement Monday", mon, mon, monday), new Edge("placement Tuesday", tue, tue, tuesday),
                new Edge("placement both", mon, tue, monday.plus(tuesday)));
    }

    /** IT-50-03b: a collection at 23:59 Dhaka is Monday's money, one at 00:00 is Tuesday's. */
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
        return List.of(new Edge("collection Monday", mon, mon, money), new Edge("collection Tuesday", tue, tue, money),
                new Edge("collection both", mon, tue, Figures.of(0, "0.00", "2080.00", "0.00")));
    }

    /** IT-50-03c: the Refund date decides, whatever its record time. */
    private List<Edge> refundEdge(int k) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        var onMonday = reports.collectedP(null, dhaka(mon, 9, 0), dhaka(mon, 12, 0), dhaka(mon, 13, 0));
        var onTuesday = reports.collectedP(null, dhaka(mon, 9, 30), dhaka(mon, 12, 0), dhaka(mon, 13, 0));
        reports.refund(onMonday, P, mon);
        reports.refund(onTuesday, P, tue);
        // the record times sit on the other side of UTC midnight than the money dates: the date is the money date
        reports.processedAt(onMonday.id(), null, midnight(tue).plusSeconds(1800));
        reports.processedAt(onTuesday.id(), null, midnight(mon).plusSeconds(1800));
        var mondayMoney = Figures.of(2, "2080.00", "2080.00", P);
        var tuesdayMoney = Figures.of(0, "0.00", "0.00", P);
        return List.of(new Edge("refund Monday", mon, mon, mondayMoney), new Edge("refund Tuesday", tue, tue, tuesdayMoney),
                new Edge("refund both", mon, tue, Figures.of(2, "2080.00", "2080.00", "2080.00")));
    }

    /** IT-50-03d: two events on two UTC days that are both Tuesday in Dhaka count on Tuesday. */
    private List<Edge> utcMidnightTrap(int k) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        Instant mondayUtc2330 = midnight(tue).plus(5, ChronoUnit.HOURS).plusSeconds(1800);
        Instant tuesdayUtc0030 = midnight(tue).plus(6, ChronoUnit.HOURS).plusSeconds(1800);
        assertThat(mondayUtc2330.toString()).endsWith("T23:30:00Z");
        assertThat(tuesdayUtc0030.toString()).endsWith("T00:30:00Z");
        assertThat(mondayUtc2330.atZone(ZoneOffset.UTC).toLocalDate()).isEqualTo(mon);
        assertThat(tuesdayUtc0030.atZone(ZoneOffset.UTC).toLocalDate()).isEqualTo(tue);
        // each Order: placed, delivered ten and collected twenty minutes later, all on its own UTC day
        for (Instant placed : List.of(mondayUtc2330, tuesdayUtc0030)) {
            reports.collected(P, null, placed, placed.plusSeconds(600), placed.plusSeconds(1200));
        }
        var tuesday = Figures.of(2, "2080.00", "2080.00", "0.00");
        return List.of(new Edge("UTC midnight Monday", mon, mon, Figures.none()),
                new Edge("UTC midnight Tuesday", tue, tue, tuesday), new Edge("UTC midnight both", mon, tue, tuesday));
    }

    // ---- Fixtures ----

    /** The figures of the inclusive days on both routes: the JSON summary, the file and the SQL oracle. */
    private ReportTestApi.Exported both(LocalDate from, LocalDate to, Figures expected) throws Exception {
        reports.expect(moderator, from, to, expected);
        var file = reports.expectExport(admin, from, to);
        assertThat(file.report().figures()).as("file %s to %s", from, to).isEqualTo(expected);
        return file;
    }

    private ManualReviewTestApi.Placed collectedP(LocalDate monday) throws Exception {
        return reports.collectedP(customer, dhaka(monday, 10, 0), dhaka(monday.plusDays(1), 13, 0),
                dhaka(monday.plusDays(1), 14, 0));
    }

    /** The state of the Order's newest Refund request. */
    private String state(String orderId) throws Exception {
        return refunds.refundRows(orderId).getLast().state();
    }

    private static String fileName(LocalDate from, LocalDate to) {
        return "medi-wish-report-" + from.toString().replace("-", "") + "-" + to.toString().replace("-", "") + ".csv";
    }
}
