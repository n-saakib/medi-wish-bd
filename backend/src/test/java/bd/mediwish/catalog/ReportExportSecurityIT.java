package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestDatabase;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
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
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.TimeZone;
import java.util.UUID;

import static bd.mediwish.catalog.ReportTestApi.EXPORT_ROUTE;
import static bd.mediwish.catalog.ReportTestApi.FUTURE;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.period;
import static bd.mediwish.catalog.ReportTestApi.query;
import static bd.mediwish.catalog.ReportTestApi.range;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 51 IT-51-02 and IT-51-03 (AC2, AC3; implementation plan D3, D4, D12, C5, K3 to K8 error half; @cross-03-51,
 * @cross-08-51, @cross-44-51, @cross-47-51) on real PostgreSQL 18: the export is for the Admin and the Moderator and
 * nobody else, and the file and the logs carry no identifier. The caller's current role decides each export: a session
 * revoked just before is {@code 401}, a role replaced in SQL under a live session {@code 403}; Customers and
 * DeliveryPeople are {@code 403}; no report statement runs before authorization; unsupported or malformed parameters
 * are {@code 400} and never ignored; other methods and paths are never {@code 2xx} or {@code 405}; every error is the
 * JSON envelope even for a caller asking for {@code text/csv}. The privacy case reads the file and the captured output
 * for the names, contacts, tokens and figures of guest and account Orders, one of them of an account whose closure
 * Ticket 47 completed. Each refusal is paired with an accepted export by the Admin or the Moderator. Written against the
 * finished route: red until it exists.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-51-02 and IT-51-03 the export is for Admin and Moderator only and holds no identifier "
        + "(@cross-03-51, @cross-08-51, @cross-44-51, @cross-47-51)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportExportSecurityIT {
    private static final List<String> FORBIDDEN_METHODS = List.of("POST", "PUT", "PATCH", "DELETE");
    private static final String VALID = period("TODAY");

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
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class, MovableReportCalendar.class);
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

    // IT-51-02a: a session revoked just before the export
    @Test
    @DisplayName("IT-51-02a a Moderator exports, the Admin demotes them, and the same token is 401 with no file")
    void aSessionRevokedJustBeforeIsRefused() throws Exception {
        var m2 = stack.dispatch().person("MODERATOR");
        reports.expectExport(m2.session(), VALID);
        stack.dispatch().changeRole(admin, m2.id(), "CUSTOMER");
        var refused = reports.exportText(m2.session(), VALID, null);
        assertError(refused, 401, "AUTHENTICATION_REQUIRED");
        assertThat(refused.headers().allValues("Content-Disposition")).as("no attachment").isEmpty();
        reports.expectExport(admin, VALID);
    }

    // IT-51-02b: a role replaced in SQL under a live session
    @Test
    @DisplayName("IT-51-02b a Moderator whose role became CUSTOMER in the database is 403 on a live session; the Admin is 200")
    void aRoleRemovedUnderALiveSessionIsForbidden() throws Exception {
        var m3 = stack.dispatch().person("MODERATOR");
        reports.expectExport(m3.session(), VALID);
        // updated, never deleted: a User with no role row makes User.role() throw, which would answer 500
        assertThat(api.database().update("UPDATE user_roles SET role = 'CUSTOMER' WHERE role = 'MODERATOR' AND user_id = ?",
                m3.id())).isOne();
        var refused = reports.exportText(m3.session(), VALID, null);
        assertError(refused, 403, "ACCESS_DENIED");
        assertThat(refused.headers().allValues("Content-Disposition")).isEmpty();
        reports.expectExport(admin, VALID);
    }

    // IT-51-02c: the actors, and nothing queried before authorization
    @Test
    @DisplayName("IT-51-02c no Bearer or an expired or signed-out token is 401, Customer and DeliveryPerson 403, and no report statement runs")
    void onlyAdminAndModeratorMayExport() throws Exception {
        var customer = api.actor("CUSTOMER");
        var otherCustomer = api.actor("CUSTOMER");
        var deliveryPerson = stack.dispatch().deliveryPerson();
        var signedOut = stack.dispatch().person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        var live = stack.dispatch().person("MODERATOR");
        String expired = forgedAccessToken(live.id(), Instant.now().minusSeconds(1800), 900);
        String fresh = forgedAccessToken(live.id(), Instant.now().minusSeconds(30), 900);
        var tables = reports.tableHashes();

        var good = reports.statements(() -> reports.export(moderator, VALID));
        assertThat(good.response().statusCode()).isEqualTo(200);
        var anonymous = reports.statements(() -> reports.exportText(null, VALID, null));
        assertError(anonymous.response(), 401, "AUTHENTICATION_REQUIRED");
        assertThat(anonymous.statements()).as("no query before authentication").isZero();
        for (String bad : List.of("", "?period=nonsense", "?columns=x")) {
            assertError(reports.exportText(null, bad, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(reports.exportText(signedOut.session(), bad, null), 401, "AUTHENTICATION_REQUIRED");
        }
        assertError(reports.exportText(signedOut.session(), VALID, null), 401, "AUTHENTICATION_REQUIRED");
        var tokenOnly = new CatalogTestApi.Actor(live.id(), live.username(), expired, "MODERATOR");
        var expiredAnswer = reports.statements(() -> reports.exportText(tokenOnly, VALID, null));
        assertError(expiredAnswer.response(), 401, "AUTHENTICATION_REQUIRED");
        assertThat(expiredAnswer.statements()).as("an expired token reaches no report statement")
                .isLessThan(good.statements());
        // the forged token is a valid signer: with the right times it is accepted by the summary route
        var control = new CatalogTestApi.Actor(live.id(), live.username(), fresh, "MODERATOR");
        assertThat(reports.read(control, VALID).statusCode()).as("positive control for the forged token").isEqualTo(200);

        for (var caller : List.of(customer, otherCustomer, deliveryPerson.session())) {
            // one warm-up call, then every shape costs the same: the authentication statements of this caller and nothing
            // more. A VALID shape that reached the summary query would cost more than the invalid ones, which the
            // validation would stop before any query, so equal counts mean no report statement runs for any shape.
            assertError(reports.exportText(caller, VALID, null), 403, "ACCESS_DENIED");
            Long authOnly = null;
            for (String shape : List.of(VALID, "?period=nonsense", "", "?columns=customerName")) {
                var counted = reports.statements(() -> reports.exportText(caller, shape, null));
                assertError(counted.response(), 403, "ACCESS_DENIED");
                if (authOnly == null) authOnly = counted.statements();
                assertThat(counted.statements()).as("%s: only the authentication statements for a refused caller", shape)
                        .isEqualTo(authOnly).isLessThan(good.statements());
                assertThat(counted.response().headers().allValues("Content-Disposition")).isEmpty();
            }
        }
        for (var allowed : List.of(moderator, admin)) reports.expectExport(allowed, VALID);
        assertThat(reports.tableHashes()).as("no refused export wrote anything").isEqualTo(tables);
    }

    // IT-51-02d: unsupported and malformed parameters are refused, never ignored
    @Test
    @DisplayName("IT-51-02d every unsupported column or format, repeated, empty or malformed value is 400 INVALID_REQUEST and no file")
    void unsupportedInputIsRefusedNotIgnored() throws Exception {
        reports.today(FUTURE);
        String today = FUTURE.toString();
        String yesterday = FUTURE.minusDays(1).toString();
        String injected = "=cmd|' /C calc'!A0";
        var bad = new LinkedHashMap<String, String>();
        bad.put("columns", query("period", "TODAY", "columns", "customerName"));
        bad.put("include", query("period", "TODAY", "include", "orders"));
        bad.put("format", query("period", "TODAY", "format", "xlsx"));
        bad.put("fields", query("period", "TODAY", "fields", "customer"));
        bad.put("trackingNumber", query("period", "TODAY", "trackingNumber", "MW-0000-0001"));
        bad.put("customerId", query("period", "TODAY", "customerId", "1"));
        bad.put("groupBy", query("period", "TODAY", "groupBy", "order"));
        bad.put("repeated period", "?period=TODAY&period=TODAY");
        bad.put("lower case preset", query("period", "today"));
        bad.put("from after to", query("from", today, "to", yesterday));
        bad.put("impossible date", query("from", "2026-02-30", "to", today));
        bad.put("formula as from", query("from", injected, "to", today));
        bad.put("neither", "");
        bad.put("blank period", query("period", ""));
        for (var actor : List.of(moderator, admin)) {
            for (var entry : bad.entrySet()) {
                var response = reports.exportText(actor, entry.getValue(), null);
                assertError(response, 400, "INVALID_REQUEST");
                assertThat(response.headers().allValues("Content-Disposition")).as(entry.getKey()).isEmpty();
                ApiAssertions.assertOmits(response, List.of("customerName", "xlsx", "calc", "cmd", "MW-0000-0001"));
                reports.expectExport(actor, VALID);
            }
        }
        // an 8 KB value may be refused by the server's own request-line limit: bounded, nothing echoed, never 200 or 500
        String probe = "ZzProbe".repeat(1200);
        var oversized = reports.exportText(moderator, query("period", probe), null);
        assertThat(oversized.statusCode()).isIn(400, 414, 431);
        assertThat(oversized.body()).doesNotContain("ZzProbe").doesNotContain("netCollections");
        reports.expectExport(admin, VALID);
    }

    // IT-51-02e: other methods and paths
    @Test
    @DisplayName("IT-51-02e other methods are 403 or 401, HEAD is 401, other paths are 401 or a firewall 400, never 2xx or 405")
    void otherMethodsAndPathsAreRefused() throws Exception {
        var customer = api.actor("CUSTOMER");
        var tables = reports.tableHashes();
        String csrf = stack.checkout().csrf();
        var callers = new ArrayList<CatalogTestApi.Actor>();
        callers.add(null);
        callers.addAll(List.of(customer, moderator, admin));
        for (String method : FORBIDDEN_METHODS) {
            for (var caller : callers) {
                for (String path : List.of(EXPORT_ROUTE, EXPORT_ROUTE + VALID)) {
                    assertError(api.send(method, path, caller, "{}"), 403, "ACCESS_DENIED");
                    var headers = new HashMap<>(CheckoutApi.csrfHeaders(csrf, null));
                    headers.put("Content-Type", "application/json");
                    if (caller != null) headers.put("Authorization", "Bearer " + caller.token());
                    assertError(api.application().send(method, path, headers, "{}"), 401, "AUTHENTICATION_REQUIRED");
                }
            }
        }
        // the matcher is GET-only: HEAD with a valid Admin token is not an authorized report read (characterized)
        var head = api.send("HEAD", EXPORT_ROUTE + VALID, admin, null);
        assertThat(head.statusCode()).isEqualTo(401);
        assertThat(head.headers().allValues("Content-Disposition")).isEmpty();

        for (String path : List.of(EXPORT_ROUTE + "/", EXPORT_ROUTE + "/x", ReportTestApi.ROUTE + ".csv",
                "/api/staff/reports/export", ReportTestApi.ROUTE + "/export/extra/more")) {
            assertError(api.send("GET", path, admin, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, moderator, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, null, null), 401, "AUTHENTICATION_REQUIRED");
        }
        for (String path : List.of(EXPORT_ROUTE + "%2F", "/api/staff/reports/summary/../summary/export",
                EXPORT_ROUTE + "%00", "/api/staff/reports%2Fsummary/export")) {
            var response = raw("GET", path, admin);
            assertThat(response.statusCode()).as(path).isEqualTo(400);
            assertThat(response.body()).as(path).doesNotContain("netCollections");
        }
        assertThat(reports.tableHashes()).isEqualTo(tables);
        reports.expectExport(admin, VALID);
    }

    // IT-51-02f: every error is JSON with the envelope, also for a caller that asks for a file
    @Test
    @DisplayName("IT-51-02f a 400, 401 and 403 sent with Accept text/csv are application/json with the bounded envelope")
    void errorsAreJsonEvenWhenAFileIsAsked() throws Exception {
        var customer = api.actor("CUSTOMER");
        assertError(reports.exportText(moderator, "?period=nonsense", "text/csv"), 400, "INVALID_REQUEST");
        assertError(reports.exportText(admin, query("period", "TODAY", "format", "xlsx"), "text/csv"), 400,
                "INVALID_REQUEST");
        assertError(reports.exportText(null, VALID, "text/csv"), 401, "AUTHENTICATION_REQUIRED");
        assertError(reports.exportText(customer, VALID, "text/csv"), 403, "ACCESS_DENIED");
        // the injected 500 is IT-51-05a; the file itself still comes to a caller who asks for it
        var file = reports.exportText(moderator, VALID, "text/csv");
        assertThat(ReportTestApi.expectCsvText(file).report().period()).isEqualTo("TODAY");
    }

    // ---- IT-51-03: privacy and logs ----

    // IT-51-03: no identifier in the file, none of it in the logs
    @Test
    @DisplayName("IT-51-03 the file holds no name, contact, identifier or product of guest, account or closed-account Orders, "
            + "and the logs hold no figure, token or CSV text")
    void theFileAndTheLogsHoldNoIdentifiers(CapturedOutput output) throws Exception {
        LocalDate monday = week(10);
        LocalDate figureDay = week(11);
        var guest1 = stack.reports().collectedP(null, dhaka(monday, 9, 0), dhaka(monday, 12, 0), dhaka(monday, 13, 0));
        var guest2 = stack.reports().collectedP(null, dhaka(monday, 10, 0), dhaka(monday, 12, 0), dhaka(monday, 13, 0));
        var account = stack.notifications().customer(true);
        var accountOrder = stack.reports().collectedP(account.actor(), dhaka(monday, 11, 0), dhaka(monday, 12, 0),
                dhaka(monday, 13, 0));
        // an account whose closure Ticket 47 completed: its Order is still counted, nothing identifies it in the file
        var closed = stack.notifications().customer(true);
        var closedOrder = stack.reports().collectedP(closed.actor(), dhaka(monday, 11, 30), dhaka(monday, 12, 0),
                dhaka(monday, 13, 0));
        var closure = new AccountClosureTestApi(stack.checkout());
        closure.closedView(closure.request(closed.actor(), closed.password()), closed.actor().userId());   // 200 and CLOSED in SQL
        // a distinctive collection on an otherwise empty day: the positive control for the log scan
        var big = stack.reports().delivered(RefundTestApi.LOG_TOTAL, null, dhaka(figureDay, 9, 0), dhaka(figureDay, 12, 0));
        stack.reports().collect(big, RefundTestApi.LOG_EXCESS, dhaka(figureDay, 13, 0));

        var secrets = new ArrayList<String>();
        for (var order : List.of(guest1, guest2, accountOrder, closedOrder, big)) {
            secrets.addAll(List.of(order.id(), order.tracking()));
            if (order.guestPassword() != null) secrets.add(order.guestPassword());
            api.database().query("SELECT recipient_name || chr(10) || mobile || chr(10) || address_line FROM orders "
                    + "WHERE id = ?::uuid", row -> row.getString(1), order.id()).stream()
                    .flatMap(text -> java.util.Arrays.stream(text.split("\n"))).forEach(secrets::add);
            for (var line : DiscountTestApi.items(ApiAssertions.json(stack.checkout().staffDetail(moderator, order.id())), "lines")) {
                secrets.add((String) line.get("name"));
            }
        }
        for (var person : List.of(account, closed)) {
            secrets.addAll(List.of(person.actor().username(), person.actor().userId().toString(), person.actor().token(),
                    person.mobile(), person.email()));
        }
        secrets.addAll(List.of(moderator.token(), admin.token()));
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

        int mark = output.getAll().length();
        var files = new ArrayList<String>();
        for (String range : List.of(range(monday, monday.plusDays(6)), range(figureDay, figureDay), period("TODAY"),
                period("LAST_30_DAYS"))) {
            for (var actor : List.of(moderator, admin)) {
                var response = reports.export(actor, range);
                files.add(new String(response.body(), StandardCharsets.UTF_8));
                ReportTestApi.expectCsv(response);
            }
        }
        for (var refused : List.of(reports.exportText(null, VALID, null), reports.exportText(api.actor("CUSTOMER"), VALID, null),
                reports.exportText(moderator, query("period", "TODAY", "columns", "customerName"), null))) {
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
    }

    // ---- Helpers ----

    /** An access token for the User's live session, signed with the test secret: the codec's claims, the times given. */
    private String forgedAccessToken(UUID userId, Instant issued, long lifetimeSeconds) throws Exception {
        UUID session = api.database().single("SELECT id FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL "
                + "ORDER BY created_at DESC LIMIT 1", UUID.class, userId);
        return Jwts.builder().issuer("medi-wish").audience().add("medi-wish-api").and()
                .subject(userId.toString()).id(UUID.randomUUID().toString()).claim("sid", session.toString())
                .claim("typ", "access+jwt").issuedAt(Date.from(issued)).expiration(Date.from(issued.plusSeconds(lifetimeSeconds)))
                .signWith(Keys.hmacShaKeyFor(Decoders.BASE64.decode((String) TestDatabase.syntheticAuthProperties()
                        .get("app.auth.jwt-secret"))), Jwts.SIG.HS256).compact();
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
