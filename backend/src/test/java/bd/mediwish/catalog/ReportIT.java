package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.period;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-01 and IT-50-02 (AC1 to AC5, U1; implementation plan C1 to C3, D3, D4, I1) on real PostgreSQL 18
 * with the real migrations: the Reports summary route's contract (shape, both roles, read-only, no identifiers, the
 * presets), and the I1 chain on one Order of 1,040.00: placed Monday, collected Tuesday, processed Wednesday, refunded
 * Friday. Each fixture row uses its own Monday-to-Sunday week (rows a to f use week 0, g week 3, h week 6, i week 9, j
 * week 12, k week 15, l week 18; IT-50-01 uses weeks 40 to 46) so every expected figure is absolute. Every figure is
 * also compared with an independent SQL oracle. The JVM zone is pinned to UTC so a default-zone date bug cannot hide
 * behind this machine's Asia/Dhaka zone. Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-50-01 and IT-50-02 dated report (@cross-34-50, @cross-25-50, @cross-35-50, @cross-36-50, "
        + "@cross-38-50, @cross-39-50, @cross-41-50, @cross-42-50, @cross-43-50)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportIT {
    private static final BigDecimal TOTAL = new BigDecimal(P);
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private NotificationTestApi notifications;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
        notifications = stack.notifications();
        collections = stack.collections();
        refunds = stack.refunds();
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
    void drain() throws Exception { notifications.drain(); }

    // ---- IT-50-01: the route's contract ----

    // IT-50-01a: the exact shape on an empty week
    @Test
    @DisplayName("IT-50-01a an empty week answers the exact body of zeroes for a preset and for dates")
    void anEmptyWeekHasTheExactShape() throws Exception {
        LocalDate monday = week(44);
        Instant before = Instant.now();
        var shown = reports.report(moderator, monday, monday.plusDays(6));
        Instant after = Instant.now();
        assertThat(shown.period()).isEqualTo("CUSTOM");
        assertThat(shown.from()).isEqualTo(monday);
        assertThat(shown.to()).isEqualTo(monday.plusDays(6));
        assertThat(shown.figures()).isEqualTo(Figures.none());
        assertThat(shown.netCollections()).isEqualByComparingTo("0.00");
        assertThat(Instant.parse(shown.asOf())).as("asOf is the database time of the read")
                .isBetween(before.minusSeconds(5), after.plusSeconds(5));

        var today = reports.report(admin, period("TODAY"));
        assertThat(today.period()).isEqualTo("TODAY");
        assertThat(today.from()).isEqualTo(ReportTestApi.FUTURE);
        assertThat(today.to()).isEqualTo(ReportTestApi.FUTURE);
        assertThat(today.figures()).isEqualTo(Figures.none());
        var raw = api.send("GET", ReportTestApi.ROUTE + period("LAST_7_DAYS"), moderator, null);
        assertThat(raw.statusCode()).isEqualTo(200);
        assertThat(raw.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(raw.headers().firstValue("X-Request-ID")).isPresent();
        assertThat(json(raw).get("timezone")).isEqualTo("Asia/Dhaka");
    }

    // IT-50-01b: Admin and Moderator read the same figures
    @Test
    @DisplayName("IT-50-01b Admin and Moderator bodies are identical apart from asOf")
    void adminAndModeratorSeeTheSameFigures() throws Exception {
        LocalDate monday = week(40);
        var k = notifications.customer(false).actor();
        reports.collectedP(k, dhaka(monday, 10, 0), dhaka(monday.plusDays(1), 13, 0), dhaka(monday.plusDays(1), 14, 0));
        var asModerator = json(reports.read(moderator, ReportTestApi.range(monday, monday.plusDays(6))));
        var asAdmin = json(reports.read(admin, ReportTestApi.range(monday, monday.plusDays(6))));
        assertThat(ReportTestApi.expectReport(asModerator).figures()).isEqualTo(Figures.of(1, P, P, "0.00"));
        asModerator.remove("asOf");
        asAdmin.remove("asOf");
        assertThat(asAdmin).isEqualTo(asModerator);
        assertThat(asAdmin.keySet()).doesNotContain("asOf");
    }

    // IT-50-01c: reads write nothing
    @Test
    @DisplayName("IT-50-01c twenty reads by both roles, accepted and refused, change no table")
    void readsAreReadOnly() throws Exception {
        LocalDate monday = week(40);
        var customer = api.actor("CUSTOMER");
        reports.report(moderator, period("TODAY"));
        var before = reports.tableHashes();
        assertThat(before).containsKeys("orders", "cod_collections", "refunds", "users");
        assertThat(before).doesNotContainKeys("user_sessions", "outbox_events");
        for (int i = 0; i < 5; i++) {
            reports.report(moderator, period("TODAY"));
            reports.report(admin, period("LAST_7_DAYS"));
            reports.report(moderator, period("LAST_30_DAYS"));
            reports.report(admin, monday, monday.plusDays(6));
        }
        assertError(reports.read(moderator, "?period=today"), 400, "INVALID_REQUEST");
        assertError(reports.read(null, period("TODAY")), 401, "AUTHENTICATION_REQUIRED");
        assertError(reports.read(customer, period("TODAY")), 403, "ACCESS_DENIED");
        assertThat(reports.tableHashes()).as("no table changed").isEqualTo(before);
    }

    // IT-50-01d: aggregates only
    @Test
    @DisplayName("IT-50-01d the body carries no identifier, name, contact, address or token of a guest or account Order")
    void theBodyHasNoIdentifiers() throws Exception {
        LocalDate monday = week(41);
        var customer = notifications.customer(true);
        var guest = reports.collectedP(null, dhaka(monday, 10, 0), dhaka(monday.plusDays(1), 13, 0),
                dhaka(monday.plusDays(1), 14, 0));
        var account = reports.collectedP(customer.actor(), dhaka(monday, 11, 0), dhaka(monday.plusDays(1), 13, 0),
                dhaka(monday.plusDays(1), 14, 0));
        var secrets = new ArrayList<String>(List.of(guest.id(), guest.tracking(), guest.guestPassword(), account.id(),
                account.tracking(), customer.actor().username(), customer.actor().userId().toString(),
                customer.actor().token(), customer.mobile(), customer.email(), moderator.token(), admin.token()));
        secrets.addAll(api.database().query("SELECT recipient_name || chr(10) || mobile || chr(10) || address_line "
                + "FROM orders WHERE id IN (?::uuid, ?::uuid)", row -> row.getString(1), guest.id(), account.id())
                .stream().flatMap(text -> java.util.Arrays.stream(text.split("\n"))).toList());
        var mapper = JsonMapper.builder().build();
        var forms = new ArrayList<String>();
        for (String secret : secrets) {
            if (secret == null || secret.length() < 8) continue;
            forms.add(secret);
            String escaped = mapper.writeValueAsString(secret);
            forms.add(escaped.substring(1, escaped.length() - 1));
            forms.add(URLEncoder.encode(secret, StandardCharsets.UTF_8));
        }
        assertThat(forms).as("the fixture has values worth scanning for").hasSizeGreaterThan(12);
        for (String query : List.of(ReportTestApi.range(monday, monday.plusDays(6)), period("TODAY"),
                period("LAST_30_DAYS"))) {
            var response = reports.read(moderator, query);
            assertThat(response.statusCode()).isEqualTo(200);
            assertOmits(response, forms);
            var body = json(response);
            assertThat(body.values()).as("only scalars: no array or nested object")
                    .noneMatch(value -> value instanceof Map || value instanceof List);
        }
        assertThat(reports.report(admin, monday, monday.plusDays(6)).figures())
                .isEqualTo(Figures.of(2, "2080.00", "2080.00", "0.00"));
    }

    // IT-50-01e: the presets are the explicit dates around the Dhaka today
    @Test
    @DisplayName("IT-50-01e Today, Last 7 and Last 30 days are the explicit Dhaka dates, edges included")
    void presetsMatchTheExplicitDates() throws Exception {
        LocalDate friday = week(46).plusDays(4);
        for (int back : new int[] {0, 6, 7, 29, 30}) {
            LocalDate day = friday.minusDays(back);
            reports.collectedP(null, dhaka(day, 9, 0), dhaka(day, 13, 0), dhaka(day, 14, 0));
        }
        reports.today(friday);
        try {
            var today = reports.report(moderator, period("TODAY"));
            var week = reports.report(admin, period("LAST_7_DAYS"));
            var month = reports.report(moderator, period("LAST_30_DAYS"));
            assertThat(today.period()).isEqualTo("TODAY");
            assertThat(week.period()).isEqualTo("LAST_7_DAYS");
            assertThat(month.period()).isEqualTo("LAST_30_DAYS");
            assertThat(List.of(today.from(), today.to())).containsExactly(friday, friday);
            assertThat(List.of(week.from(), week.to())).containsExactly(friday.minusDays(6), friday);
            assertThat(List.of(month.from(), month.to())).containsExactly(friday.minusDays(29), friday);
            assertThat(today.figures()).isEqualTo(Figures.of(1, P, P, "0.00"));
            assertThat(week.figures()).as("Friday and Friday minus 6; minus 7 is outside")
                    .isEqualTo(Figures.of(2, "2080.00", "2080.00", "0.00"));
            assertThat(month.figures()).as("down to Friday minus 29; minus 30 is outside")
                    .isEqualTo(Figures.of(4, "4160.00", "4160.00", "0.00"));
            for (var preset : List.of(today, week, month)) {
                var explicit = reports.report(admin, preset.from(), preset.to());
                assertThat(explicit.period()).isEqualTo("CUSTOM");
                assertThat(explicit.figures()).isEqualTo(preset.figures());
                assertThat(reports.figures(preset.from(), preset.to())).as("oracle").isEqualTo(preset.figures());
            }
        } finally {
            reports.today(ReportTestApi.FUTURE);
        }
    }

    // ---- IT-50-02: the I1 chain ----

    // IT-50-02a to f: one Order through its five days (account Order)
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02a-f P is counted Monday, collected Tuesday, refunded Friday and nowhere else")
    void oneAccountOrderMovesTheFiguresOnItsEventDays() throws Exception {
        cycle(notifications.customer(false).actor(), 0);
    }

    // IT-50-02l: the same chain on a guest Order
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02l a guest Order follows the same days through a to e")
    void aGuestOrderFollowsTheSameChain() throws Exception {
        cycle(null, 18);
    }

    /** Monday placement 10:00, Tuesday delivery 13:00 and collection 14:00, Wednesday processing, Friday Refund. */
    private void cycle(CatalogTestApi.Actor customer, int k) throws Exception {
        RefundTestApi.withinDhakaDay(runDay -> cycle(customer, k, runDay));
    }

    private void cycle(CatalogTestApi.Actor customer, int k, LocalDate runDay) throws Exception {
        LocalDate mon = week(k);
        LocalDate tue = mon.plusDays(1);
        LocalDate wed = mon.plusDays(2);
        LocalDate thu = mon.plusDays(3);
        LocalDate fri = mon.plusDays(4);
        LocalDate sun = mon.plusDays(6);
        var runDayBefore = reports.figures(runDay, runDay);

        var order = reports.collectedP(customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        reports.processedAt(order.id(), dhaka(wed, 11, 0), null);

        // a Monday: the placement day carries the Order and its original value, no money yet
        reports.expect(moderator, mon, mon, Figures.of(1, P, "0.00", "0.00"));
        // b Tuesday: the collection day carries the money, not the Order
        reports.expect(admin, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        // c Wednesday (the day it was processed), Thursday and the run day carry nothing of P
        reports.expect(moderator, wed, wed, Figures.none());
        reports.expect(moderator, thu, thu, Figures.none());
        reports.expect(moderator, fri, fri, Figures.none());
        // f Tuesday to Thursday: collected once
        reports.expect(admin, tue, thu, Figures.of(0, "0.00", P, "0.00"));

        reports.refund(order, P, fri);
        reports.processedAt(order.id(), null, dhaka(fri.plusDays(1), 11, 0));

        // d Friday: the Refund day, and a negative net that is not clamped
        var friday = reports.expect(moderator, fri, fri, Figures.of(0, "0.00", "0.00", P));
        assertThat(friday.netCollections()).isEqualByComparingTo("-1040.00");
        var raw = json(reports.read(admin, ReportTestApi.range(fri, fri)));
        assertThat(raw).containsEntry("netCollections", "-1040.00").containsEntry("refunded", P)
                .containsEntry("collected", "0.00");
        reports.expect(moderator, mon.plusDays(5), sun, Figures.none());
        // e the whole week: placed, collected and refunded once each, net zero
        var weekly = reports.expect(admin, mon, sun, Figures.of(1, P, P, P));
        assertThat(weekly.netCollections()).isEqualByComparingTo("0.00");
        reports.expect(moderator, tue, thu, Figures.of(0, "0.00", P, "0.00"));
        reports.expect(moderator, mon, mon, Figures.of(1, P, "0.00", "0.00"));
        // the run day gained nothing from the whole fixture (a delta, other tests run on the same day)
        assertThat(reports.figures(runDay, runDay)).as("the run day").isEqualTo(runDayBefore);
        assertThat(reports.report(moderator, runDay, runDay).figures()).isEqualTo(runDayBefore);
    }

    // IT-50-02g: a revision keeps the placement value
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02g a revision before dispatch keeps the placement value; the lower total is what is collected")
    void aRevisionKeepsTheOriginalValueOnTheFirstDay() throws Exception {
        LocalDate mon = week(3);
        LocalDate tue = mon.plusDays(1);
        var k = notifications.customer(false).actor();
        var order = reports.revisedCollected(k, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        BigDecimal original = reports.originalTotal(order.id());
        BigDecimal revised = collections.payable(order.id());
        assertThat(revised).isLessThan(original);
        reports.expect(moderator, mon, mon, new Figures(1, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(admin, tue, tue, new Figures(0, BigDecimal.ZERO, revised, BigDecimal.ZERO));
        reports.expect(moderator, mon, mon.plusDays(6), new Figures(1, original, revised, BigDecimal.ZERO));
    }

    // IT-50-02h: cancelled Orders keep their placement day
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02h an Order cancelled before dispatch and one cancelled after dispatch and returned are "
            + "still placed on Monday")
    void cancelledOrdersStayOnTheirPlacementDay() throws Exception {
        LocalDate mon = week(6);
        var k = notifications.customer(false).actor();
        var early = reports.cancelledBeforeDispatch(k, dhaka(mon, 10, 0));
        var late = reports.cancelledAfterDispatchAndReturned(k, dhaka(mon, 11, 0));
        BigDecimal original = reports.originalTotal(early.id()).add(reports.originalTotal(late.id()));
        reports.expect(moderator, mon, mon, new Figures(2, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(admin, mon, mon.plusDays(6), new Figures(2, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(moderator, mon.plusDays(1), mon.plusDays(6), Figures.none());
    }

    // IT-50-02i: an approval is not money; the record day is
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02i approved on Friday and recorded the next Monday: the Refund is Monday's")
    void aRefundIsCountedOnItsRecordedDateNotItsApproval() throws Exception {
        LocalDate mon = week(9);
        LocalDate fri = mon.plusDays(4);
        LocalDate nextMonday = mon.plusDays(7);
        var k = notifications.customer(false).actor();
        var order = reports.collectedP(k, dhaka(mon, 10, 0), dhaka(mon.plusDays(1), 13, 0), dhaka(mon.plusDays(1), 14, 0));
        var pending = refunds.pending(order, moderator);
        refunds.approve(pending, moderator, P);
        reports.expect(moderator, fri, fri, Figures.none());
        reports.expect(admin, mon, nextMonday.plusDays(6), Figures.of(1, P, P, "0.00"));
        refunds.recordedRefund(moderator, order.id(), P, nextMonday, RefundTestApi.syntheticRefundReference(), null);
        reports.expect(moderator, fri, fri, Figures.none());
        reports.expect(moderator, nextMonday, nextMonday, Figures.of(0, "0.00", "0.00", P));
        reports.expect(admin, mon, nextMonday.plusDays(6), Figures.of(1, P, P, P));
    }

    // IT-50-02j: a corrected collection moves the money to its corrected day at once (no cache)
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02j a wrong collection voided and re-recorded on its right day is counted there at once")
    void aCorrectedCollectionIsCountedOnTheCorrectedDay() throws Exception {
        LocalDate mon = week(12);
        LocalDate tue = mon.plusDays(1);
        LocalDate thu = mon.plusDays(3);
        var k = notifications.customer(false).actor();
        var order = reports.delivered(P, k, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        BigDecimal wrong = TOTAL.multiply(BigDecimal.TEN);
        reports.collect(order, CodCollectionTestApi.text(wrong), dhaka(thu, 14, 0));
        reports.expect(moderator, thu, thu, new Figures(0, BigDecimal.ZERO, wrong, BigDecimal.ZERO));
        reports.expect(admin, tue, tue, Figures.none());

        long version = refunds.version(order.id());
        assertThat(collections.voidCollection(moderator, order.id(), version, CodCollectionTestApi.REASON).statusCode())
                .isEqualTo(200);
        reports.expect(moderator, thu, thu, Figures.none());
        reports.expect(admin, tue, tue, Figures.none());

        reports.collect(order, null, dhaka(tue, 14, 0));
        reports.expect(moderator, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        reports.expect(admin, thu, thu, Figures.none());
        reports.expect(moderator, mon, mon.plusDays(6), Figures.of(1, P, P, "0.00"));
        assertThat(collections.collectionRows(order.id())).as("the voided row stays as history").hasSize(2);
    }

    // IT-50-02k: a short and an over payment
    @Test
    @Tag("regression")
    @DisplayName("IT-50-02k a short collection counts what was collected; an excess is money until it is refunded")
    void shortAndOverCollectionsCountTheAmountsActuallyCollected() throws Exception {
        LocalDate mon = week(15);
        LocalDate tue = mon.plusDays(1);
        LocalDate fri = mon.plusDays(4);
        var k = notifications.customer(false).actor();
        var shortOrder = reports.delivered(P, k, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        reports.collect(shortOrder, "1024.00", dhaka(tue, 14, 0));
        var overOrder = reports.delivered(P, k, dhaka(mon, 11, 0), dhaka(tue, 13, 0));
        reports.collectOverAndRefundExcess(overOrder, "4.00", dhaka(tue, 14, 0), fri);

        reports.expect(moderator, mon, mon, Figures.of(2, "2080.00", "0.00", "0.00"));
        reports.expect(admin, tue, tue, Figures.of(0, "0.00", "2068.00", "0.00"));
        var friday = reports.expect(moderator, fri, fri, Figures.of(0, "0.00", "0.00", "4.00"));
        assertThat(friday.netCollections()).isEqualByComparingTo("-4.00");
        var weekly = reports.expect(admin, mon, mon.plusDays(6), Figures.of(2, "2080.00", "2068.00", "4.00"));
        assertThat(weekly.netCollections()).isEqualByComparingTo("2064.00");
        assertThat(api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid "
                + "AND source = 'COLLECTION_EXCESS' AND state = 'COMPLETED'", Long.class, overOrder.id())).isOne();
    }
}
