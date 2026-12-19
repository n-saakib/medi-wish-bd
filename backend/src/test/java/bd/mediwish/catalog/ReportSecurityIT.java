package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import bd.mediwish.testsupport.ApiAssertions;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.ROUTE;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.query;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-05 (AC5, AC6; implementation plan D5, D8, C4, C5, K2, K4, K5, K12; @cross-03-50, @cross-08-50) on real
 * PostgreSQL 18: the report is for the Admin and the Moderator and nobody else. No Bearer and a signed-out token are
 * {@code 401} before any report query; Customers and DeliveryPeople are {@code 403}; a demoted Moderator's old token is
 * {@code 401} and its new Customer session {@code 403}; a Moderator in {@code CLOSURE_REQUESTED} keeps access; the
 * parameter shape is closed (every unlisted, repeated, empty or malformed value is {@code 400}, each paired with an
 * accepted read, and no report query runs for it); the other methods are {@code 403} without a CSRF token and {@code 401}
 * with one, never {@code 405}; path variants stay {@code 401} or the firewall's {@code 400}; the handler inventory under
 * {@code /api/staff/reports} is exactly the summary {@code GET} and (Ticket 51) the export {@code GET}; and the logs hold no figure, Tracking Number, name, contact
 * or token. The report calendar is pinned to {@link ReportTestApi#FUTURE}. Written test-first.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-50-05 the report is for Admin and Moderator only (@cross-03-50, @cross-08-50)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportSecurityIT {
    private static final List<String> FORBIDDEN_METHODS = List.of("POST", "PUT", "PATCH", "DELETE");

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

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

    // IT-50-05a: credentials
    @Test
    @DisplayName("IT-50-05a no Bearer or a signed-out token is 401, Customer and DeliveryPerson 403, Admin and Moderator 200")
    void onlyAdminAndModeratorMayRead() throws Exception {
        var customer = api.actor("CUSTOMER");
        var signedOut = stack.dispatch().person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        // a Customer whose own Order is in the range asked for is refused like any other
        var owner = stack.notifications().customer(false).actor();
        LocalDate ownDay = week(3);
        reports.collectedP(owner, dhaka(ownDay, 9, 0), dhaka(ownDay, 12, 0), dhaka(ownDay, 14, 0));
        var refused = List.of(customer, api.actor("CUSTOMER"), stack.assignee().session(),
                stack.dispatch().deliveryPerson().session());
        var tables = reports.tableHashes();
        String valid = ReportTestApi.period("TODAY");

        var anonymous = reports.statements(() -> reports.read(null, valid));
        assertError(anonymous.response(), 401, "AUTHENTICATION_REQUIRED");
        assertThat(anonymous.statements()).as("no query before authentication").isZero();
        assertError(reports.read(signedOut.session(), valid), 401, "AUTHENTICATION_REQUIRED");
        for (String bad : List.of("", "?period=nonsense", "?from=x", "?period=TODAY&period=TODAY")) {
            assertError(reports.read(null, bad), 401, "AUTHENTICATION_REQUIRED");
            assertError(reports.read(signedOut.session(), bad), 401, "AUTHENTICATION_REQUIRED");
        }
        for (var caller : refused) {
            assertError(reports.read(caller, valid), 403, "ACCESS_DENIED");
            assertError(reports.read(caller, "?period=nonsense"), 403, "ACCESS_DENIED");
            assertError(reports.read(caller, ""), 403, "ACCESS_DENIED");
        }
        assertError(reports.read(owner, range(ownDay, ownDay)), 403, "ACCESS_DENIED");
        assertThat(reports.report(moderator, ownDay, ownDay).ordersPlaced()).as("the Order is in that range").isOne();
        for (var allowed : List.of(moderator, admin)) {
            var answer = reports.read(allowed, valid);
            assertThat(answer.statusCode()).isEqualTo(200);
            assertThat(answer.headers().allValues("Set-Cookie")).isEmpty();
            ReportTestApi.expectReport(answer);
        }
        assertThat(reports.tableHashes()).as("no read of a refused caller wrote anything").isEqualTo(tables);
    }

    // IT-50-05b: demotion and account state
    @Test
    @DisplayName("IT-50-05b a demoted Moderator is 401 on the old token and 403 on a new one; CLOSURE_REQUESTED still reads")
    void demotionTakesAccessAtOnce() throws Exception {
        var m2 = stack.dispatch().person("MODERATOR");
        assertThat(reports.read(m2.session(), ReportTestApi.period("TODAY")).statusCode()).isEqualTo(200);
        stack.dispatch().changeRole(admin, m2.id(), "CUSTOMER");
        assertError(reports.read(m2.session(), ReportTestApi.period("TODAY")), 401, "AUTHENTICATION_REQUIRED");
        var now = stack.dispatch().signIn(m2);
        assertError(reports.read(now, ReportTestApi.period("TODAY")), 403, "ACCESS_DENIED");

        var a2 = stack.dispatch().person("ADMIN");
        assertThat(reports.read(a2.session(), ReportTestApi.period("TODAY")).statusCode()).isEqualTo(200);

        var closing = stack.dispatch().person("MODERATOR");
        stack.dispatch().accountState(closing.id(), "CLOSURE_REQUESTED");
        assertThat(reports.read(closing.session(), ReportTestApi.period("TODAY")).statusCode())
                .as("CLOSURE_REQUESTED keeps its sessions and its role").isEqualTo(200);
    }

    // IT-50-05c: the parameter shape
    @Test
    @DisplayName("IT-50-05c every unlisted, repeated, empty or malformed parameter is 400 INVALID_REQUEST and runs no report query")
    void theParameterShapeIsClosed() throws Exception {
        reports.today(FUTURE);
        String yesterday = FUTURE.minusDays(1).toString();
        String today = FUTURE.toString();
        String tomorrow = FUTURE.plusDays(1).toString();
        var bad = new LinkedHashMap<String, String>();
        bad.put("neither", "");
        bad.put("blank query", "?");
        bad.put("from alone", query("from", yesterday));
        bad.put("to alone", query("to", today));
        bad.put("period and dates", query("period", "TODAY", "from", yesterday, "to", today));
        bad.put("period and from", query("period", "TODAY", "from", yesterday));
        bad.put("blank period", query("period", ""));
        bad.put("blank from", query("from", "", "to", today));
        bad.put("blank to", query("from", yesterday, "to", ""));
        bad.put("lower case preset", query("period", "today"));
        bad.put("mixed case preset", query("period", "Today"));
        bad.put("unknown preset", query("period", "LAST_90_DAYS"));
        bad.put("custom preset", query("period", "CUSTOM"));
        bad.put("padded preset", query("period", " TODAY"));
        // every date here is within 366 days of the pinned today, so only the format rule can refuse it
        bad.put("impossible date", query("from", "2029-02-30", "to", today));
        bad.put("short day", query("from", "2029-12-5", "to", today));
        bad.put("date time", query("from", "2029-12-05T00:00", "to", today));
        bad.put("signed year", query("from", "+02029-12-05", "to", today));
        bad.put("leading space", query("from", " 2029-12-05", "to", today));
        bad.put("day first", query("from", "05/12/2029", "to", today));
        bad.put("far future", query("from", today, "to", "9999-12-31"));
        bad.put("from after to", query("from", today, "to", yesterday));
        bad.put("repeated from", "?from=" + yesterday + "&from=" + yesterday + "&to=" + today);
        bad.put("repeated to", "?from=" + yesterday + "&to=" + today + "&to=" + today);
        bad.put("repeated period", "?period=TODAY&period=TODAY");
        bad.put("to is tomorrow", query("from", today, "to", tomorrow));
        bad.put("367 days", range(FUTURE.minusDays(366), FUTURE));
        bad.put("huge value", query("period", "A".repeat(10 * 1024)));
        for (String key : List.of("customerId", "userId", "orderId", "trackingNumber")) {
            bad.put("expanding " + key, "?period=TODAY&" + key + "=1");
        }
        bad.put("group by order", query("period", "TODAY", "groupBy", "order"));
        bad.put("include customers", query("period", "TODAY", "include", "customers"));
        bad.put("limit", query("period", "TODAY", "limit", "100000"));
        bad.put("unknown key", query("period", "TODAY", "x", "1"));
        bad.put("case changed key", query("PERIOD", "TODAY"));
        bad.put("key without value", "?period");
        bad.put("flag key", "?period=TODAY&debug");

        for (var actor : List.of(moderator, admin)) {
            var good = reports.statements(() -> reports.read(actor, ReportTestApi.period("TODAY")));
            assertThat(good.response().statusCode()).isEqualTo(200);
            for (var entry : bad.entrySet()) {
                var counted = reports.statements(() -> reports.read(actor, entry.getValue()));
                assertError(counted.response(), 400, "INVALID_REQUEST");
                assertThat(counted.statements()).as("%s: only the authentication statements", entry.getKey())
                        .isEqualTo(good.statements() - 1);
                assertThat(counted.response().body()).as("%s: no figure in a refusal", entry.getKey())
                        .doesNotContain("asOf").doesNotContain("netCollections");
                // each refusal is paired with an accepted read that follows it
                assertThat(reports.read(actor, ReportTestApi.period("TODAY")).statusCode()).isEqualTo(200);
            }
        }

        // the edges that stay accepted
        reports.report(moderator, query("from", today, "to", today));
        reports.report(admin, range(FUTURE.minusDays(365), FUTURE));
        var zero = reports.report(moderator, "?from=0000-01-01&to=0000-01-01");
        assertThat(zero.figures()).isEqualTo(Figures.none());
        assertThat(zero.from()).isEqualTo(LocalDate.of(0, 1, 1));
        for (String preset : List.of("TODAY", "LAST_7_DAYS", "LAST_30_DAYS")) {
            assertThat(reports.report(admin, ReportTestApi.period(preset)).period()).isEqualTo(preset);
        }
        assertThat(reports.report(admin, range(FUTURE.minusDays(6), FUTURE)).period()).isEqualTo("CUSTOM");
    }

    // IT-50-05d: an over-long query is refused whole
    @Test
    @DisplayName("IT-50-05d a query over the 16 KB header limit is refused with a bounded answer that repeats nothing")
    void anOversizedQueryIsBounded() throws Exception {
        String probe = "ZzProbe".repeat(3000);
        var response = raw("GET", ROUTE + "?period=" + probe, moderator);
        assertThat(response.statusCode()).isIn(400, 414, 431);
        assertThat(response.body()).doesNotContain("ZzProbe").doesNotContain("netCollections");
        assertThat(reports.read(moderator, ReportTestApi.period("TODAY")).statusCode()).as("the next read").isEqualTo(200);
    }

    // IT-50-05e: other methods
    @Test
    @DisplayName("IT-50-05e POST, PUT, PATCH and DELETE are 403 without a CSRF token and 401 with one, never 405 or 2xx")
    void otherMethodsAreRefused() throws Exception {
        var customer = api.actor("CUSTOMER");
        var tables = reports.tableHashes();
        String csrf = stack.checkout().csrf();
        var callers = new ArrayList<CatalogTestApi.Actor>();
        callers.add(null);
        callers.addAll(List.of(customer, stack.assignee().session(), moderator, admin));
        for (String method : FORBIDDEN_METHODS) {
            for (var caller : callers) {
                for (String path : List.of(ROUTE, ROUTE + "?period=TODAY", "/api/staff/reports")) {
                    assertError(api.send(method, path, caller, "{}"), 403, "ACCESS_DENIED");
                    var headers = new HashMap<>(CheckoutApi.csrfHeaders(csrf, null));
                    headers.put("Content-Type", "application/json");
                    if (caller != null) headers.put("Authorization", "Bearer " + caller.token());
                    assertError(api.application().send(method, path, headers, "{}"), 401, "AUTHENTICATION_REQUIRED");
                }
            }
        }
        assertThat(reports.tableHashes()).isEqualTo(tables);
    }

    // IT-50-05f: path variants
    @Test
    @DisplayName("IT-50-05f other paths under the report are 401 even for an Admin, and unsafe forms are refused by the firewall")
    void pathVariantsAreNotRoutes() throws Exception {
        for (String path : List.of("/api/staff/reports", "/api/staff/reports/", ROUTE + "/", ROUTE + "/x",
                "/api/staff/reports/other", "/api/staff/reports/summary/extra/more")) {
            assertError(api.send("GET", path, admin, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, moderator, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, null, null), 401, "AUTHENTICATION_REQUIRED");
        }
        for (String path : List.of(ROUTE + "%2F", "/api/staff/reports/../summary", ROUTE + "%00",
                "/api/staff/reports%2Fsummary")) {
            var response = raw("GET", path, admin);
            assertThat(response.statusCode()).as(path).isEqualTo(400);
            assertThat(response.body()).as(path).doesNotContain("netCollections");
        }
        assertThat(reports.read(admin, ReportTestApi.period("TODAY")).statusCode()).isEqualTo(200);
    }

    // IT-50-05g: the handler inventory
    @Test
    @DisplayName("IT-50-05g the handlers under /api/staff/reports are exactly GET /api/staff/reports/summary and its "
            + "export (@cross-50-51, Ticket 51 edit)")
    void theReportRoutesAreExactlyTheOne() {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream().filter(path -> path.startsWith("/api/staff/reports"))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(routes).containsExactlyInAnyOrder("GET " + ROUTE, "GET " + ReportTestApi.EXPORT_ROUTE);
        Set<String> unrestricted = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .filter(info -> info.getPatternValues().stream().anyMatch(path -> path.startsWith("/api/staff/reports"))
                        && info.getMethodsCondition().getMethods().isEmpty())
                .map(Object::toString).collect(Collectors.toSet());
        assertThat(unrestricted).as("no handler that answers every method").isEmpty();
    }

    // IT-50-05h: logs
    @Test
    @DisplayName("IT-50-05h the logs hold no figure, Tracking Number, name, contact, address or token")
    void logsHoldNoFiguresOrIdentifiers(CapturedOutput output) throws Exception {
        var customer = stack.notifications().customer(true);
        LocalDate day = week(1);
        var order = reports.delivered(RefundTestApi.LOG_TOTAL, customer.actor(), dhaka(day, 9, 0), dhaka(day, 12, 0));
        reports.collect(order, RefundTestApi.LOG_EXCESS, dhaka(day, 13, 0));
        var staff = json(stack.checkout().staffDetail(moderator, order.id()));
        var secrets = new ArrayList<String>(List.of(order.tracking(), customer.mobile(), customer.email(),
                moderator.token(), admin.token(), customer.actor().token(), RefundTestApi.LOG_EXCESS,
                api.database().single("SELECT id::text FROM users WHERE username = ?", String.class, admin.username())));
        DiscountTestApi.object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
        DiscountTestApi.items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));
        secrets.removeIf(secret -> secret == null || secret.isBlank() || "null".equals(secret));

        var seen = reports.report(moderator, day, day);
        assertThat(seen.collected()).as("positive control: the figure is in the body").isEqualByComparingTo(
                RefundTestApi.LOG_EXCESS);
        reports.report(admin, day, day);
        assertError(reports.read(null, ReportTestApi.range(day, day)), 401, "AUTHENTICATION_REQUIRED");
        assertError(reports.read(customer.actor(), ReportTestApi.range(day, day)), 403, "ACCESS_DENIED");
        assertError(reports.read(moderator, query("from", day.toString(), "to", day.minusDays(1).toString())), 400,
                "INVALID_REQUEST");
        stack.checkout().staffDetail(moderator, order.id());

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** A request sent byte for byte: the path is not normalized and no response header is asserted. */
    private HttpResponse<String> raw(String method, String path, CatalogTestApi.Actor actor) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
                    .method(method, HttpRequest.BodyPublishers.noBody());
            if (actor != null) request.header("Authorization", "Bearer " + actor.token());
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
