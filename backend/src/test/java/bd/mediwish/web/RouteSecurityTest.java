package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.CurrentUserAuthentication;
import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import jakarta.servlet.Filter;
import jakarta.servlet.http.Cookie;
import java.util.stream.Stream;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.UUID;
import java.util.Set;
import java.util.Map;
import java.util.List;
import java.util.LinkedHashSet;
import java.net.URI;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.server.PathContainer;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.util.pattern.PathPatternParser;
import tools.jackson.databind.json.JsonMapper;


import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

/**
 * The production filter chain over one probe controller, without PostgreSQL. {@link #ROUTES} lists every route of
 * {@link SecurityConfiguration}: who may call it, whether it needs the CSRF pair and where its 16 KiB JSON limit runs.
 */
class RouteSecurityTest {
    /** PUBLIC refuses nobody and never reads the Bearer; each later level admits its role and the roles above it. */
    private enum Access { PUBLIC, USER, DELIVERY, STAFF, ADMIN }
    private enum Csrf { READ, EXEMPT, REQUIRED }
    /** The 16 KiB JSON limit: before CSRF and authentication, after authorization, or not set by the chain. */
    private enum Bound { NONE, BEFORE, AFTER }
    private record Route(String method, String path, Access access, Csrf csrf, Bound bound) {
        boolean command() { return !method.equals("GET") && !method.equals("HEAD"); }
        String url() { return fill(path); }
        @Override public String toString() { return method + " " + path; }
    }

    private static final List<Route> ROUTES = routes("""
            GET /actuator/health/liveness PUBLIC READ NONE
            HEAD /actuator/health/liveness PUBLIC READ NONE
            GET /actuator/health/readiness PUBLIC READ NONE
            HEAD /actuator/health/readiness PUBLIC READ NONE
            GET /api/products/{id}/price PUBLIC READ NONE
            GET /api/public/product-images/{key} PUBLIC READ NONE
            HEAD /api/public/product-images/{key} PUBLIC READ NONE
            GET /api/categories PUBLIC READ NONE
            GET /api/categories/{id}/products PUBLIC READ NONE
            GET /api/products/{id} PUBLIC READ NONE
            GET /api/discounted-products PUBLIC READ NONE
            GET /api/most-sold-products PUBLIC READ NONE
            GET /api/catalog/version PUBLIC READ NONE
            GET /api/checkout/delivery-fee PUBLIC READ NONE
            GET /api/checkout/options PUBLIC READ NONE
            GET /api/guest-orders/current PUBLIC READ NONE
            GET /api/auth/csrf PUBLIC READ NONE
            POST /api/products/search PUBLIC EXEMPT BEFORE
            POST /api/cart/quote PUBLIC EXEMPT BEFORE
            POST /api/auth/register PUBLIC EXEMPT BEFORE
            POST /api/auth/login PUBLIC EXEMPT BEFORE
            POST /api/auth/account-recovery/complete PUBLIC EXEMPT BEFORE
            POST /api/checkout/guest-binding PUBLIC REQUIRED BEFORE
            POST /api/checkout/guest-orders PUBLIC REQUIRED BEFORE
            POST /api/checkout/guest-orders/password-email PUBLIC REQUIRED BEFORE
            POST /api/guest-orders/lookup PUBLIC REQUIRED BEFORE
            POST /api/guest-orders/current/cancel PUBLIC REQUIRED BEFORE
            POST /api/guest-orders/current/refund-request PUBLIC REQUIRED BEFORE
            DELETE /api/guest-orders/current PUBLIC REQUIRED NONE
            POST /api/auth/refresh PUBLIC REQUIRED NONE
            POST /api/auth/logout PUBLIC REQUIRED NONE
            GET /api/user/me USER READ NONE
            GET /api/user/me/profile USER READ NONE
            GET /api/user/me/addresses USER READ NONE
            GET /api/user/me/cart USER READ NONE
            GET /api/user/me/closure USER READ NONE
            GET /api/user/me/orders USER READ NONE
            GET /api/user/me/orders/{id} USER READ NONE
            PUT /api/user/me/profile USER EXEMPT BEFORE
            POST /api/user/me/addresses USER EXEMPT BEFORE
            PUT /api/user/me/addresses/{id} USER EXEMPT BEFORE
            DELETE /api/user/me/addresses/{id} USER EXEMPT BEFORE
            PUT /api/user/me/cart/lines/{id} USER EXEMPT BEFORE
            DELETE /api/user/me/cart/lines/{id} USER EXEMPT BEFORE
            POST /api/user/me/cart/merges USER EXEMPT BEFORE
            PUT /api/user/me/cart/seen-prices USER EXEMPT BEFORE
            POST /api/user/me/closure USER EXEMPT BEFORE
            POST /api/user/me/orders USER EXEMPT BEFORE
            POST /api/user/me/orders/{id}/refund-request USER EXEMPT BEFORE
            POST /api/user/me/orders/{id}/cancel USER EXEMPT BEFORE
            GET /api/delivery/orders DELIVERY READ NONE
            POST /api/delivery/orders/{id}/pickup DELIVERY EXEMPT AFTER
            POST /api/delivery/orders/{id}/delivered DELIVERY EXEMPT AFTER
            POST /api/delivery/orders/{id}/failed DELIVERY EXEMPT AFTER
            GET /api/staff/me STAFF READ NONE
            GET /api/staff/categories STAFF READ NONE
            GET /api/staff/products STAFF READ NONE
            GET /api/staff/products/{id} STAFF READ NONE
            GET /api/staff/products/{id}/images STAFF READ NONE
            GET /api/staff/orders STAFF READ NONE
            GET /api/staff/orders/{id} STAFF READ NONE
            GET /api/staff/orders/{id}/customer-messages STAFF READ NONE
            GET /api/staff/delivery-people STAFF READ NONE
            GET /api/staff/reports/summary STAFF READ NONE
            GET /api/staff/reports/summary/export STAFF READ NONE
            GET /api/staff/work-queues STAFF READ NONE
            GET /api/staff/most-sold STAFF READ NONE
            GET /actuator/health STAFF READ NONE
            GET /actuator/metrics STAFF READ NONE
            GET /actuator/metrics/{name} STAFF READ NONE
            POST /api/staff/categories STAFF EXEMPT AFTER
            PUT /api/staff/categories/{id} STAFF EXEMPT AFTER
            POST /api/staff/products STAFF EXEMPT AFTER
            PUT /api/staff/products/{id} STAFF EXEMPT AFTER
            PUT /api/staff/products/{id}/images/{image} STAFF EXEMPT AFTER
            PUT /api/staff/products/{id}/image-order STAFF EXEMPT AFTER
            POST /api/staff/products/{id}/images STAFF EXEMPT NONE
            DELETE /api/staff/products/{id}/images/{image} STAFF EXEMPT NONE
            POST /api/staff/catalog-imports/preview STAFF EXEMPT NONE
            POST /api/staff/catalog-imports STAFF EXEMPT NONE
            POST /api/staff/orders/notification-status STAFF EXEMPT BEFORE
            POST /api/staff/orders/{id}/confirm STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/approve STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/reject STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/ready STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/assignment STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/retry STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/returned STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/failed STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/collection STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/collection/void STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/cancel STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/cancellation-request STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/cancellation-request/notes STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/revise STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/refund/review STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/refund/record STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/guest-password STAFF EXEMPT AFTER
            POST /api/staff/orders/{id}/customer-messages/follow-up STAFF EXEMPT AFTER
            POST /api/staff/guest-orders/search STAFF EXEMPT AFTER
            GET /api/admin/users/{id} ADMIN READ NONE
            GET /api/admin/users/{id}/profile ADMIN READ NONE
            GET /api/admin/users/{id}/account-recovery ADMIN READ NONE
            GET /api/admin/settings/guest-password-email ADMIN READ NONE
            GET /api/admin/settings/cancellation-cutoff ADMIN READ NONE
            GET /api/staff/discounts ADMIN READ NONE
            POST /api/admin/users/search ADMIN EXEMPT BEFORE
            PUT /api/admin/users/{id}/roles ADMIN EXEMPT BEFORE
            POST /api/admin/users/{id}/account-recovery ADMIN EXEMPT BEFORE
            POST /api/admin/users/profile-search ADMIN EXEMPT AFTER
            PUT /api/admin/settings/guest-password-email ADMIN EXEMPT AFTER
            PUT /api/admin/settings/cancellation-cutoff ADMIN EXEMPT AFTER
            PUT /api/staff/products/{id}/pricing ADMIN EXEMPT AFTER
            POST /api/staff/discounts ADMIN EXEMPT AFTER
            PUT /api/staff/discounts/{id} ADMIN EXEMPT AFTER
            POST /api/staff/discounts/{id}/end ADMIN EXEMPT AFTER
            """);
    /** By design: the detail pattern. A one-segment pattern also matches these paths. */
    private static final List<Route> DETAIL_PATTERN_ROUTES = routes("""
            GET /api/staff/orders/notification-status STAFF READ NONE
            GET /api/products/search PUBLIC READ NONE
            GET /api/admin/users/search ADMIN READ NONE
            GET /api/admin/users/profile-search ADMIN READ NONE
            GET /api/staff/products/ STAFF READ NONE
            """);
    private static final List<Route> ALL_ROUTES = Stream.concat(ROUTES.stream(), DETAIL_PATTERN_ROUTES.stream()).toList();
    private static final String[] METHODS = {"GET", "HEAD", "POST", "PUT", "DELETE", "PATCH"};
    private static final List<UserRole> LADDER =
            List.of(UserRole.CUSTOMER, UserRole.DELIVERY_PERSON, UserRole.MODERATOR, UserRole.ADMIN);
    private static final String ID = "6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14";
    private static final String PUBLIC_IMAGES = "/api/public/product-images/";
    /** Its trailing slash is matched only for {@code GET}, so no other method or neighbour is generated from it. */
    private static final String EMPTY_DETAIL = "/api/staff/products/";
    private static final String MULTIPART = "multipart/form-data; boundary=b";
    private static final String AT_LIMIT = "{}" + " ".repeat(16 * 1024 - 2);
    private static final String OVER_LIMIT = AT_LIMIT + " ";

    private static AnnotationConfigWebApplicationContext context;
    private static CurrentUserAuthentication users;
    private static ProbeController probe;
    private static MockMvc mvc;

    @BeforeAll
    static void start() {
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.getEnvironment().setActiveProfiles("test");
        context.register(TestConfiguration.class);
        context.refresh();
        users = context.getBean(CurrentUserAuthentication.class);
        probe = context.getBean(ProbeController.class);
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(new RequestCorrelationFilter(),
                context.getBean("springSecurityFilterChain", Filter.class)).build();
    }

    @AfterAll
    static void stop() {
        context.close();
    }

    @BeforeEach
    void forgetEarlierRequests() {
        reset(users);
        // Also the revoked session.
        doThrow(new AuthenticationRequiredException()).when(users).authenticate("invalid");
        probe.calls.set(0);
    }

    @Test
    void everyProtectedRouteAdmitsOnlyItsRolesAndNeedsNoCsrfPair() throws Exception {
        var softly = new SoftAssertions();
        for (Route route : ALL_ROUTES) {
            if (route.access() == Access.PUBLIC) continue;
            for (String actor : new String[] {"ANONYMOUS", "INVALID", "ADMIN", "MODERATOR", "DELIVERY_PERSON", "CUSTOMER"}) {
                var command = send(route.method(), route.url());
                if (route.command() && !route.method().equals("DELETE")) command.contentType("application/json").content("{}");
                int status = 401;
                if (actor.equals("INVALID")) command.header("Authorization", "Bearer invalid");
                else if (!actor.equals("ANONYMOUS")) {
                    // One token string for every role: a role change takes effect on the next request.
                    signedIn(command, UserRole.valueOf(actor));
                    status = LADDER.indexOf(UserRole.valueOf(actor)) >= route.access().ordinal() - 1 ? 200 : 403;
                }
                var response = expect(softly, route + " " + actor, command, status);
                softly.assertThat(response.getHeader("Set-Cookie")).as(route + " " + actor + " cookie").isNull();
            }
        }
        softly.assertAll();
    }

    @Test
    void publicRoutesNeverReadTheBearer() throws Exception {
        var softly = new SoftAssertions();
        for (Route route : ALL_ROUTES) {
            if (route.access() != Access.PUBLIC) continue;
            for (String authorization : new String[] {null, "Bearer invalid", "Basic ignored"}) {
                var command = send(route.method(), route.url());
                if (route.command() && !route.method().equals("DELETE")) command.contentType("application/json").content("{}");
                if (authorization != null) command.header("Authorization", authorization);
                if (route.csrf() == Csrf.REQUIRED) csrfPair(command);
                var response = expect(softly, route + " " + authorization, command, 200);
                if (route.csrf() != Csrf.REQUIRED) {
                    softly.assertThat(response.getHeader("Set-Cookie")).as(route + " " + authorization + " cookie").isNull();
                }
            }
        }
        softly.assertAll();
        verifyNoInteractions(users);
    }

    @Test
    void cookieCommandsNeedTheCsrfPairEvenWithABearer() throws Exception {
        var softly = new SoftAssertions();
        var required = ROUTES.stream().filter(route -> route.csrf() == Csrf.REQUIRED).toList();
        softly.assertThat(required).hasSize(9);
        for (Route route : required) {
            for (String authorization : new String[] {null, "Bearer actor"}) {
                var command = json(route, "{}");
                if (authorization != null) command.header("Authorization", authorization);
                expect(softly, route + " no pair " + authorization, command, 403);
            }
            expect(softly, route + " pair", csrfPair(json(route, "{}")), 200);
        }
        softly.assertAll();
    }

    @Test
    void earlyBoundedBodiesAreRefusedBeforeAuthenticationAndCsrf() throws Exception {
        var softly = new SoftAssertions();
        var bounded = ROUTES.stream().filter(route -> route.bound() == Bound.BEFORE).toList();
        for (Route route : bounded) expect(softly, route + " over", json(route, OVER_LIMIT), 400);
        softly.check(() -> verifyNoInteractions(users));
        for (Route route : bounded) {
            var command = json(route, AT_LIMIT);
            if (route.access() != Access.PUBLIC) signedIn(command, lowestAdmitted(route));
            if (route.csrf() == Csrf.REQUIRED) csrfPair(command);
            expect(softly, route + " at the limit", command, 200);
        }
        softly.assertAll();
    }

    @Test
    void lateBoundedBodiesAreRefusedOnlyAfterAuthorization() throws Exception {
        var softly = new SoftAssertions();
        for (Route route : ROUTES) {
            if (route.bound() != Bound.AFTER) continue;
            expect(softly, route + " anonymous", json(route, OVER_LIMIT), 401);
            expect(softly, route + " invalid", json(route, OVER_LIMIT).header("Authorization", "Bearer invalid"), 401);
            var highestRefused = LADDER.get(route.access().ordinal() - 2);
            expect(softly, route + " " + highestRefused, signedIn(json(route, OVER_LIMIT), highestRefused), 403);
            expect(softly, route + " over", signedIn(json(route, OVER_LIMIT), lowestAdmitted(route)), 400);
            expect(softly, route + " at the limit", signedIn(json(route, AT_LIMIT), lowestAdmitted(route)), 200);
        }
        softly.assertAll();
    }

    @Test
    void routesWithoutAJsonBoundAreNotHeldToIt() throws Exception {
        var softly = new SoftAssertions();
        byte[] large = new byte[17 * 1024];
        for (String path : new String[] {"/api/staff/products/" + ID + "/images", "/api/staff/catalog-imports/preview",
                "/api/staff/catalog-imports"}) {
            expect(softly, path + " moderator",
                    signedIn(send("POST", path).contentType(MULTIPART).content(large), UserRole.MODERATOR), 200);
            expect(softly, path + " delivery",
                    signedIn(send("POST", path).contentType(MULTIPART).content(large), UserRole.DELIVERY_PERSON), 403);
            expect(softly, path + " anonymous", send("POST", path).contentType(MULTIPART).content(large), 401);
        }
        var unbounded = ROUTES.stream().filter(route -> route.command() && route.bound() == Bound.NONE).toList();
        softly.assertThat(unbounded).hasSize(7);
        for (Route route : unbounded) {
            var command = json(route, OVER_LIMIT);
            if (route.access() != Access.PUBLIC) signedIn(command, lowestAdmitted(route));
            if (route.csrf() == Csrf.REQUIRED) csrfPair(command);
            expect(softly, route + " over", command, 200);
        }
        softly.assertAll();
    }

    @Test
    void unlistedMethodsOnEveryListedPathAreDenied() throws Exception {
        var softly = new SoftAssertions();
        for (String path : listedPaths()) {
            for (String method : METHODS) {
                if (ALL_ROUTES.stream().noneMatch(route -> route.path().equals(path) && route.method().equals(method))) {
                    denied(softly, method, fill(path));
                }
            }
        }
        // PUT is left out: it matches the product detail pattern.
        for (String method : new String[] {"HEAD", "POST", "PATCH", "DELETE"}) {
            denied(softly, method, "/api/staff/products/export?format=csv");
        }
        softly.assertAll();
        verifyNoInteractions(users);
    }

    @Test
    void neighbourAndRemovedPathsAreDenied() throws Exception {
        var softly = new SoftAssertions();
        for (String path : listedPaths()) {
            var methods = new LinkedHashSet<>(List.of("GET", "POST"));
            ROUTES.stream().filter(route -> route.path().equals(path)).forEach(route -> methods.add(route.method()));
            for (String neighbour : new String[] {path + "/", path + "/x"}) {
                for (String method : methods) deniedUnlessListed(softly, method, fill(neighbour));
            }
        }
        // Order numbers never work in a URL, removed features stay removed, and Actuator exposes nothing else.
        for (String path : new String[] {
            "/api", "/api/catalog", "/api/catalog/", "/api/catalog/other", "/api/staff/catalog/version",
            "/api/categories/{id}", "/api/products", "/api/products/{id}/x/price", "/api/staff/products/search",
            "/api/staff/catalog-imports/x/y", "/api/staff/discounts/{id}/x/y", "/api/staff/most-sold-products",
            "/api/cart", "/api/cart/{id}", "/api/carts/quote", "/api/user/cart/quote", "/api/user/me/cart/lines",
            "/api/user/me/cart/other", "/api/checkout/other", "/api/guest-orders", "/api/guest-orders/MW-7K3Q-92XD",
            "/api/guest-orders/current/x", "/api/staff/orders/{id}/approval", "/api/staff/orders/{id}/pickup",
            "/api/staff/orders/{id}/unassign", "/api/staff/orders/{id}/delivered", "/api/staff/orders/{id}/refund",
            "/api/staff/orders/{id}/refund/records", "/api/staff/orders/{id}/collection/edit",
            "/api/staff/guest-orders", "/api/staff/guest-orders/guest-password", "/api/staff/orders/guest-password",
            "/api/staff/orders/approve", "/api/staff/orders/cancel", "/api/staff/orders/revise",
            "/api/staff/orders/cancellation-request", "/api/staff/orders/collection",
            "/api/staff/orders/a/b/guest-password", "/api/user/me/orders/cancel", "/api/user/me/orders/{id}/refund",
            "/api/delivery/orders/{id}/retry", "/api/delivery/orders/{id}/returned",
            "/api/delivery/orders/{id}/collection", "/api/staff/reports", "/api/staff/work-queue",
            "/api/admin/settings", "/api/admin/users/account-recovery", "/actuator", "/actuator/health/db",
            "/actuator/prometheus", "/actuator/env", "/actuator/heapdump", "/api/user/me/mobile-change",
            "/api/user/me/email-verification", "/api/auth/password-reset/request", "/api/auth/mfa/verify"}) {
            for (String method : new String[] {"GET", "POST", "PUT", "DELETE"}) deniedUnlessListed(softly, method, fill(path));
        }
        softly.assertAll();
        verifyNoInteractions(users);
    }

    @Test
    void encodedPathShapesAreRefusedByTheFirewall() throws Exception {
        var softly = new SoftAssertions();
        for (String path : new String[] {"/api/staff/orders/..", "/api/staff/orders/%2E%2E/confirm",
                "/api/staff/orders/a%2Fb/confirm", "/api/staff/orders/" + ID + "%2Fconfirm",
                "/api/staff/orders/" + ID + "/approve%00", "/api/guest-orders/current/refund-request%00"}) {
            for (String method : new String[] {"GET", "POST"}) {
                var response = mvc.perform(signedIn(request(HttpMethod.valueOf(method), URI.create(path)), UserRole.ADMIN))
                        .andReturn().getResponse();
                softly.assertThat(response.getStatus()).as(method + " " + path).isEqualTo(400);
            }
        }
        softly.assertThat(probe.calls).hasValue(0);
        softly.assertAll();
    }

    @Test
    void refusalsUnderThePublicImagePathAreForbiddenWithoutAChallenge() throws Exception {
        var softly = new SoftAssertions();
        String image = PUBLIC_IMAGES + "a.webp";
        for (String[] refused : new String[][] {{"POST", image}, {"PUT", image}, {"DELETE", image}, {"PATCH", image},
                {"GET", image + "/"}, {"POST", image + "/"}, {"GET", image + "/x"}, {"POST", image + "/x"}}) {
            String row = refused[0] + " " + refused[1];
            expect(softly, row, send(refused[0], refused[1]), 403);
            expect(softly, row + " pair", csrfPair(send(refused[0], refused[1])), 403);
        }
        softly.assertAll();
        verifyNoInteractions(users);
    }

    @Test
    void theFrontendPreflightNeedsNoBearerOrCsrfPair() throws Exception {
        var softly = new SoftAssertions();
        for (String[] preflight : new String[][] {{"PUT", "/api/staff/products/" + ID},
                {"PUT", "/api/staff/products/" + ID + "/pricing"}, {"PUT", "/api/user/me/cart/lines/" + ID},
                {"DELETE", "/api/user/me/cart/lines/" + ID}, {"PUT", "/api/staff/discounts/" + ID},
                {"POST", "/api/staff/discounts/" + ID + "/end"}, {"POST", "/api/staff/catalog-imports"},
                {"POST", "/api/staff/catalog-imports/preview"}}) {
            String row = preflight[0] + " " + preflight[1];
            var response = mvc.perform(send("OPTIONS", preflight[1]).header("Origin", "http://127.0.0.1:3000")
                    .header("Access-Control-Request-Method", preflight[0])
                    .header("Access-Control-Request-Headers", "authorization,content-type")).andReturn().getResponse();
            softly.assertThat(response.getStatus()).as(row).isEqualTo(200);
            softly.assertThat(response.getHeader("Access-Control-Allow-Origin")).as(row).isEqualTo("http://127.0.0.1:3000");
        }
        softly.assertThat(probe.calls).hasValue(0);
        softly.assertAll();
    }

    @Test
    void aQueryStringNeverChangesTheDecision() throws Exception {
        var softly = new SoftAssertions();
        for (String path : new String[] {"/api/staff/reports/summary?period=nonsense&from=x&from=y",
                "/api/staff/reports/summary/export?period=TODAY", "/api/staff/work-queues?",
                "/api/staff/work-queues?tab=REVIEW&tab=PLACED", "/api/staff/most-sold?x=1",
                "/api/staff/products/export?format=csv"}) {
            expect(softly, path + " anonymous", send("GET", path), 401);
            expect(softly, path + " invalid", send("GET", path).header("Authorization", "Bearer invalid"), 401);
            expect(softly, path + " customer", signedIn(send("GET", path), UserRole.CUSTOMER), 403);
            expect(softly, path + " delivery", signedIn(send("GET", path), UserRole.DELIVERY_PERSON), 403);
            expect(softly, path + " moderator", signedIn(send("GET", path), UserRole.MODERATOR), 200);
        }
        String mostSold = "/api/most-sold-products?limit=100000&limit=1&days=365";
        expect(softly, "public anonymous", send("GET", mostSold), 200);
        expect(softly, "public invalid", send("GET", mostSold).header("Authorization", "Bearer invalid"), 200);
        softly.assertAll();
    }

    /**
     * One request and everything its status implies: both headers, the error code and request id, a Bearer challenge
     * only on a 401, and a probe call only on a 200.
     */
    private static MockHttpServletResponse expect(SoftAssertions softly, String row, MockHttpServletRequestBuilder command,
            int status) throws Exception {
        int before = probe.calls.get();
        var result = mvc.perform(command).andReturn();
        var response = result.getResponse();
        softly.assertThat(response.getStatus()).as(row + " status").isEqualTo(status);
        softly.assertThat(response.getHeader("Cache-Control")).as(row + " cache").isEqualTo("no-store");
        softly.assertThat(response.getHeader("X-Request-ID")).as(row + " request id").isNotNull();
        softly.assertThat(response.getHeader("WWW-Authenticate")).as(row + " challenge")
                .isEqualTo(status == 401 ? "Bearer" : null);
        softly.assertThat(probe.calls.get() - before).as(row + " probe calls").isEqualTo(status == 200 ? 1 : 0);
        if (status != 200 && !result.getRequest().getMethod().equals("HEAD")) {
            var body = JsonMapper.shared().readTree(response.getContentAsString());
            softly.assertThat(body.path("code").asString("")).as(row + " code").isEqualTo(switch (status) {
                case 400 -> "INVALID_REQUEST";
                case 401 -> "AUTHENTICATION_REQUIRED";
                default -> "ACCESS_DENIED";
            });
            softly.assertThat(body.path("requestId").asString("")).as(row + " body request id")
                    .isEqualTo(response.getHeader("X-Request-ID"));
        }
        return response;
    }

    /** Deny by default, even for an Admin: a command meets the CSRF rule first. */
    private static void denied(SoftAssertions softly, String method, String path) throws Exception {
        String row = method + " " + path;
        if (method.equals("GET") || method.equals("HEAD")) {
            expect(softly, row, signedIn(send(method, path), UserRole.ADMIN), 401);
        } else {
            expect(softly, row + " no pair", signedIn(send(method, path), UserRole.ADMIN), 403);
            expect(softly, row + " pair", csrfPair(signedIn(send(method, path), UserRole.ADMIN)), 401);
        }
    }

    private static void deniedUnlessListed(SoftAssertions softly, String method, String path) throws Exception {
        var parser = new PathPatternParser();
        var requested = PathContainer.parsePath(path);
        if (ALL_ROUTES.stream().anyMatch(route -> route.method().equals(method)
                && parser.parse(route.path()).matches(requested))) return;
        denied(softly, method, path);
    }

    private static Set<String> listedPaths() {
        var paths = new LinkedHashSet<String>();
        ALL_ROUTES.stream().map(Route::path)
                .filter(path -> !path.startsWith(PUBLIC_IMAGES) && !path.equals(EMPTY_DETAIL)).forEach(paths::add);
        return paths;
    }

    private static List<Route> routes(String table) {
        return table.lines().map(line -> line.split(" ")).map(cell -> new Route(cell[0], cell[1], Access.valueOf(cell[2]),
                Csrf.valueOf(cell[3]), Bound.valueOf(cell[4]))).toList();
    }

    private static String fill(String path) {
        return path.replace("{id}", ID).replace("{image}", ID).replace("{key}", "a.webp")
                .replace("{name}", "http.server.requests");
    }

    private static MockHttpServletRequestBuilder send(String method, String path) {
        return request(HttpMethod.valueOf(method), path);
    }

    private static MockHttpServletRequestBuilder json(Route route, String body) {
        return send(route.method(), route.url()).contentType("application/json").content(body);
    }

    private static MockHttpServletRequestBuilder csrfPair(MockHttpServletRequestBuilder command) {
        return command.cookie(new Cookie("XSRF-TOKEN", "synthetic-csrf")).header("X-XSRF-TOKEN", "synthetic-csrf");
    }

    private static UserRole lowestAdmitted(Route route) {
        return LADDER.get(route.access().ordinal() - 1);
    }

    /** The actor holds only its own role's authority, so the role hierarchy has to do the rest. */
    private static MockHttpServletRequestBuilder signedIn(MockHttpServletRequestBuilder command, UserRole role) {
        var actor = new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("route.actor", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role));
        doReturn(actor).when(users).authenticate("actor");
        return command.header("Authorization", "Bearer actor");
    }

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @Import(SecurityConfiguration.class)
    static class TestConfiguration {
        @Bean AuthProperties authProperties() { return TestAuthSettings.properties(); }
        @Bean ApiErrors errors() { return WebTestFixtures.apiErrors(); }
        @Bean CurrentUserAuthentication users() { return mock(CurrentUserAuthentication.class); }
        @Bean ProbeController probeController() { return new ProbeController(); }
        @Bean ApiExceptionHandler apiExceptionHandler(ApiErrors errors) { return new ApiExceptionHandler(errors); }
    }

    /** Answers every path, so a 200 proves the request got through the chain. */
    @RestController
    static class ProbeController {
        final AtomicInteger calls = new AtomicInteger();

        @RequestMapping("/**")
        Map<String, Boolean> accepted() {
            calls.incrementAndGet();
            return Map.of("accepted", true);
        }
    }
}
