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

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.PUBLIC_ROUTE;
import static bd.mediwish.catalog.MostSoldTestApi.STAFF_ROUTE;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-16 (AC5, AC6; implementation plan C1, C2; @cross-03-49, @cross-08-49) on real PostgreSQL 18: the
 * public read is for everyone and carries card keys only; the staff read is for the Admin and the Moderator and nobody
 * else, takes no query string at all, and answers every other method with the CSRF refusal; path variants are not
 * routes; the logs hold no customer data or token and show the single success line; and the handler inventory gains
 * exactly the two {@code GET} routes, with no run-trigger endpoint. Modeled on {@code ReportSecurityIT}. Written
 * test-first.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("E2E-49-16 Most Sold security and projection (@cross-03-49, @cross-08-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MostSoldSecurityIT {
    private static final List<String> OTHER_METHODS = List.of("POST", "PUT", "PATCH", "DELETE");

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private NotificationTestApi.Customer owner;
    private ManualReviewTestApi.Placed order;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        moderator = stack.moderator();
        admin = stack.admin();
        owner = stack.notifications().customer(true);
        product = most.plain();
        order = most.paid(owner.actor(), placed(0), item(product, 7));
        most.runAt(at(1));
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

    // E2E-49-16a
    @Test
    @DisplayName("E2E-49-16a the public read is the same for anonymous, Customer and staff and carries card keys only")
    void thePublicReadIsOpenAndProjected() throws Exception {
        var anonymous = most.publicResponse(null, "");
        assertThat(anonymous.statusCode()).isEqualTo(200);
        for (var caller : List.of(owner.actor(), moderator, admin)) {
            assertThat(json(most.publicResponse(caller, ""))).isEqualTo(json(anonymous));
        }
        var cards = MostSoldTestApi.expectPublic(json(anonymous));
        assertThat(MostSoldTestApi.ids(cards)).containsExactly(product);
        assertThat(anonymous.body()).doesNotContain("units").doesNotContain(order.id()).doesNotContain(order.tracking());
    }

    // E2E-49-16b
    @Test
    @DisplayName("E2E-49-16b the public read ignores its query string; an oversized URL is refused with a bounded answer")
    void thePublicReadIgnoresItsQuery() throws Exception {
        var plain = json(most.publicResponse(null, ""));
        for (String query : List.of("?limit=100000", "?days=365", "?cv=abc", "?x=1&x=2", "?", "?q=" + "A".repeat(10 * 1024))) {
            var response = most.publicResponse(null, query);
            assertThat(response.statusCode()).as(query.length() > 40 ? "10 KB value" : query).isEqualTo(200);
            assertThat(json(response)).isEqualTo(plain);
        }
        String probe = "ZzProbe".repeat(3000);
        var refused = raw("GET", PUBLIC_ROUTE + "?q=" + probe, null);
        assertThat(refused.statusCode()).isIn(400, 414, 431);
        assertThat(refused.body()).doesNotContain("ZzProbe").doesNotContain(product);
        assertThat(most.publicRead()).hasSize(1);
    }

    // E2E-49-16c
    @Test
    @DisplayName("E2E-49-16c the staff read: 401 without or after sign-out, 403 for Customer and DeliveryPerson, 200 for Moderator and Admin")
    void theStaffReadIsForAdminAndModeratorOnly() throws Exception {
        var signedOut = stack.dispatch().person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        var expired = stack.dispatch().person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET expires_at = now() - interval '1 day' "
                + "WHERE user_id = ?", expired.id())).as("one session expired").isPositive();
        var refused = List.of(api.actor("CUSTOMER"), owner.actor(), stack.assignee().session(),
                stack.dispatch().deliveryPerson().session());
        var tables = stack.reports().tableHashes();

        var anonymous = stack.reports().statements(() -> most.staffResponse(null, ""));
        assertError(anonymous.response(), 401, "AUTHENTICATION_REQUIRED");
        assertThat(anonymous.statements()).as("no query before authentication").isZero();
        assertError(most.staffResponse(signedOut.session(), ""), 401, "AUTHENTICATION_REQUIRED");
        assertError(most.staffResponse(expired.session(), ""), 401, "AUTHENTICATION_REQUIRED");
        for (var caller : refused) assertError(most.staffResponse(caller, ""), 403, "ACCESS_DENIED");
        for (var allowed : List.of(moderator, admin)) most.staffRead(allowed);
        assertThat(stack.reports().tableHashes()).as("no refused read wrote anything").isEqualTo(tables);

        // demotion takes access at once
        var m2 = stack.dispatch().person("MODERATOR");
        assertThat(most.staffResponse(m2.session(), "").statusCode()).isEqualTo(200);
        stack.dispatch().changeRole(admin, m2.id(), "CUSTOMER");
        assertError(most.staffResponse(m2.session(), ""), 401, "AUTHENTICATION_REQUIRED");
        assertError(most.staffResponse(stack.dispatch().signIn(m2), ""), 403, "ACCESS_DENIED");
    }

    // E2E-49-16d
    @Test
    @DisplayName("E2E-49-16d any query string on the staff read, even a bare ?, is 400 INVALID_REQUEST and runs no query")
    void theStaffReadTakesNoQuery() throws Exception {
        for (var actor : List.of(moderator, admin)) {
            var good = stack.reports().statements(() -> most.staffResponse(actor, ""));
            assertThat(good.response().statusCode()).isEqualTo(200);
            for (String query : List.of("?x=1", "?period=TODAY", "?limit=1", "?x=1&x=2", "?debug", "?cv=",
                    "?q=" + "A".repeat(10 * 1024))) {
                var counted = stack.reports().statements(() -> most.staffResponse(actor, query));
                assertError(counted.response(), 400, "INVALID_REQUEST");
                assertThat(counted.statements()).as("no ranking query for %d characters of query", query.length())
                        .isEqualTo(good.statements() - 2);
                assertThat(counted.response().body()).doesNotContain(product).doesNotContain("units");
                assertThat(most.staffResponse(actor, "").statusCode()).as("the next read").isEqualTo(200);
            }
            var bare = most.staffBareQuery(actor);
            assertThat(bare.status()).as("a bare ? is refused").isEqualTo(400);
            assertThat(bare.body()).contains("INVALID_REQUEST").doesNotContain(product).doesNotContain("units");
            assertThat(most.staffResponse(actor, "").statusCode()).as("the next read").isEqualTo(200);
        }
    }

    // E2E-49-16e
    @Test
    @DisplayName("E2E-49-16e POST, PUT, PATCH and DELETE on the staff route are 403 without CSRF and 401 with it; nothing is written or run")
    void otherMethodsOnTheStaffRouteAreRefused() throws Exception {
        var tables = stack.reports().tableHashes();
        var row = most.runRow();
        String csrf = stack.checkout().csrf();
        var callers = new ArrayList<CatalogTestApi.Actor>();
        callers.add(null);
        callers.addAll(List.of(owner.actor(), stack.assignee().session(), moderator, admin));
        for (String method : OTHER_METHODS) {
            for (var caller : callers) {
                for (String path : List.of(STAFF_ROUTE, STAFF_ROUTE + "?x=1")) {
                    assertError(api.send(method, path, caller, "{}"), 403, "ACCESS_DENIED");
                    var headers = new HashMap<>(CheckoutApi.csrfHeaders(csrf, null));
                    headers.put("Content-Type", "application/json");
                    if (caller != null) headers.put("Authorization", "Bearer " + caller.token());
                    assertError(api.application().send(method, path, headers, "{}"), 401, "AUTHENTICATION_REQUIRED");
                }
            }
        }
        assertThat(stack.reports().tableHashes()).isEqualTo(tables);
        assertThat(most.runRow()).isEqualTo(row);
    }

    // E2E-49-16f
    @Test
    @DisplayName("E2E-49-16f POST, PUT, PATCH and DELETE on the public route are 403 as on the other public catalog reads")
    void otherMethodsOnThePublicRouteAreRefused() throws Exception {
        var tables = stack.reports().tableHashes();
        var row = most.runRow();
        for (String method : OTHER_METHODS) {
            for (var caller : java.util.Arrays.asList(null, owner.actor(), moderator)) {
                assertError(api.send(method, PUBLIC_ROUTE, caller, "{}"), 403, "ACCESS_DENIED");
            }
        }
        assertThat(stack.reports().tableHashes()).isEqualTo(tables);
        assertThat(most.runRow()).isEqualTo(row);
    }

    // E2E-49-16g
    @Test
    @DisplayName("E2E-49-16g other paths are not routes, and unsafe forms are refused by the firewall")
    void pathVariantsAreNotRoutes() throws Exception {
        for (String path : List.of(STAFF_ROUTE + "/", STAFF_ROUTE + "/x", "/api/staff/most-sold/extra/more")) {
            assertError(api.send("GET", path, admin, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, moderator, null), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.send("GET", path, null, null), 401, "AUTHENTICATION_REQUIRED");
        }
        for (String path : List.of(PUBLIC_ROUTE + "/", PUBLIC_ROUTE + "/x", "/api/most-sold", "/api/most-sold-products-x")) {
            assertError(api.send("GET", path, null, null), 401, "AUTHENTICATION_REQUIRED");
        }
        for (String path : List.of(STAFF_ROUTE + "%2F", "/api/staff/most-sold/../most-sold", STAFF_ROUTE + "%00",
                "/api/staff%2Fmost-sold")) {
            var response = raw("GET", path, admin);
            assertThat(response.statusCode()).as(path).isEqualTo(400);
            assertThat(response.body()).as(path).doesNotContain(product).doesNotContain("units");
        }
        assertThat(most.staffResponse(admin, "").statusCode()).isEqualTo(200);
    }

    // E2E-49-16h
    @Test
    @DisplayName("E2E-49-16h the logs hold no customer data, Tracking Number or token, and show the one success line")
    void logsHoldNoCustomerData(CapturedOutput output) throws Exception {
        var secrets = new ArrayList<String>(List.of(order.tracking(), order.id(), owner.mobile(), owner.email(),
                moderator.token(), admin.token(), owner.actor().token(), owner.actor().userId().toString()));
        secrets.removeIf(secret -> secret == null || secret.isBlank());

        most.runAt(at(2));
        most.publicRead();
        most.publicRead(owner.actor());
        most.staffRead();
        assertError(most.staffResponse(moderator, "?x=1"), 400, "INVALID_REQUEST");
        assertError(most.staffResponse(null, ""), 401, "AUTHENTICATION_REQUIRED");
        assertError(most.staffResponse(owner.actor(), ""), 403, "ACCESS_DENIED");

        assertThat(output.getAll()).contains("Most Sold recalculated").contains("\"message\":\"HTTP response status=");
        assertThat(output.getAll()).doesNotContain("Most Sold recalculation failed");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    // E2E-49-16i
    @Test
    @DisplayName("E2E-49-16i the handlers mentioning most-sold are exactly the two GET routes, with no run trigger")
    void theRoutesAreExactlyTheTwoReads() {
        var mappings = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream()).toList();
        Set<String> routes = mappings.stream()
                .flatMap(info -> info.getPatternValues().stream().filter(path -> path.contains("most-sold"))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(routes).containsExactlyInAnyOrder("GET " + PUBLIC_ROUTE, "GET " + STAFF_ROUTE);
        assertThat(mappings.stream().filter(info -> info.getPatternValues().stream().anyMatch(path -> path.contains("most-sold"))
                && info.getMethodsCondition().getMethods().isEmpty()).count()).as("no handler for every method").isZero();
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
