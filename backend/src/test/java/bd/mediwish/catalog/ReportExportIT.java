package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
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
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.Duration;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.ReportTestApi.EXPORT_ROUTE;
import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.ROUTE;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.period;
import static bd.mediwish.catalog.ReportTestApi.query;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Tickets 50 and 51, IT-50-05, IT-50-07, IT-50-09, IT-51-02, IT-51-03 and IT-51-05 (implementation plans C3, D6, D12,
 * K8 to K10, K14; @cross-22-51, @cross-44-51) on real PostgreSQL 18: what the report costs, which queries it accepts,
 * what its bodies, files and logs hold, and how it recovers from a lost connection. The figures themselves are
 * {@link ReportIT}. No free text reaches a cell of the file: each cell matches a fixed pattern or the file fails, and
 * hostile cells are {@code report/ReportCsvTest}. The other parameter shapes are {@code report/ReportPeriodTest} and
 * {@code report/ReportControllerTest}; who may call the two routes is {@link RouteAccessIT}. The report calendar is pinned
 * to {@link ReportTestApi#FUTURE} unless a case sets another day, and the JVM zone is pinned to UTC.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-50-05, IT-50-09, IT-51-02, IT-51-03 and IT-51-05 report cost, parameters, privacy and recovery "
        + "(@cross-22-51, @cross-44-51)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ReportExportIT {
    private static final String VALID = period("TODAY");

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private CatalogTestApi.Actor customer;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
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

    // IT-50-01c, IT-50-09, IT-51-01g: read-only, and one statement whatever the size. First: its bulk Orders are clones of
    // the oldest Order of the schema.
    @Test
    @Order(1)
    @Tag("performance")
    @DisplayName("IT-50-09 the report and the file cost authentication plus one statement for any Order count and range, "
            + "write nothing and stay under 1 KB")
    void theCostDoesNotGrowWithOrdersOrDays() throws Exception {
        // This is the only guard that the summary is one statement, so that one read sees one committed state: a
        // collection, a void or a Refund in flight is then in no figure or in all of them.
        LocalDate day = week(30);
        LocalDate empty = day.plusDays(3);
        // an unmeasured warm-up: first-use costs are not counted
        for (var actor : List.of(moderator, admin)) reports.expectExport(actor, empty, empty);
        var refused = reports.statements(() -> reports.read(moderator, query("period", "nonsense")));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        long authentication = refused.statements();
        var refusedFile = reports.statements(() -> reports.exportText(moderator, query("period", "nonsense"), null));
        assertError(refusedFile.response(), 400, "INVALID_REQUEST");
        assertThat(refusedFile.statements()).isEqualTo(authentication);

        var tables = reports.tableHashes();
        assertThat(tables).containsKeys("orders", "cod_collections", "refunds", "users")
                .doesNotContainKeys("user_sessions", "outbox_events");
        for (var actor : List.of(moderator, admin)) costsOne(actor, range(empty, empty), authentication);
        assertThat(reports.tableHashes()).as("empty day: no table changed").isEqualTo(tables);
        reports.expect(moderator, empty, empty, Figures.none());

        var order = reports.collectedP(customer, dhaka(day, 9, 0), dhaka(day, 12, 0), dhaka(day, 14, 0));
        reports.refund(order, "100.00", day);
        tables = reports.tableHashes();
        costsOne(moderator, range(day, day), authentication);
        assertThat(reports.tableHashes()).as("one Order: no table changed").isEqualTo(tables);
        reports.assertMatchesOracle(moderator, day, day);
        assertThat(reports.report(moderator, day, day).ordersPlaced()).isOne();

        reports.bulkOrders(49, day);
        api.database().update("ANALYZE orders");
        assertThat(reports.report(moderator, day, day).ordersPlaced()).isEqualTo(50);
        reports.assertMatchesOracle(moderator, day, day);
        tables = reports.tableHashes();
        costsOne(moderator, range(day, day), authentication);
        reports.today(day.plusDays(1));
        try {
            for (var actor : List.of(moderator, admin)) costsOne(actor, period("LAST_30_DAYS"), authentication);
            assertThat(reports.report(moderator, period("LAST_30_DAYS")).ordersPlaced()).isEqualTo(50);
        } finally {
            reports.today(FUTURE);
        }
        LocalDate first = day.minusDays(100);
        LocalDate last = day.plusDays(265);
        assertThat(ChronoUnit.DAYS.between(first, last) + 1).isEqualTo(366);
        for (var actor : List.of(moderator, admin)) costsOne(actor, range(first, last), authentication);
        assertError(reports.read(moderator, query("period", "today")), 400, "INVALID_REQUEST");
        assertThat(reports.tableHashes()).as("fifty Orders: no table changed").isEqualTo(tables);
        reports.assertMatchesOracle(admin, first, last);
        assertThat(reports.read(admin, range(first, last)).body().getBytes(StandardCharsets.UTF_8).length)
                .as("the body does not grow with the Orders").isLessThan(1024);
        assertThat(reports.export(admin, range(first, last)).body().length).isLessThan(1024);
    }

    // IT-50-05c and IT-50-03f, IT-51-02d and f: the accepted bounds, and every other query refused on both routes
    @Test
    @Tag("security")
    @DisplayName("IT-50-05c and IT-51-02d only one preset or one pair of real dates up to today and 366 days is "
            + "accepted; anything else is 400 as JSON on both routes")
    void theParameterShapeIsClosed() throws Exception {
        reports.today(FUTURE);
        LocalDate from = LocalDate.of(2024, 3, 1);
        LocalDate to = LocalDate.of(2025, 3, 1);
        assertThat(ChronoUnit.DAYS.between(from, to) + 1).isEqualTo(366);
        for (LocalDate day : List.of(from.minusDays(1), from, to, to.plusDays(1))) {
            reports.collectedP(null, dhaka(day, 9, 0), dhaka(day, 13, 0), dhaka(day, 14, 0));
        }
        var inside = Figures.of(2, "2080.00", "2080.00", "0.00");
        for (var actor : List.of(moderator, admin)) {
            reports.expect(actor, from, to, inside);
            assertThat(reports.expectExport(actor, from, to).report().figures()).isEqualTo(inside);
        }
        // the leap day alone: the Order just before the 366 days
        reports.expect(moderator, from.minusDays(1), from.minusDays(1), Figures.of(1, P, P, "0.00"));
        reports.expectExport(admin, FUTURE, FUTURE);

        var bad = new LinkedHashMap<String, String>();
        bad.put("neither", "");
        bad.put("customerId", query("period", "TODAY", "customerId", "1"));
        bad.put("columns", query("period", "TODAY", "columns", "customerName"));
        bad.put("format xlsx", query("period", "TODAY", "format", "xlsx"));
        bad.put("format csv", query("period", "TODAY", "format", "csv"));
        bad.put("period twice", "?period=TODAY&period=TODAY");
        bad.put("tomorrow", range(FUTURE, FUTURE.plusDays(1)));
        bad.put("367 days", range(from.minusDays(1), to));
        bad.put("formula as from", query("from", "=1+1", "to", FUTURE.toString()));
        for (var actor : List.of(moderator, admin)) {
            var headers = Map.of("Authorization", "Bearer " + actor.token(), "Accept", "text/csv");
            for (var entry : bad.entrySet()) {
                for (String route : List.of(ROUTE, EXPORT_ROUTE)) {
                    var response = api.application().send("GET", route + entry.getValue(), headers, null);
                    assertThat(response.statusCode()).as("%s on %s", entry.getKey(), route).isEqualTo(400);
                    assertError(response, 400, "INVALID_REQUEST");
                    assertThat(response.headers().allValues("Content-Disposition")).as(entry.getKey()).isEmpty();
                    ApiAssertions.assertOmits(response, List.of("ordersPlaced", "originalOrderValue", "netCollections",
                            "2080.00", "customerName", "xlsx", "1+1"));
                }
            }
            reports.expectExport(actor, VALID);
        }
        // every error is JSON with the envelope, also for a caller that asks for a file; the file still comes to that caller
        assertError(reports.exportText(null, VALID, "text/csv"), 401, "AUTHENTICATION_REQUIRED");
        assertError(reports.exportText(customer, VALID, "text/csv"), 403, "ACCESS_DENIED");
        var file = reports.exportText(moderator, VALID, "text/csv");
        assertThat(ReportTestApi.expectCsvText(file).report().period()).isEqualTo("TODAY");
    }

    // IT-50-01d, IT-50-05e, IT-51-03: no identifier in the body or the file, none of it in the logs
    @Test
    @Tag("security")
    @DisplayName("IT-51-03 the body and the file hold no name, contact, identifier or product of guest, account or "
            + "closed-account Orders, and the logs hold no figure, token or CSV text")
    void theFileAndTheLogsHoldNoIdentifiers(CapturedOutput output) throws Exception {
        LocalDate monday = week(35);
        LocalDate figureDay = week(36);
        var guest1 = reports.collectedP(null, dhaka(monday, 9, 0), dhaka(monday, 12, 0), dhaka(monday, 13, 0));
        var guest2 = reports.collectedP(null, dhaka(monday, 10, 0), dhaka(monday, 12, 0), dhaka(monday, 13, 0));
        var account = stack.notifications().customer(true);
        var accountOrder = reports.collectedP(account.actor(), dhaka(monday, 11, 0), dhaka(monday, 12, 0),
                dhaka(monday, 13, 0));
        // an account whose closure Ticket 47 completed: its Order is still counted, nothing identifies it in the file
        var closed = stack.notifications().customer(true);
        var closedOrder = reports.collectedP(closed.actor(), dhaka(monday, 11, 30), dhaka(monday, 12, 0),
                dhaka(monday, 13, 0));
        var closure = new AccountClosureTestApi(stack.checkout());
        closure.closedView(closure.request(closed.actor(), closed.password()), closed.actor().userId());   // 200 and CLOSED in SQL
        // a distinctive collection on an otherwise empty day: the positive control for the log scan
        var big = reports.delivered(RefundTestApi.LOG_TOTAL, null, dhaka(figureDay, 9, 0), dhaka(figureDay, 12, 0));
        reports.collect(big, RefundTestApi.LOG_EXCESS, dhaka(figureDay, 13, 0));

        var secrets = new ArrayList<String>();
        for (var order : List.of(guest1, guest2, accountOrder, closedOrder, big)) {
            secrets.addAll(List.of(order.id(), order.tracking()));
            if (order.guestPassword() != null) secrets.add(order.guestPassword());
            api.database().query("SELECT recipient_name || chr(10) || mobile || chr(10) || address_line FROM orders "
                    + "WHERE id = ?::uuid", row -> row.getString(1), order.id()).stream()
                    .flatMap(text -> java.util.Arrays.stream(text.split("\n"))).forEach(secrets::add);
            for (var line : DiscountTestApi.items(json(stack.checkout().staffDetail(moderator, order.id())), "lines")) {
                secrets.add((String) line.get("name"));
            }
        }
        for (var person : List.of(account, closed)) {
            secrets.addAll(List.of(person.actor().username(), person.actor().userId().toString(), person.actor().token(),
                    person.mobile(), person.email()));
        }
        secrets.addAll(List.of(moderator.token(), admin.token(), moderator.userId().toString(), admin.userId().toString()));
        secrets.removeIf(secret -> secret == null || secret.length() < 8);
        var mapper = JsonMapper.builder().build();
        var forms = new ArrayList<String>();
        for (String secret : secrets) {
            forms.add(secret);
            String escaped = mapper.writeValueAsString(secret);
            forms.add(escaped.substring(1, escaped.length() - 1));
            forms.add(URLEncoder.encode(secret, StandardCharsets.UTF_8));
        }
        assertThat(forms).as("the fixture has values worth scanning for").hasSizeGreaterThan(30);
        // the account Order's contacts, delivery block and Products (short values too), the tokens and the distinctive
        // figure: never in any captured line, the fixture's writes included
        var everywhere = new ArrayList<String>(List.of(accountOrder.tracking(), account.mobile(), account.email(),
                account.actor().token(), moderator.token(), admin.token(), admin.userId().toString(),
                RefundTestApi.LOG_EXCESS));
        var detail = json(stack.checkout().staffDetail(moderator, accountOrder.id()));
        DiscountTestApi.object(detail.get("delivery")).values().forEach(value -> everywhere.add(String.valueOf(value)));
        DiscountTestApi.items(detail, "lines").forEach(line -> everywhere.add((String) line.get("name")));
        everywhere.removeIf(value -> value == null || value.isBlank() || "null".equals(value));

        int mark = output.getAll().length();
        var files = new ArrayList<String>();
        for (String days : List.of(range(monday, monday.plusDays(6)), range(figureDay, figureDay), VALID,
                period("LAST_30_DAYS"))) {
            for (var actor : List.of(moderator, admin)) {
                var body = reports.read(actor, days);
                assertThat(body.statusCode()).isEqualTo(200);
                ApiAssertions.assertOmits(body, forms);
                assertThat(json(body).values()).as("only scalars: no array or nested object")
                        .noneMatch(value -> value instanceof Map || value instanceof List);
                var response = reports.export(actor, days);
                files.add(new String(response.body(), StandardCharsets.UTF_8));
                ReportTestApi.expectCsv(response);      // one header and one data row of eleven columns
            }
        }
        var outsider = api.actor("CUSTOMER");
        for (var refused : List.of(reports.exportText(null, VALID, null), reports.exportText(outsider, VALID, null),
                reports.exportText(moderator, query("period", "TODAY", "columns", "customerName"), null),
                reports.read(null, range(monday, monday)), reports.read(account.actor(), range(monday, monday)),
                reports.read(moderator, query("from", monday.toString(), "to", monday.minusDays(1).toString())))) {
            assertThat(refused.statusCode()).isBetween(400, 403);
        }
        // positive controls: the closed account's Order is counted, and the distinctive figure is in the file
        var week = reports.expectExport(moderator, monday, monday.plusDays(6));
        assertThat(week.report().ordersPlaced()).as("two guests, one account and one closed account").isEqualTo(4);
        assertThat(week.report().collected()).isEqualByComparingTo(new BigDecimal(P).multiply(BigDecimal.valueOf(4)));
        assertThat(reports.expectExport(admin, figureDay, figureDay).report().collected())
                .isEqualByComparingTo(RefundTestApi.LOG_EXCESS);
        String logged = output.getAll().substring(mark);

        for (String file : files) ApiAssertions.assertOmits("export file", file, forms);
        assertThat(logged).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", logged, forms);
        ApiAssertions.assertOmits("captured output", logged,
                List.of(RefundTestApi.LOG_EXCESS, String.join(",", ReportTestApi.CSV_KEYS), "netCollections",
                        "medi-wish-report-", "\uFEFF"));
        ApiAssertions.assertOmits("captured output", output.getAll(), everywhere);
    }

    // IT-50-07a, IT-51-05a: a connection lost while the aggregate waits
    @Test
    @Tag("recovery")
    @DisplayName("IT-51-05a a connection lost during the aggregate is the bounded JSON 500 with no file, and the retry "
            + "is the file")
    void aConnectionLostDuringTheExportIsBoundedAndTheRetrySucceeds() throws Exception {
        LocalDate monday = week(27);
        var order = reports.collectedP(customer, dhaka(monday, 9, 0), dhaka(monday, 12, 0), dhaka(monday, 14, 0));
        reports.refund(order, "200.00", monday.plusDays(2));
        var expected = new Figures(1, reports.originalTotal(order.id()), new BigDecimal(P), new BigDecimal("200.00"));
        reports.expect(moderator, monday, monday.plusDays(6), expected);
        String path = EXPORT_ROUTE + range(monday, monday.plusDays(6));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     MovableReportCalendar.class, ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            proxied.bean(MovableReportCalendar.Calendar.class).set(FUTURE);
            var asked = Map.of("Authorization", "Bearer " + moderator.token(), "Accept", "text/csv");
            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                try (var statement = blocker.createStatement()) {
                    statement.execute("LOCK TABLE refunds IN ACCESS EXCLUSIVE MODE");
                }
                int blockerPid = CodCollectionTestApi.pid(blocker);
                var pending = executor.submit(() -> proxied.send("GET", path, asked, null));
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
            // the handled persistence failure (D12), JSON although a file was asked for, no partial CSV
            assertError(lost, 500, "INTERNAL_ERROR");
            assertThat(lost.headers().allValues("Content-Disposition")).as("no attachment").isEmpty();
            ApiAssertions.assertOmits(lost, List.of("asOf", "ordersPlaced", "netCollections", "collected", "refunded",
                    "dataAsOf", P, "200.00", "\uFEFF"));

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("GET", path, Map.of("Authorization", "Bearer " + moderator.token()), null);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(recovered.statusCode()).as("the retry after the connection returned").isEqualTo(200);
            assertThat(ReportTestApi.expectCsvText(recovered).report().figures()).isEqualTo(expected);
        }
        assertThat(reports.expectExport(admin, monday, monday.plusDays(6)).report().figures()).isEqualTo(expected);
    }

    // ---- Helpers ----

    /** The summary and the file of {@code query} each cost the authentication statements plus the one aggregate. */
    private void costsOne(CatalogTestApi.Actor actor, String query, long authentication) throws Exception {
        assertThat(reports.statementCount(() -> reports.read(actor, query))).as("summary %s", query)
                .isEqualTo(authentication + 1);
        assertThat(reports.statementCount(() -> reports.export(actor, query))).as("file %s", query)
                .isEqualTo(authentication + 1);
    }
}
