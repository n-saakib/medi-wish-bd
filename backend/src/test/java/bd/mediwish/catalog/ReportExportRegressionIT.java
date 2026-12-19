package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.ReportTestApi.EXPORT_ROUTE;
import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 51 IT-51-04 and IT-51-05 (story R1; implementation plan D12, K9, K10; @cross-22-51, @cross-44-51) on real
 * PostgreSQL 18. R1: a Moderator who may search guest Orders (Ticket 44) and export the catalog (Ticket 22) still gets a
 * report file of one header and one data row of 11 columns holding no identifier; the catalog export and the guest search
 * answer as before, Customers and DeliveryPeople are {@code 403} on both exports, and the catalog route does not turn
 * report parameters into a report. Recovery: a database connection lost while the one aggregate statement waits answers
 * the bounded JSON {@code 500} (also for a caller asking for {@code text/csv}, which is the handled
 * {@code persistenceFailure} path), never a partial file, and the retry after the connection returns is the file;
 * a small concurrent case (three or four exports and one summary read beside one held collection write) gives
 * self-consistent files and a pool that still serves. Barriers, never sleeps. Written against the finished route.
 */
@Tag("integration")
@DisplayName("IT-51-04 and IT-51-05 nothing expands the export, and it recovers (@cross-22-51, @cross-44-51)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportExportRegressionIT {
    private static final String CATALOG_EXPORT = "/api/staff/products/export";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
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
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class, MovableReportCalendar.class);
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

    // IT-51-04: R1
    @Test
    @Tag("regression")
    @DisplayName("IT-51-04 other staff exports and the guest search are unchanged, and the report file stays one header and one row")
    void nothingExpandsTheReportExport() throws Exception {
        LocalDate monday = week(0);
        var guest = reports.collectedP(null, dhaka(monday, 9, 0), dhaka(monday, 12, 0), dhaka(monday, 13, 0));
        var account = stack.notifications().customer(true);
        var own = reports.collectedP(account.actor(), dhaka(monday, 10, 0), dhaka(monday, 12, 0), dhaka(monday, 13, 0));
        String guestMobile = api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class, guest.id());
        var deliveryPerson = stack.dispatch().deliveryPerson().session();

        // the other staff routes still work for the Moderator
        var search = stack.checkout().staffGuestSearch(moderator, Map.of("mobile", guestMobile));
        assertThat(search.statusCode()).as("guest search (Ticket 44)").isEqualTo(200);
        assertThat(search.body()).contains(guest.id());
        var searchBefore = search.body();
        var catalog = api.catalog().download(moderator, CATALOG_EXPORT + "?format=xlsx");
        assertThat(catalog.statusCode()).as("catalog export (Ticket 22)").isEqualTo(200);
        assertThat(catalog.body()).as("an XLSX file").startsWith((byte) 'P', (byte) 'K');
        var catalogType = catalog.headers().allValues("Content-Type");

        // the report file is one header and one data row of 11 columns, and nothing of the Orders is in it
        var response = reports.export(moderator, range(monday, monday.plusDays(6)));
        var file = ReportTestApi.expectCsv(response);
        assertThat(file.row()).hasSize(11).containsKeys(ReportTestApi.CSV_KEYS.toArray(String[]::new));
        assertThat(file.report().figures()).isEqualTo(Figures.of(2, "2080.00", "2080.00", "0.00"));
        var secrets = new ArrayList<>(List.of(guest.id(), guest.tracking(), guestMobile, own.id(), own.tracking(),
                account.actor().username(), account.mobile(), account.email(), moderator.token(), admin.token()));
        secrets.add(guest.guestPassword());
        var forms = new ArrayList<String>();
        for (String secret : secrets) {
            if (secret == null || secret.length() < 8) continue;
            forms.add(secret);
            forms.add(URLEncoder.encode(secret, StandardCharsets.UTF_8));
        }
        ApiAssertions.assertOmits("report file", new String(response.body(), StandardCharsets.UTF_8), forms);
        assertThat(reports.expectExport(admin, monday, monday.plusDays(6)).figuresRow()).isEqualTo(file.figuresRow());

        // the catalog route does not turn report parameters into a report, and the report route takes no catalog format
        var mixed = api.catalog().download(moderator, CATALOG_EXPORT + "?format=csv&period=TODAY&from=" + monday);
        assertThat(mixed.headers().allValues("Content-Disposition")).noneMatch(value -> value.contains("medi-wish-report"));
        assertThat(new String(mixed.body(), StandardCharsets.UTF_8)).doesNotContain("netCollections")
                .doesNotContain("generatedAt");
        assertError(reports.exportText(moderator, "?period=TODAY&format=csv", null), 400, "INVALID_REQUEST");

        // the other routes answer as they did before the report exports ran
        // (the XLSX is compared by status, type and magic, not byte for byte: a workbook may carry a creation time)
        assertThat(stack.checkout().staffGuestSearch(moderator, Map.of("mobile", guestMobile)).body())
                .as("the guest search body is unchanged").isEqualTo(searchBefore);
        var catalogAfter = api.catalog().download(moderator, CATALOG_EXPORT + "?format=xlsx");
        assertThat(catalogAfter.statusCode()).isEqualTo(200);
        assertThat(catalogAfter.headers().allValues("Content-Type")).as("the catalog export type is unchanged")
                .isEqualTo(catalogType);
        assertThat(catalogAfter.body()).startsWith((byte) 'P', (byte) 'K');

        // Customers and DeliveryPeople are refused on both exports; each refusal is paired with the accepted ones above
        for (var refused : List.of(customer, deliveryPerson)) {
            assertThat(api.catalog().download(refused, CATALOG_EXPORT + "?format=xlsx").statusCode()).isEqualTo(403);
            assertThat(reports.export(refused, range(monday, monday.plusDays(6))).statusCode()).isEqualTo(403);
            assertThat(stack.checkout().staffGuestSearch(refused, Map.of("mobile", guestMobile)).statusCode())
                    .isEqualTo(403);
        }
    }

    // IT-51-05a: a connection lost while the aggregate waits
    @Test
    @Tag("recovery")
    @DisplayName("IT-51-05a a connection lost during the aggregate is the bounded JSON 500 with no file, and the retry is the file")
    void aConnectionLostDuringTheExportIsBoundedAndTheRetrySucceeds() throws Exception {
        LocalDate monday = week(3);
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
            ApiAssertions.assertOmits(lost, List.of("ordersPlaced", "netCollections", "collected", "refunded", "dataAsOf", P,
                    "200.00", "\uFEFF"));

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

    // IT-51-05b: exports and a summary read beside one held collection write
    @Test
    @Tag("concurrency")
    @DisplayName("IT-51-05b four exports and a summary read beside a held collection are each before or after, then equal after")
    void exportsBesideAHeldWriteAreSelfConsistent() throws Exception {
        LocalDate mon = week(6);
        var order = reports.delivered(P, customer, dhaka(mon, 9, 0), dhaka(mon, 12, 0));
        BigDecimal original = reports.originalTotal(order.id());
        var before = new Figures(1, original, BigDecimal.ZERO, BigDecimal.ZERO);
        var after = new Figures(1, original, new BigDecimal("1044.00"), BigDecimal.ZERO);
        long version = stack.review().version(order.id());

        try (var blocker = tableLock("LOCK TABLE refund_requests IN SHARE MODE");
             var executor = Executors.newFixedThreadPool(6)) {
            // 4.00 over payable: the excess request insert waits for the table lock inside the collection's transaction
            var record = executor.submit(() -> stack.collections().recordCollection(moderator, order.id(), version, "1044.00",
                    dhaka(mon, 13, 0), CodCollectionTestApi.NOTE));
            ConcurrentDiscountIT.awaitBlocked(api.database(), blocker.pid(), 1);
            var files = new ArrayList<Future<ReportTestApi.Exported>>();
            for (var actor : List.of(admin, moderator, admin, moderator)) {
                Callable<ReportTestApi.Exported> export = () -> ReportTestApi.expectCsv(reports.export(actor, range(mon, mon)));
                files.add(executor.submit(export));
            }
            var summary = executor.submit(() -> reports.report(moderator, mon, mon));
            for (var file : files) {
                assertThat(file.get(30, TimeUnit.SECONDS).report().figures()).as("a file is before or after")
                        .isIn(before, after);
            }
            assertThat(summary.get(30, TimeUnit.SECONDS).figures()).as("the summary read is before or after")
                    .isIn(before, after);
            assertThat(stack.checkout().staffDetail(moderator, order.id()).statusCode()).as("the pool still serves")
                    .isEqualTo(200);
            blocker.release();
            assertThat(record.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
        }
        assertThat(reports.expectExport(moderator, mon, mon).report().figures()).isEqualTo(after);
        assertThat(reports.expectExport(admin, mon, mon.plusDays(6)).report().figures()).isEqualTo(after);
    }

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
}
