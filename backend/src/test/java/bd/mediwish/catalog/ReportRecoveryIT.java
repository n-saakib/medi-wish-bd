package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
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
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.ROUTE;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-07 (AC1, AC5; implementation plan D4, K8, K9) on real PostgreSQL 18: the report holds no state of its
 * own, so recovery is a re-read. A database connection lost while the one report statement waits for a lock (an
 * {@code ACCESS EXCLUSIVE} table lock on {@code refunds}) answers a bounded {@code 500 INTERNAL_ERROR} without a figure
 * or {@code asOf}, and the retry after the connection returns is {@code 200} with the committed figures; a restart gives
 * the identical figures (the totals come from stored rows, not from process memory). The third case of the plan, a
 * stale cache, does not exist: there is no server cache (K9). Written test-first.
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-50-07 the report recovers by reading again (@cross-35-50, @cross-36-50)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportRecoveryIT {
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private Figures expected;
    private LocalDate monday;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(15, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
        moderator = stack.moderator();
        admin = stack.admin();
        var customer = stack.notifications().customer(false).actor();
        monday = week(0);
        var order = reports.collectedP(customer, dhaka(monday, 9, 0), dhaka(monday, 12, 0), dhaka(monday, 14, 0));
        reports.refund(order, "200.00", monday.plusDays(2));
        expected = new Figures(1, reports.originalTotal(order.id()), new BigDecimal(P), new BigDecimal("200.00"));
        reports.expect(moderator, monday, monday.plusDays(6), expected);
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

    // IT-50-07a: a connection lost while the report statement waits
    @Test
    @DisplayName("IT-50-07a a connection lost during the report's lock wait is a bounded 500 and the retry is 200")
    void aConnectionLostDuringTheReadIsBoundedAndTheRetrySucceeds() throws Exception {
        String path = ROUTE + range(monday, monday.plusDays(6));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     MovableReportCalendar.class, ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            proxied.bean(MovableReportCalendar.Calendar.class).set(FUTURE);
            var headers = Map.of("Authorization", "Bearer " + moderator.token());
            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                try (var statement = blocker.createStatement()) {
                    statement.execute("LOCK TABLE refunds IN ACCESS EXCLUSIVE MODE");
                }
                int blockerPid = CodCollectionTestApi.pid(blocker);
                var pending = executor.submit(() -> proxied.send("GET", path, headers, null));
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
            assertError(lost, 500, "INTERNAL_ERROR");
            assertOmits(lost, List.of("asOf", "ordersPlaced", "netCollections", "collected", "refunded", P, "200.00"));

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("GET", path, headers, null);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(recovered.statusCode()).as("the retry after the connection returned").isEqualTo(200);
            assertThat(ReportTestApi.expectReport(recovered).figures()).isEqualTo(expected);
        }
        reports.expect(admin, monday, monday.plusDays(6), expected);
    }

    // IT-50-07b: a restart changes nothing
    @Test
    @DisplayName("IT-50-07b a restart gives the identical figures for the same dates")
    void aRestartGivesTheSameFigures() throws Exception {
        var before = reports.report(moderator, monday, monday.plusDays(6));
        var beforeWide = reports.report(admin, monday.minusDays(7), monday.plusDays(13));
        reports.restart();
        var staff = api.actor("MODERATOR");     // the restart may end earlier sessions: sign in again
        var owner = api.actor("ADMIN");
        var after = reports.report(staff, monday, monday.plusDays(6));
        var afterWide = reports.report(owner, monday.minusDays(7), monday.plusDays(13));
        assertThat(after.sameAs(before)).as("the same body apart from asOf").isTrue();
        assertThat(afterWide.sameAs(beforeWide)).isTrue();
        assertThat(after.figures()).isEqualTo(expected);
    }
}
