package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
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
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.WorkQueueTestApi.ROUTE;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-06 (AC1, AC4; implementation plan C1, D2, D14, D20, K10, K11; @cross-03-48, @cross-08-48, @cross-13-48)
 * on real PostgreSQL 18: the work-queue route is for the Admin and the Moderator and nobody else, takes no query at all,
 * and leaks no customer, Order or delivery-person data. No Bearer, a signed-out token and an expired session are
 * {@code 401} before any work-queue statement; Customers and DeliveryPeople are {@code 403}; a demoted Moderator's old
 * token is {@code 401}; every query string (including a bare {@code ?}, a repeated key and a 10 KB value) is
 * {@code 400 INVALID_REQUEST} for the staff and {@code 403} for a Customer (authorization first), and runs no queue
 * statement; the other methods are {@code 403} without a CSRF token and {@code 401} with one, never {@code 405};
 * other path shapes stay {@code 401} or the firewall's {@code 400}; the handler inventory under
 * {@code /api/staff/work-queues} is exactly the one {@code GET}; the logs hold no Tracking Number, contact, token, query
 * string or delivery-person username; and the R1 API half (its own {@code regression} method) shows a Moderator cannot
 * reach a User's profile through the dashboard or its drill-downs. Every refusal is paired with an accepted read. The
 * bare {@code ?} is sent through {@link WorkQueueTestApi#socket} because the HTTP client would drop it. Fixture Orders
 * are closed by the section 4 close-out paths in {@code finally}. Written test-first.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-48-06 the work queues are for Admin and Moderator only (@cross-03-48, @cross-08-48, @cross-13-48)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class WorkQueueSecurityIT {
    private static final List<String> FORBIDDEN_METHODS = List.of("POST", "PUT", "PATCH", "DELETE");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private TimeZone previousZone;
    private DiscountTestApi api;
    private WorkQueueTestApi.Stack stack;
    private WorkQueueTestApi work;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        stack = WorkQueueTestApi.stack(api);
        work = stack.work();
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

    // IT-48-06a: credentials
    @Test
    @DisplayName("IT-48-06a no Bearer, a signed-out token or an expired session is 401, Customer and DeliveryPerson 403, Admin and Moderator 200")
    void onlyAdminAndModeratorMayRead() throws Exception {
        var customer = stack.notifications().customer(false).actor();
        var d1 = stack.dispatch().deliveryPerson();
        var queued = stack.review().plain(customer);
        var ready = stack.dispatch().readyOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1);
        try {
            var signedOut = stack.dispatch().person("MODERATOR");
            assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                    + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
            var expired = stack.dispatch().person("MODERATOR");
            assertThat(api.database().update("UPDATE user_sessions SET expires_at = now() - interval '1 day' "
                    + "WHERE user_id = ?", expired.id())).isPositive();
            var plainCustomer = api.actor("CUSTOMER"); // registered before the snapshot: registering writes users
            var tables = work.tableHashes();

            var anonymous = work.statements(() -> work.read(null));
            assertError(anonymous.response(), 401, "AUTHENTICATION_REQUIRED");
            assertThat(anonymous.response().headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
            assertThat(anonymous.statements()).as("no query before authentication").isZero();
            for (var stale : List.of(signedOut.session(), expired.session())) {
                var refused = work.read(stale);
                assertError(refused, 401, "AUTHENTICATION_REQUIRED");
                assertThat(refused.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
            }
            for (var caller : List.of(customer, d1.session(), plainCustomer)) {
                assertError(work.read(caller), 403, "ACCESS_DENIED");
            }
            for (var allowed : List.of(moderator, admin)) {
                var answer = work.read(allowed);
                assertThat(answer.statusCode()).isEqualTo(200);
                assertThat(answer.headers().allValues("Set-Cookie")).isEmpty();
                WorkQueueTestApi.expectWorkQueues(answer);
            }
            assertThat(work.tableHashes()).as("no read of a refused caller wrote anything").isEqualTo(tables);
        } finally {
            work.closeOut(ready.order(), d1);
            work.closeOut(queued);
        }
    }

    // IT-48-06b: demotion and account state
    @Test
    @DisplayName("IT-48-06b a demoted Moderator is 401 on the old token and 403 on a new one; CLOSURE_REQUESTED still reads")
    void demotionTakesAccessAtOnce() throws Exception {
        var m2 = stack.dispatch().person("MODERATOR");
        assertThat(work.read(m2.session()).statusCode()).isEqualTo(200);
        stack.dispatch().changeRole(admin, m2.id(), "CUSTOMER");
        assertError(work.read(m2.session()), 401, "AUTHENTICATION_REQUIRED");
        var now = stack.dispatch().signIn(m2);
        assertError(work.read(now), 403, "ACCESS_DENIED");

        var a2 = stack.dispatch().person("ADMIN");
        assertThat(work.read(a2.session()).statusCode()).isEqualTo(200);

        var closing = stack.dispatch().person("MODERATOR");
        stack.dispatch().accountState(closing.id(), "CLOSURE_REQUESTED");
        assertThat(work.read(closing.session()).statusCode())
                .as("CLOSURE_REQUESTED keeps its sessions and its role").isEqualTo(200);
    }

    // IT-48-06c: the route takes no query
    @Test
    @DisplayName("IT-48-06c every query is 400 INVALID_REQUEST for the staff and 403 for a Customer, and runs no queue statement")
    void theRouteTakesNoQuery() throws Exception {
        var customer = stack.notifications().customer(false).actor();
        var bad = new LinkedHashMap<String, String>();
        bad.put("period", "?period=TODAY");
        bad.put("from and to", "?from=2026-12-01&to=2026-12-02");
        bad.put("page", "?page=0");
        bad.put("tab", "?tab=REVIEW");
        bad.put("queue", "?queue=REVIEW");
        bad.put("customerId", "?customerId=1");
        bad.put("userId", "?userId=1");
        bad.put("include customers", "?include=customers");
        bad.put("limit", "?limit=100000");
        bad.put("repeated key", "?period=TODAY&period=TODAY");
        bad.put("key without value", "?period");
        bad.put("empty value", "?period=");
        bad.put("huge value", "?period=" + "A".repeat(10 * 1024));

        for (var actor : List.of(moderator, admin)) {
            var good = work.statements(() -> work.read(actor));
            assertThat(good.response().statusCode()).isEqualTo(200);
            for (var entry : bad.entrySet()) {
                var counted = work.statements(() -> get(actor, entry.getValue()));
                assertError(counted.response(), 400, "INVALID_REQUEST");
                assertThat(counted.statements()).as("%s: only the authentication statements (D19: auth + 2)",
                        entry.getKey()).isEqualTo(good.statements() - 2);
                assertThat(counted.response().body()).as("%s: no figure and no echo", entry.getKey())
                        .doesNotContain("asOf").doesNotContain("queues").doesNotContain("AAAA").doesNotContain("TODAY");
                // each refusal is paired with an accepted read that follows it
                assertThat(work.read(actor).statusCode()).isEqualTo(200);
            }
            var blank = work.socket("GET", ROUTE + "?", actor);
            assertRawError(blank, 400, "INVALID_REQUEST");
            assertThat(blank.header("Cache-Control")).isEqualTo("no-store");
            assertThat(work.read(actor).statusCode()).as("a bare ? is refused, the plain read is not").isEqualTo(200);
        }
        // authorization first: the same queries are 403 for a Customer and a DeliveryPerson, never 400
        for (var caller : List.of(customer, stack.assignee().session())) {
            for (var entry : bad.entrySet()) assertError(get(caller, entry.getValue()), 403, "ACCESS_DENIED");
            assertRawError(work.socket("GET", ROUTE + "?", caller), 403, "ACCESS_DENIED");
        }
        // and for nobody signed in
        for (var entry : bad.entrySet()) assertError(get(null, entry.getValue()), 401, "AUTHENTICATION_REQUIRED");
        assertRawError(work.socket("GET", ROUTE + "?", null), 401, "AUTHENTICATION_REQUIRED");
    }

    // IT-48-06d: an over-long query is refused whole
    @Test
    @DisplayName("IT-48-06d a query over the 16 KB header limit is refused with a bounded answer that repeats nothing")
    void anOversizedQueryIsBounded() throws Exception {
        String probe = "ZzProbe".repeat(3000);
        var response = work.raw(moderator, "?period=" + probe, "GET");
        assertThat(response.statusCode()).isIn(400, 414, 431);
        assertThat(response.body()).doesNotContain("ZzProbe").doesNotContain("asOf").doesNotContain("Exception")
                .doesNotContain("\tat ");
        assertThat(work.read(moderator).statusCode()).as("the next read").isEqualTo(200);
    }

    // IT-48-06e: other methods
    @Test
    @DisplayName("IT-48-06e POST, PUT, PATCH and DELETE are 403 without a CSRF token and 401 with one, never 405 or 2xx")
    void otherMethodsAreRefused() throws Exception {
        var customer = api.actor("CUSTOMER");
        var tables = work.tableHashes();
        String csrf = stack.checkout().csrf();
        var callers = new ArrayList<CatalogTestApi.Actor>();
        callers.add(null);
        callers.addAll(List.of(customer, stack.assignee().session(), moderator, admin));
        for (String method : FORBIDDEN_METHODS) {
            for (var caller : callers) {
                for (String path : List.of(ROUTE, ROUTE + "?period=TODAY", ROUTE + "/")) {
                    assertError(api.send(method, path, caller, "{}"), 403, "ACCESS_DENIED");
                    var headers = new HashMap<>(CheckoutApi.csrfHeaders(csrf, null));
                    headers.put("Content-Type", "application/json");
                    if (caller != null) headers.put("Authorization", "Bearer " + caller.token());
                    assertError(api.application().send(method, path, headers, "{}"), 401, "AUTHENTICATION_REQUIRED");
                }
            }
        }
        assertThat(work.tableHashes()).as("nothing written").isEqualTo(tables);
        assertThat(work.read(moderator).statusCode()).as("positive control").isEqualTo(200);
    }

    // IT-48-06f: path variants
    @Test
    @DisplayName("IT-48-06f other paths under the route are 401 even for an Admin, and unsafe forms are refused by the firewall")
    void pathVariantsAreNotRoutes() throws Exception {
        for (String path : List.of(ROUTE + "/", ROUTE + "/x", "/api/staff/work-queues/other",
                "/api/staff/work-queues/summary/extra/more")) {
            assertError(api.send("GET", path, admin, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, moderator, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, null, null), 401, "AUTHENTICATION_REQUIRED");
        }
        for (String path : List.of(ROUTE + "%2F", ROUTE + "/../x", ROUTE + "%00", "/api/staff/work-queues%2Fx")) {
            var response = work.rawPath("GET", path, admin);
            assertThat(response.statusCode()).as(path).isEqualTo(400);
            assertThat(response.body()).as(path).doesNotContain("asOf").doesNotContain("queues");
        }
        assertThat(work.read(admin).statusCode()).as("positive control").isEqualTo(200);
    }

    // IT-48-06g: the handler inventory
    @Test
    @DisplayName("IT-48-06g the handlers under /api/staff/work-queues are exactly GET /api/staff/work-queues")
    void theWorkQueueRoutesAreExactlyTheOne() {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream().filter(path -> path.startsWith(ROUTE))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(routes).containsExactly("GET " + ROUTE);
        Set<String> unrestricted = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .filter(info -> info.getPatternValues().stream().anyMatch(path -> path.startsWith(ROUTE))
                        && info.getMethodsCondition().getMethods().isEmpty())
                .map(Object::toString).collect(Collectors.toSet());
        assertThat(unrestricted).as("no handler that answers every method").isEmpty();
    }

    // IT-48-06h: logs
    @Test
    @DisplayName("IT-48-06h the logs hold no Tracking Number, name, contact, address, token, query string or delivery-person username")
    void logsHoldNoIdentifiers(CapturedOutput output) throws Exception {
        var customer = stack.notifications().customer(true);
        var d1 = stack.dispatch().deliveryPerson();
        var queued = stack.review().plain(customer.actor());
        var ready = stack.dispatch().readyOrder(DispatchTestApi.Kind.PLAIN, customer.actor(), moderator, d1);
        try {
            var staff = json(stack.checkout().staffDetail(moderator, queued.id()));
            var secrets = new ArrayList<String>(List.of(queued.tracking(), ready.tracking(), customer.mobile(),
                    customer.email(), moderator.token(), admin.token(), customer.actor().token(), d1.session().token(),
                    d1.username(), "ZzQueryProbe",
                    api.database().single("SELECT id::text FROM users WHERE username = ?", String.class,
                            admin.username())));
            DiscountTestApi.object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
            DiscountTestApi.items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));
            secrets.removeIf(secret -> secret == null || secret.isBlank() || "null".equals(secret));
            int offset = output.getAll().length();

            var seen = work.body(moderator);
            assertThat(WorkQueueTestApi.count(seen, "READY_FOR_DELIVERY")).as("positive control: the work is in the body")
                    .isPositive();
            work.body(admin);
            assertError(work.read(null), 401, "AUTHENTICATION_REQUIRED");
            assertError(work.read(customer.actor()), 403, "ACCESS_DENIED");
            assertError(work.read(d1.session()), 403, "ACCESS_DENIED");
            assertError(get(moderator, "?period=ZzQueryProbe"), 400, "INVALID_REQUEST");
            assertRawError(work.socket("GET", ROUTE + "?", admin), 400, "INVALID_REQUEST");
            stack.checkout().staffDetail(moderator, queued.id());

            String logged = output.getAll().substring(offset);
            assertThat(logged).as("positive control: the request log is captured").contains("\"message\":\"HTTP response status=");
            ApiAssertions.assertOmits("captured output after the fixtures", logged, secrets);
        } finally {
            work.closeOut(ready.order(), d1);
            work.closeOut(queued);
        }
    }

    // IT-48-06i: R1 API half (regression selects it)
    @Test
    @Tag("regression")
    @DisplayName("IT-48-06i R1 a Moderator reaches no User profile through the dashboard, its drill-down or an Order detail")
    void theDashboardOpensNoUserProfile() throws Exception {
        var customer = stack.notifications().customer(true);
        var queued = stack.review().flagged(customer.actor());
        try {
            String userId = customer.actor().userId().toString();
            var raw = work.read(moderator);
            assertThat(raw.statusCode()).isEqualTo(200);
            var body = WorkQueueTestApi.expectWorkQueues(raw);
            assertThat(WorkQueueTestApi.count(body, "REVIEW")).as("K's Order is queued").isPositive();
            assertThat(raw.body()).as("the route has no user id, Order id or Tracking Number")
                    .doesNotContain(userId).doesNotContain(queued.id()).doesNotContain(queued.tracking());

            // the REVIEW drill-down's own API, and K's Order detail
            var drill = stack.checkout().staffQueue(moderator, "?review=PENDING");
            assertThat(drill.statusCode()).isEqualTo(200);
            var detail = stack.checkout().staffDetail(moderator, queued.id());
            assertThat(detail.statusCode()).isEqualTo(200);
            assertThat(json(detail)).as("no customer user id on an Order that is not the viewer's own")
                    .doesNotContainKey("customerUserId").doesNotContainKey("userId");
            assertThat(detail.body()).doesNotContain(userId);

            // the admin profile routes: the Moderator is refused, the Admin (positive control) is served
            String mobile = api.database().single("SELECT mobile FROM users WHERE id = ?", String.class,
                    customer.actor().userId());
            var search = Map.of("mobile", mobile);
            assertError(api.send("GET", "/api/admin/users/" + userId, moderator, null), 403, "ACCESS_DENIED");
            assertError(api.send("GET", "/api/admin/users/" + userId + "/profile", moderator, null), 403, "ACCESS_DENIED");
            assertError(api.send("POST", "/api/admin/users/profile-search", moderator, search), 403, "ACCESS_DENIED");
            assertThat(api.send("GET", "/api/admin/users/" + userId, admin, null).statusCode()).isEqualTo(200);
            assertThat(api.send("GET", "/api/admin/users/" + userId + "/profile", admin, null).statusCode())
                    .isEqualTo(200);
            assertThat(api.send("POST", "/api/admin/users/profile-search", admin, search).statusCode()).isEqualTo(200);
            assertThat(work.read(moderator).statusCode()).as("the Moderator still reads the dashboard").isEqualTo(200);
        } finally {
            work.closeOut(queued);
        }
    }

    // ---- Helpers ----

    /** A GET of the route with {@code query} appended as given, signed in as {@code actor} (none: no Bearer). */
    private HttpResponse<String> get(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", ROUTE + query, actor, null);
    }

    /** The error envelope of a hand-written request: status and code, a body under 512 bytes, nothing echoed. */
    private static void assertRawError(WorkQueueTestApi.Raw raw, int status, String code) {
        assertThat(raw.status()).isEqualTo(status);
        String text = payload(raw);
        assertThat(text).hasSizeLessThan(512);
        @SuppressWarnings("unchecked")
        Map<String, Object> body = JSON.readValue(text, Map.class);
        assertThat(body).containsEntry("code", code).containsOnlyKeys("code", "message", "requestId");
        assertThat(raw.header("X-Request-ID")).isEqualTo(body.get("requestId"));
    }

    /** The body of a raw answer, with a {@code chunked} transfer coding removed. */
    private static String payload(WorkQueueTestApi.Raw raw) {
        String transfer = raw.header("Transfer-Encoding");
        if (transfer == null || !transfer.toLowerCase(Locale.ROOT).contains("chunked")) return raw.body();
        var decoded = new StringBuilder();
        String rest = raw.body();
        while (true) {
            int eol = rest.indexOf("\r\n");
            if (eol < 0) break;
            int size = Integer.parseInt(rest.substring(0, eol).split(";")[0].trim(), 16);
            if (size == 0) break;
            decoded.append(rest, eol + 2, eol + 2 + size);
            rest = rest.substring(eol + 2 + size + 2);
        }
        return decoded.toString();
    }
}
