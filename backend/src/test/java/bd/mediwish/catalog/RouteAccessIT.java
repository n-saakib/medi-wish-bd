package bd.mediwish.catalog;

import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.boot.actuate.endpoint.web.WebEndpointsSupplier;
import org.springframework.http.MediaType;
import org.springframework.http.server.PathContainer;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.springframework.web.util.pattern.PathPatternParser;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * The route table (Ticket 68): one row per mapped route with the lowest role that may call it, and every kind of caller
 * walked over every row on one running application. A new route fails {@code everyMappedRouteHasARow} until it gets a
 * row. Every test compares all tables before and after, so "refused" also means "nothing written". Route level only:
 * ownership, assignee and self-review rules, response field sets and query rules stay with their feature.
 */
@Tag("integration")
@Tag("security")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RouteAccessIT {
    /** Lowest first: each role includes the ones before it. */
    private enum Role { CUSTOMER, DELIVERY_PERSON, MODERATOR, ADMIN }

    /** {@code JSON} refuses another media type with 415, {@code JSON_400} with 400; {@code MULTIPART} takes files. */
    private enum Body { NONE, JSON, JSON_400, MULTIPART }

    /** Where a JSON body is bounded: before authentication and CSRF, or only after authorization. */
    private enum Side { BEFORE_AUTHORIZATION, AFTER_AUTHORIZATION, UNBOUNDED }

    /**
     * {@code minimum} is null for a public route. {@code status} answers the minimum role (or a visitor): a protected
     * JSON route gets {@code []}. {@code sample} is a body that passes parsing; {@code onUnknownRecord} says that the
     * minimum role sending it with a random identifier gets 404.
     */
    private record Route(String method, String path, Role minimum, boolean csrf, Body body, Side side, int status,
                         String sample, boolean onUnknownRecord) {
        String template() {
            return path.split("\\?")[0];
        }

        boolean takesJson() {
            return body == Body.JSON || body == Body.JSON_400;
        }

        @Override
        public String toString() {
            return method + " " + template();
        }
    }

    private record Caller(String name, Map<String, String> headers) {}

    private record Session(String username, String token, String refreshCookie) {}

    private static final Side A = Side.BEFORE_AUTHORIZATION;
    private static final Side B = Side.AFTER_AUTHORIZATION;
    private static final int BODY_LIMIT = 16 * 1024;
    private static final Pattern VARIABLE = Pattern.compile("\\{[^}]+}");
    private static final List<String> METHODS = List.of("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE");
    private static final List<String> HEAD_ROUTES = List.of("/actuator/health/liveness", "/actuator/health/readiness",
            "/api/public/product-images/{fileName}");
    private static final String PUBLIC_IMAGES = "/api/public/product-images/";
    private static final List<String> TOOLING = List.of("/actuator", "/actuator/health/db",
            "/actuator/health/readiness/db", "/actuator/prometheus", "/actuator/env", "/actuator/configprops",
            "/actuator/info", "/actuator/loggers", "/actuator/heapdump", "/actuator/threaddump", "/actuator/mappings",
            "/actuator/beans", "/actuator/scheduledtasks", "/v3/api-docs", "/dashboard", "/jobrunr");

    // Sample bodies; ' stands for " and %U for a new quoted UUID.
    private static final String VERSION = "{'version':0}";
    private static final String REASON = "{'version':0,'reason':'r'}";
    private static final String NOTE = "{'version':0,'note':'n'}";
    private static final String ASSIGN = "{'version':0,'deliveryPersonId':%U}";
    private static final String LOOKUP = "'trackingNumber':'MW-0000-0000','password':'0000-0000-0000'";
    private static final String PLACEMENT = "{'placementId':%U,'paymentMethod':'COD',"
            + "'lines':[{'productId':%U,'quantity':1}],'address':{'recipientName':'R','mobile':'01700000000',"
            + "'addressLine':'Road 1','city':'Dhaka'},'expectedTotal':'1.00'}";
    private static final String ADDRESS = "'label':'Home','recipientName':'R','mobile':'01700000000',"
            + "'addressLine':'Road 1','city':'Dhaka','isDefault':false";
    private static final String DISCOUNT = "'kind':'FLAT','value':'1.00','startsOn':'2030-01-01'";

    private static final List<Route> ROUTES = List.of(
            // public
            open("GET /actuator/health/liveness", 200),
            open("GET /actuator/health/readiness", 200),
            open("GET /api/auth/csrf", 200),
            open("GET /api/categories", 200),
            open("GET /api/categories/{id}/products", 404),
            open("GET /api/products/{id}", 404),
            open("GET /api/products/{id}/price", 404),
            open("GET /api/discounted-products", 200),
            open("GET /api/most-sold-products", 200),
            open("GET /api/catalog/version", 200),
            open("GET /api/public/product-images/{fileName}", 404),
            open("GET /api/checkout/delivery-fee", 200),
            open("GET /api/checkout/options", 200),
            open("GET /api/guest-orders/current", 401),
            open("POST /api/products/search", 200, "{'q':'para'}"),
            open("POST /api/cart/quote", 200, "{'lines':[]}"),
            open("POST /api/auth/register", 400,
                    "{'username':'%T','mobile':'01900000000','password':'Synthetic-route-1'}"),
            open("POST /api/auth/login", 400, "{'identifier':'nobody_here','password':'wrong-password'}"),
            open("POST /api/auth/account-recovery/complete", 400,
                    "{'username':'nobody_here','recoveryCode':'ABCD-EFGH-JKMN','newPassword':'Synthetic-route-2'}"),
            // public, CSRF
            cookie("POST /api/auth/refresh", 204),
            cookie("POST /api/auth/logout", 204),
            cookie("POST /api/checkout/guest-binding", 204),
            cookie("POST /api/checkout/guest-orders", 400, PLACEMENT),
            cookie("POST /api/checkout/guest-orders/password-email", 400, "{'commandId':%U," + LOOKUP + "}"),
            cookie("POST /api/guest-orders/lookup", 400, "{" + LOOKUP + "}"),
            cookie("POST /api/guest-orders/current/cancel", 400, "{}"),
            cookie("POST /api/guest-orders/current/refund-request", 401, "{'reason':'r'}"),
            cookie("DELETE /api/guest-orders/current", 204),
            // any signed-in User
            route(Role.CUSTOMER, "GET /api/user/me", 200),
            route(Role.CUSTOMER, "GET /api/user/me/profile", 200),
            typed400(Role.CUSTOMER, A, "PUT /api/user/me/profile", "{'fullName':'Route Table',"
                    + "'email':'route.table@example.test','mobile':'01700000000','dateOfBirth':null,'version':0}"),
            route(Role.CUSTOMER, "GET /api/user/me/addresses", 200),
            typed400(Role.CUSTOMER, A, "POST /api/user/me/addresses", "{'id':%U," + ADDRESS + "}"),
            typed400(Role.CUSTOMER, A, "PUT /api/user/me/addresses/{id}", "{'version':0," + ADDRESS + "}"),
            route(Role.CUSTOMER, "DELETE /api/user/me/addresses/{id}?version=0", 404),
            route(Role.CUSTOMER, "GET /api/user/me/cart", 200),
            command(Role.CUSTOMER, A, "PUT /api/user/me/cart/lines/{productId}", "{'quantity':1}"),
            route(Role.CUSTOMER, "DELETE /api/user/me/cart/lines/{productId}", 200),
            route(Role.CUSTOMER, "PUT /api/user/me/cart/seen-prices", 200),
            command(Role.CUSTOMER, A, "POST /api/user/me/cart/merges",
                    "{'mergeId':%U,'lines':[{'productId':%U,'quantity':1}]}"),
            route(Role.CUSTOMER, "GET /api/user/me/closure", 200),
            command(Role.CUSTOMER, A, "POST /api/user/me/closure", "{'currentPassword':'wrong-password'}"),
            route(Role.CUSTOMER, "GET /api/user/me/orders", 200),
            route(Role.CUSTOMER, "GET /api/user/me/orders/{orderId}", 404),
            command(Role.CUSTOMER, A, "POST /api/user/me/orders", PLACEMENT),
            command(Role.CUSTOMER, A, "POST /api/user/me/orders/{orderId}/cancel", "{}"),
            command(Role.CUSTOMER, A, "POST /api/user/me/orders/{orderId}/refund-request", "{'reason':'r'}"),
            // DeliveryPerson
            route(Role.DELIVERY_PERSON, "GET /api/delivery/orders?status=READY_FOR_DELIVERY", 200),
            onRecord(Role.DELIVERY_PERSON, "POST /api/delivery/orders/{orderId}/pickup", VERSION),
            onRecord(Role.DELIVERY_PERSON, "POST /api/delivery/orders/{orderId}/delivered", VERSION),
            onRecord(Role.DELIVERY_PERSON, "POST /api/delivery/orders/{orderId}/failed", NOTE),
            // Moderator
            route(Role.MODERATOR, "GET /actuator/health", 200),
            route(Role.MODERATOR, "GET /actuator/metrics", 200),
            route(Role.MODERATOR, "GET /actuator/metrics/{requiredMetricName}", 200),
            route(Role.MODERATOR, "GET /api/staff/me", 200),
            route(Role.MODERATOR, "GET /api/staff/categories", 200),
            command(Role.MODERATOR, B, "POST /api/staff/categories", "{'id':%U,'name':'n'}"),
            onRecord(Role.MODERATOR, "PUT /api/staff/categories/{id}", "{'name':'n','active':true,'version':0}"),
            route(Role.MODERATOR, "GET /api/staff/products", 200),
            route(Role.MODERATOR, "GET /api/staff/products/export?format=csv", 200),
            route(Role.MODERATOR, "GET /api/staff/products/{id}", 404),
            command(Role.MODERATOR, B, "POST /api/staff/products", "{'id':%U,'kind':'MEDICINE','name':'n',"
                    + "'genericName':'g','dosageForm':'d','saleUnit':'u','categoryId':%U,'requireValidation':false}"),
            onRecord(Role.MODERATOR, "PUT /api/staff/products/{id}", "{'name':'n','saleUnit':'u','categoryId':%U,"
                    + "'requireValidation':false,'active':false,'version':0}"),
            route(Role.MODERATOR, "GET /api/staff/products/{productId}/images", 404),
            upload("POST /api/staff/products/{productId}/images"),
            onRecord(Role.MODERATOR, "PUT /api/staff/products/{productId}/images/{imageId}",
                    "{'altText':null,'version':0}"),
            route(Role.MODERATOR, "DELETE /api/staff/products/{productId}/images/{imageId}", 404),
            onRecord(Role.MODERATOR, "PUT /api/staff/products/{productId}/image-order",
                    "{'imageIds':[],'expectedImageIds':[]}"),
            upload("POST /api/staff/catalog-imports/preview"),
            upload("POST /api/staff/catalog-imports"),
            route(Role.MODERATOR, "GET /api/staff/orders", 200),
            route(Role.MODERATOR, "GET /api/staff/orders/{orderId}", 404),
            route(Role.MODERATOR, "GET /api/staff/orders/{orderId}/customer-messages", 404),
            command(Role.MODERATOR, A, "POST /api/staff/orders/notification-status",
                    "{'trackingNumber':'MW-0000-0000'}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/confirm", VERSION),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/approve", VERSION),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/reject", REASON),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/ready", ASSIGN),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/assignment", ASSIGN),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/retry", ASSIGN),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/returned", VERSION),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/failed", NOTE),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/collection",
                    "{'version':0,'amount':'1.00','collectedAt':'2026-01-01T00:00:00Z','note':null}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/collection/void", REASON),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/cancel", REASON),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/cancellation-request",
                    "{'version':0,'reason':'CUSTOMER_REQUEST','note':'n'}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/cancellation-request/notes", NOTE),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/revise",
                    "{'version':0,'changes':[{'line':1,'quantity':0}],'note':'n'}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/refund/review",
                    "{'version':0,'outcome':'REJECT','reason':'r'}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/refund/record",
                    "{'version':0,'amount':'1.00','refundedOn':'2026-01-01','reference':'R1','note':null}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/customer-messages/follow-up",
                    "{'messages':[{'event':'ORDER_PLACED','channel':'SMS','occurrence':1}]}"),
            onRecord(Role.MODERATOR, "POST /api/staff/orders/{orderId}/guest-password", "{'commandId':%U,"
                    + "'credentialVersion':1,'methods':['CALLBACK'],'outcome':'VERIFIED','note':'n'}"),
            command(Role.MODERATOR, B, "POST /api/staff/guest-orders/search", "{}"),
            route(Role.MODERATOR, "GET /api/staff/delivery-people", 200),
            route(Role.MODERATOR, "GET /api/staff/reports/summary?period=TODAY", 200),
            route(Role.MODERATOR, "GET /api/staff/reports/summary/export?period=TODAY", 200),
            route(Role.MODERATOR, "GET /api/staff/work-queues", 200),
            route(Role.MODERATOR, "GET /api/staff/most-sold", 200),
            // Admin
            typed400(Role.ADMIN, A, "POST /api/admin/users/search", "{}"),
            route(Role.ADMIN, "GET /api/admin/users/{userId}", 404),
            typed400(Role.ADMIN, A, "PUT /api/admin/users/{userId}/roles", "{'role':'MODERATOR','rolesVersion':0}"),
            typed400(Role.ADMIN, B, "POST /api/admin/users/profile-search", "{'username':'x'}"),
            route(Role.ADMIN, "GET /api/admin/users/{userId}/profile", 404),
            route(Role.ADMIN, "GET /api/admin/users/{userId}/account-recovery", 404),
            typed400(Role.ADMIN, A, "POST /api/admin/users/{userId}/account-recovery",
                    "{'commandId':%U,'method':'VIDEO_CALL','outcome':'VERIFIED','password':'wrong-password'}"),
            route(Role.ADMIN, "GET /api/admin/settings/guest-password-email", 200),
            command(Role.ADMIN, B, "PUT /api/admin/settings/guest-password-email", "{'enabled':true}"),
            route(Role.ADMIN, "GET /api/admin/settings/cancellation-cutoff", 200),
            command(Role.ADMIN, B, "PUT /api/admin/settings/cancellation-cutoff", "{'cutoff':'CONFIRMED'}"),
            onRecord(Role.ADMIN, "PUT /api/staff/products/{id}/pricing", "{'sellingPrice':'1.00','version':0}"),
            route(Role.ADMIN, "GET /api/staff/discounts?status=ACTIVE&size=20", 200),
            command(Role.ADMIN, B, "POST /api/staff/discounts",
                    "{'id':%U,'targetType':'PRODUCT','targetId':%U," + DISCOUNT + "}"),
            onRecord(Role.ADMIN, "PUT /api/staff/discounts/{id}", "{" + DISCOUNT + ",'version':0}"),
            onRecord(Role.ADMIN, "POST /api/staff/discounts/{id}/end", VERSION));

    /**
     * Trailing slashes that a security pattern ending in {@code *} matches although no handler does: the minimum role
     * and above get 404. A null role is a public route, 404 for everyone.
     */
    private static final Map<String, Role> SLASH_NOT_FOUND = slashNotFound();

    private final Map<Role, String> tokens = new LinkedHashMap<>();
    private DiscountTestApi api;
    private String csrf;
    private String binding;
    private String guestCookie;
    private Session ended;
    private Session live;
    private String demoted;
    private Map<String, String> before;

    @BeforeAll
    void start() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        for (Role role : Role.values()) tokens.put(role, api.actor(role.name()).token());
        var checkout = new CheckoutApi(api);
        var browser = checkout.guest();
        csrf = browser.csrf();
        binding = browser.binding();

        var order = GuestOrderTrackingIT.placeGuest(checkout,
                List.of(PublicCartQuoteIT.line(checkout.product("19.00"), 1)), GuestOrderTrackingIT.mobile());
        guestCookie = GuestOrderTrackingIT.open(checkout, order.trackingNumber(), order.password());
        assertThat(checkout.trackedOrder(guestCookie).statusCode()).as("the guest cookie is live").isEqualTo(200);

        // Ticket 71: an Admin token that has been used and whose User is then demoted.
        var former = api.actor("ADMIN");
        demoted = former.token();
        assertThat(send("GET", "/api/staff/me", bearer(demoted), null).statusCode()).isEqualTo(200);
        assertThat(api.database().update("UPDATE user_roles SET role = 'CUSTOMER' WHERE user_id = ?", former.userId()))
                .isOne();
        live = signIn(Role.ADMIN);
        ended = signIn(Role.MODERATOR);
        assertThat(send("GET", "/api/staff/me", bearer(ended.token()), null).statusCode()).isEqualTo(200);
        assertThat(send("POST", "/api/auth/logout", refreshCookie(ended), null).statusCode()).isEqualTo(204);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void remember() throws Exception {
        before = api.catalog().tableHashes(List.of());
    }

    @AfterEach
    void nothingWasWritten() throws Exception {
        assertThat(api.catalog().tableHashes(List.of())).as("no request wrote a row").isEqualTo(before);
    }

    @Test
    void everyMappedRouteHasARow() {
        var mapped = new ArrayList<String>();
        var everyMethod = new ArrayList<String>();
        var uploads = new ArrayList<String>();
        api.application().beans(RequestMappingHandlerMapping.class).stream()
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .forEach(info -> info.getPatternValues().forEach(pattern -> {
                    var methods = info.getMethodsCondition().getMethods();
                    if (methods.isEmpty()) everyMethod.add(pattern);
                    methods.forEach(method -> mapped.add(method.name() + " " + pattern));
                    if (info.getConsumesCondition().getConsumableMediaTypes().stream()
                            .anyMatch(type -> type.isCompatibleWith(MediaType.MULTIPART_FORM_DATA))) {
                        methods.forEach(method -> uploads.add(method.name() + " " + pattern));
                    }
                }));
        var rows = ROUTES.stream().map(Route::toString).toList();
        var softly = new SoftAssertions();
        softly.assertThat(rows).as("one row per route").doesNotHaveDuplicates();
        softly.assertThat(mapped).as("handler mappings").containsExactlyInAnyOrderElementsOf(
                rows.stream().filter(row -> !row.contains(" /actuator/")).toList());
        softly.assertThat(everyMethod).as("handlers that answer every method").containsExactly("/error");
        softly.assertThat(uploads).as("routes that take an upload").containsExactlyInAnyOrderElementsOf(
                ROUTES.stream().filter(route -> route.body() == Body.MULTIPART).map(Route::toString).toList());
        softly.assertThat(api.application().bean(WebEndpointsSupplier.class).getEndpoints())
                .as("exposed actuator endpoints").extracting(endpoint -> endpoint.getEndpointId().toString())
                .containsExactlyInAnyOrder("health", "metrics");
        // Tickets 35, 38, 46: there is no separate mobile-change route.
        softly.assertThat(mapped).as("routes").noneMatch(row -> row.contains("mobile"));
        // Tickets 46, 47: the closure routes are the Customer's own request and progress; no route completes a closure.
        softly.assertThat(mapped.stream().filter(row -> row.matches("(?i).*(closure|closed|sweep).*")).toList())
                .as("closure routes")
                .containsExactlyInAnyOrder("GET /api/user/me/closure", "POST /api/user/me/closure");
        softly.assertAll();
    }

    @Test
    void callersWithoutAnActiveSessionGet401() throws Exception {
        // Ticket 71 case a (E2E-12-92): a live refresh cookie with its CSRF token is no Bearer token.
        var callers = List.of(new Caller("no token", Map.of()), new Caller("a malformed token", bearer("not-a-token")),
                new Caller("a logged-out Moderator", bearer(ended.token())),
                new Caller("a guest access cookie", Map.of("Cookie", "MW_GUEST_ORDER=" + guestCookie)),
                new Caller("a live refresh cookie", refreshCookie(live)));
        var softly = new SoftAssertions();
        for (Route route : protectedRoutes()) {
            for (var caller : callers) {
                for (boolean valid : List.of(true, false)) {
                    var response = valid ? valid(route, caller.headers()) : invalid(route, caller.headers());
                    String name = route + " with " + caller.name() + (valid ? "" : ", invalid input");
                    answers(softly, name, response, 401);
                    softly.assertThat(response.headers().allValues("WWW-Authenticate")).as(name)
                            .containsExactly("Bearer");
                    softly.assertThat(response.headers().allValues("Set-Cookie")).as(name).isEmpty();
                }
            }
        }
        softly.assertAll();
    }

    @Test
    void everyRoleBelowTheMinimumGets403() throws Exception {
        var softly = new SoftAssertions();
        for (Route route : protectedRoutes()) {
            for (Role role : Role.values()) {
                if (role.compareTo(route.minimum()) >= 0) continue;
                answers(softly, route + " as " + role, valid(route, bearer(role)), 403);
                answers(softly, route + " as " + role + ", invalid input", invalid(route, bearer(role)), 403);
            }
        }
        // The role is read on every request: the demoted Admin's live token is refused, and nothing is written.
        for (String key : List.of("PUT /api/staff/products/{id}/pricing", "POST /api/staff/catalog-imports",
                "GET /api/staff/products/export", "PUT /api/admin/settings/guest-password-email")) {
            answers(softly, key + " with a demoted token", valid(row(key), bearer(demoted)), 403);
        }
        softly.assertAll();
    }

    @Test
    void theMinimumRoleAndEveryRoleAboveGetIn() throws Exception {
        var softly = new SoftAssertions();
        for (Route route : protectedRoutes()) {
            for (Role role : Role.values()) {
                if (role.compareTo(route.minimum()) < 0) continue;
                String name = route + " as " + role;
                // Account closure is for exactly a Customer: the service refuses staff once the body has parsed.
                if (route.template().equals("/api/user/me/closure") && role != Role.CUSTOMER) {
                    answers(softly, name, valid(route, bearer(role)), 403);
                    continue;
                }
                String body = route.body() == Body.NONE ? null : "[]";
                var response = send(route.method(), fill(route.path()), bearer(role), body);
                if (route.template().equals("/actuator/health")) {
                    softly.assertThat(response.statusCode()).as(name).isIn(200, 503);
                    softly.assertThat(response.body()).as(name).contains("\"components\"");
                } else {
                    answers(softly, name, response, route.status());
                }
                if (route.onUnknownRecord()) {
                    answers(softly, name + " with a valid body", valid(route, bearer(role)), 404);
                }
            }
        }
        var customer = bearer(Role.CUSTOMER);
        answers(softly, "an address removal without its version",
                send("DELETE", fill("/api/user/me/addresses/{id}"), customer, null), 400);
        var unknownMetric = send("GET", "/actuator/metrics/mediwish.no.such.meter", bearer(Role.MODERATOR), null);
        softly.assertThat(unknownMetric.statusCode()).as("an unknown metric").isEqualTo(404);
        softly.assertThat(unknownMetric.body()).as("an unknown metric").doesNotContain("requestId");
        softly.assertAll();
    }

    @Test
    void publicRoutesNeedNoSessionAndCookieCommandsNeedCsrf() throws Exception {
        var softly = new SoftAssertions();
        for (Route route : ROUTES.stream().filter(route -> route.minimum() == null).toList()) {
            // A visitor whose token has expired still sends it: a public route must not reject it.
            for (var visitor : List.of(new Caller("no token", Map.of()),
                    new Caller("an invalid token", bearer("not-a-token")))) {
                var headers = new HashMap<>(visitor.headers());
                if (route.csrf()) headers.putAll(csrfHeaders(route));
                var methods = HEAD_ROUTES.contains(route.template()) ? List.of("GET", "HEAD") : List.of(route.method());
                for (String method : methods) {
                    String name = method + " " + route.template() + " with " + visitor.name();
                    String body = route.body() == Body.NONE ? null : route.status() == 400 ? "[]" : fill(route.sample());
                    var response = send(method, fill(route.path()), headers, body);
                    if (method.equals("HEAD")) {
                        softly.assertThat(response.statusCode()).as(name).isEqualTo(route.status());
                    } else {
                        answers(softly, name, response, route.status());
                    }
                    softly.assertThat(response.headers().allValues("WWW-Authenticate")).as(name).isEmpty();
                }
                if (route.takesJson() && route.status() == 200) {
                    answers(softly, route + " with [] and " + visitor.name(),
                            send(route.method(), route.path(), headers, "[]"), 400);
                }
            }
            if (route.csrf()) {
                var withoutToken = new HashMap<>(csrfHeaders(route));
                withoutToken.remove("X-XSRF-TOKEN");
                answers(softly, route + " without its CSRF token",
                        send(route.method(), route.path(), withoutToken, null), 403);
            }
        }
        for (String path : List.of("/api/checkout/guest-orders", "/api/checkout/guest-orders/password-email")) {
            answers(softly, path + " without the binding cookie",
                    send("POST", path, csrfHeaders(), "[]"), 403);
        }
        answers(softly, "a guest cancellation without the guest cookie",
                send("POST", "/api/guest-orders/current/cancel", csrfHeaders(), "{}"), 401);
        softly.assertAll();
    }

    @Test
    void otherMethodsAndPathShapesAreNotRoutes() throws Exception {
        var shapes = new LinkedHashSet<String>();
        for (Route route : ROUTES) {
            String path = route.template();
            for (String method : METHODS) {
                if (!mapped(method, path)) shapes.add(method + " " + path);
            }
            for (String shape : List.of(path + "/", path + "/x")) {
                if (!mapped(route.method(), shape)) shapes.add(route.method() + " " + shape);
            }
        }
        shapes.removeAll(SLASH_NOT_FOUND.keySet());
        var anonymous = new Caller("no token", Map.of());
        var admin = new Caller("an Admin", bearer(Role.ADMIN));
        var softly = new SoftAssertions();
        for (String shape : shapes) {
            String method = shape.split(" ")[0];
            String path = fill(shape.split(" ")[1]);
            for (var caller : List.of(anonymous, admin)) {
                refused(softly, method, path, caller);
            }
        }
        for (var entry : SLASH_NOT_FOUND.entrySet()) {
            String method = entry.getKey().split(" ")[0];
            String path = fill(entry.getKey().split(" ")[1]);
            Role minimum = entry.getValue();
            var callers = new ArrayList<>(List.of(anonymous));
            for (Role role : Role.values()) callers.add(new Caller(role.name(), bearer(role)));
            for (var caller : callers) {
                int status = 404;
                if (minimum != null && caller == anonymous) status = 401;
                else if (minimum != null && Role.valueOf(caller.name()).compareTo(minimum) < 0) status = 403;
                var response = send(method, path, caller.headers(), null);
                String name = entry.getKey() + " with " + caller.name();
                if (method.equals("HEAD")) softly.assertThat(response.statusCode()).as(name).isEqualTo(status);
                else answers(softly, name, response, status);
            }
        }
        for (String path : TOOLING) {
            for (var caller : List.of(anonymous, admin, new Caller("a Moderator", bearer(Role.MODERATOR)),
                    new Caller("a Customer", bearer(Role.CUSTOMER)))) {
                refused(softly, "GET", path, caller);
            }
        }
        // Shapes the firewall refuses, on the first row of each group of the table.
        var groups = new LinkedHashMap<String, Route>();
        for (Route route : ROUTES) groups.putIfAbsent(route.minimum() + " " + route.csrf(), route);
        for (Route route : groups.values()) {
            String path = fill(route.template());
            for (String shape : List.of(path + "%2F", path + "%00", path + "/../x", path + ";x=1", path + "/%2e%2e")) {
                for (var caller : List.of(anonymous, admin)) {
                    softly.assertThat(raw(route.method(), shape, caller).statusCode())
                            .as("%s %s with %s", route.method(), shape, caller.name()).isEqualTo(400);
                }
            }
        }
        softly.assertAll();
    }

    @Test
    void bodiesAreBoundedAndTyped() throws Exception {
        // The answer to a visitor's valid body; a protected or cookie route is instead refused before its handler.
        var visitors = Map.of("/api/products/search", "200", "/api/cart/quote", "200",
                "/api/auth/register", "409 DUPLICATE_USER", "/api/auth/login", "401 AUTHENTICATION_FAILED",
                "/api/auth/account-recovery/complete", "400 RECOVERY_CODE_INVALID");
        var softly = new SoftAssertions();
        for (Route route : ROUTES.stream().filter(Route::takesJson).toList()) {
            var right = route.minimum() == null ? Map.<String, String>of() : bearer(route.minimum());
            if (route.csrf()) right = csrfHeaders(route);
            if (route.side() == B) {
                for (Role role : new Role[] {null, Role.values()[route.minimum().ordinal() - 1]}) {
                    var headers = role == null ? Map.<String, String>of() : bearer(role);
                    String name = route + " as " + (role == null ? "a visitor" : role);
                    int status = role == null ? 401 : 403;
                    answers(softly, name, valid(route, headers), status);
                    answers(softly, name + ", too large", sized(route, headers, BODY_LIMIT + 1), status);
                }
                answers(softly, route + " as " + route.minimum(),
                        send(route.method(), fill(route.path()), right,
                                route.onUnknownRecord() ? fill(route.sample()) : "[]"),
                        route.onUnknownRecord() ? 404 : 400);
                answers(softly, route + " as " + route.minimum() + ", too large",
                        sized(route, right, BODY_LIMIT + 1), 400);
            } else {
                Map<String, String> early = Map.of();
                int status = 401;
                String code = "AUTHENTICATION_REQUIRED";
                if (route.csrf()) {
                    status = 403;
                    code = "ACCESS_DENIED";
                } else if (route.minimum() == null) {
                    String[] answer = visitors.get(route.template()).split(" ");
                    status = Integer.parseInt(answer[0]);
                    code = answer.length > 1 ? answer[1] : null;
                }
                answers(softly, route + " small", valid(route, early), status, code);
                answers(softly, route + " too large", sized(route, early, BODY_LIMIT + 1), 400);
            }
            mediaType(softly, route, right, "text/plain");
            // Ticket 71 case 34: authorization comes before the media type check.
            if (route.minimum() != null) {
                answers(softly, route + " as text/plain by a visitor", typed(route, Map.of(), "text/plain"), 401);
            }
        }
        // Exactly the limit passes, on each side of authorization.
        var exact = List.of(row("POST /api/products/search"), row("POST /api/staff/orders/{orderId}/confirm"));
        answers(softly, "a search of exactly the limit", sized(exact.get(0), Map.of(), BODY_LIMIT), 200);
        answers(softly, "a confirmation of exactly the limit",
                sized(exact.get(1), bearer(Role.MODERATOR), BODY_LIMIT), 404);
        // Ticket 76: Spring 7.1 cannot parse a repeated parameter, so the size filter passes the body on unbounded;
        // the media type check must then refuse it without reading it.
        var login = row("POST /api/auth/login");
        String padded = fill(login.sample()) + " ".repeat(BODY_LIMIT + 1 - fill(login.sample()).length());
        answers(softly, "a sign-in over the limit with a repeated parameter",
                api.application().send(login.method(), fill(login.path()),
                        Map.of("Content-Type", "application/json; charset=utf-8; charset=utf-8"), padded), 415);
        answers(softly, "an Accept header that cannot be parsed",
                api.application().send("GET", "/api/categories", Map.of("Accept", "text/plain;foo"), null),
                406, "INVALID_REQUEST");
        for (Route route : List.of(row("PUT /api/user/me/cart/lines/{productId}"),
                row("POST /api/staff/orders/{orderId}/confirm"))) {
            mediaType(softly, route, bearer(route.minimum()), null);
            mediaType(softly, route, bearer(route.minimum()), "application/x-www-form-urlencoded");
        }
        for (Route route : ROUTES.stream().filter(route -> route.body() == Body.MULTIPART).toList()) {
            answers(softly, route + " as a visitor", send(route.method(), fill(route.path()), Map.of(), "{}"), 401);
            answers(softly, route + " below the minimum",
                    send(route.method(), fill(route.path()), bearer(Role.DELIVERY_PERSON), "{}"), 403);
            answers(softly, route + " with JSON",
                    send(route.method(), fill(route.path()), bearer(route.minimum()), "{}"), 415);
        }
        softly.assertAll();
    }

    private void mediaType(SoftAssertions softly, Route route, Map<String, String> caller, String type)
            throws Exception {
        answers(softly, route + " as " + (type == null ? "no media type" : type), typed(route, caller, type),
                route.body() == Body.JSON_400 ? 400 : 415, "INVALID_REQUEST");
    }

    /** The sample body under another media type; none when {@code type} is null. */
    private HttpResponse<String> typed(Route route, Map<String, String> caller, String type) throws Exception {
        var headers = new HashMap<>(caller);
        if (type != null) headers.put("Content-Type", type);
        return api.application().send(route.method(), fill(route.path()), headers, fill(route.sample()));
    }

    private List<Route> protectedRoutes() {
        return ROUTES.stream().filter(route -> route.minimum() != null).toList();
    }

    private static Route row(String key) {
        return ROUTES.stream().filter(route -> route.toString().equals(key)).findFirst().orElseThrow();
    }

    /** The row's request as it should be sent: its query and, for a JSON route, its sample body. */
    private HttpResponse<String> valid(Route route, Map<String, String> headers) throws Exception {
        String body = route.takesJson() ? fill(route.sample()) : route.body() == Body.MULTIPART ? "{}" : null;
        return send(route.method(), fill(route.path()), headers, body);
    }

    /** The same route with a query it does not take and the body {@code []}. */
    private HttpResponse<String> invalid(Route route, Map<String, String> headers) throws Exception {
        return send(route.method(), fill(route.template()) + "?x=1", headers, "[]");
    }

    /** The sample body padded with spaces to {@code bytes}. */
    private HttpResponse<String> sized(Route route, Map<String, String> headers, int bytes) throws Exception {
        String body = fill(route.sample());
        return send(route.method(), fill(route.path()), headers, body + " ".repeat(bytes - body.length()));
    }

    private HttpResponse<String> send(String method, String path, Map<String, String> headers, String body)
            throws Exception {
        var sent = new HashMap<>(headers);
        if (body != null) sent.put("Content-Type", "application/json");
        return api.application().send(method, path, sent, body);
    }

    /** A request sent byte for byte: the path is not normalized and no response header is asserted. */
    private HttpResponse<String> raw(String method, String path, Caller caller) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
                    .method(method, HttpRequest.BodyPublishers.noBody());
            caller.headers().forEach(request::setHeader);
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    /**
     * No handler takes this request. A read is 401 and a write 403 without a CSRF token and 401 with one, whoever
     * calls, never 405; under the public images it is always 403.
     */
    private void refused(SoftAssertions softly, String method, String path, Caller caller) throws Exception {
        boolean read = method.equals("GET") || method.equals("HEAD");
        for (boolean withCsrf : read ? List.of(false) : List.of(false, true)) {
            var headers = new HashMap<>(caller.headers());
            if (withCsrf) headers.putAll(csrfHeaders());
            int status = path.startsWith(PUBLIC_IMAGES) || !read && !withCsrf ? 403 : 401;
            var response = send(method, path, headers, null);
            String name = method + " " + path + " with " + caller.name() + (withCsrf ? " and CSRF" : "");
            if (method.equals("HEAD")) softly.assertThat(response.statusCode()).as(name).isEqualTo(status);
            else answers(softly, name, response, status);
        }
    }

    private static void answers(SoftAssertions softly, String name, HttpResponse<String> response, int status) {
        String code = switch (status) {
            case 400, 415 -> "INVALID_REQUEST";
            case 401 -> "AUTHENTICATION_REQUIRED";
            case 403 -> "ACCESS_DENIED";
            case 404 -> "NOT_FOUND";
            default -> null;
        };
        answers(softly, name, response, status, code);
    }

    private static void answers(SoftAssertions softly, String name, HttpResponse<String> response, int status,
                                String code) {
        softly.assertThat(response.statusCode()).as("%s", name).isEqualTo(status);
        if (code != null && response.statusCode() == status) {
            softly.assertThatCode(() -> assertError(response, status, code)).as("%s", name).doesNotThrowAnyException();
        }
    }

    private static boolean mapped(String method, String path) {
        return ROUTES.stream().anyMatch(route -> (method.equals("HEAD") ? HEAD_ROUTES.contains(route.template())
                : route.method().equals(method)) && PathPatternParser.defaultInstance.parse(route.template())
                .matches(PathContainer.parsePath(path)));
    }

    /** A new well-formed value in every {@code {…}} of a path; in a body, new UUIDs and the username in use. */
    private String fill(String text) {
        if (text.startsWith("/")) {
            return VARIABLE.matcher(text).replaceAll(variable -> switch (variable.group()) {
                case "{fileName}" -> UUID.randomUUID() + ".png";
                case "{requiredMetricName}" -> "http.server.requests";
                default -> UUID.randomUUID().toString();
            });
        }
        return Pattern.compile("%U").matcher(text).replaceAll(match -> "'" + UUID.randomUUID() + "'")
                .replace("%T", live.username()).replace('\'', '"');
    }

    private static Map<String, String> bearer(String token) {
        return Map.of("Authorization", "Bearer " + token);
    }

    private Map<String, String> bearer(Role role) {
        return bearer(tokens.get(role));
    }

    private Map<String, String> csrfHeaders() {
        return CheckoutApi.csrfHeaders(csrf, null);
    }

    /** The CSRF pair, plus the binding cookie for guest placement and its password email. */
    private Map<String, String> csrfHeaders(Route route) {
        return CheckoutApi.csrfHeaders(csrf,
                route.template().startsWith("/api/checkout/guest-orders") ? binding : null);
    }

    private Map<String, String> refreshCookie(Session session) {
        return Map.of("Cookie", "MW_REFRESH=" + session.refreshCookie() + "; XSRF-TOKEN=" + csrf,
                "X-XSRF-TOKEN", csrf);
    }

    /** Registers and signs in a User here, not through {@code actor}, because the refresh cookie is needed. */
    private Session signIn(Role role) throws Exception {
        String username = "route_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String password = "Synthetic-route-1";
        var registration = send("POST", "/api/auth/register", Map.of(), "{\"username\":\"" + username
                + "\",\"mobile\":\"016" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000))
                + "\",\"password\":\"" + password + "\"}");
        assertThat(registration.statusCode()).isEqualTo(201);
        assertThat(api.database().update("UPDATE user_roles SET role = ? WHERE user_id = "
                + "(SELECT id FROM users WHERE username = ?)", role.name(), username)).isOne();
        var login = send("POST", "/api/auth/login", Map.of(),
                "{\"identifier\":\"" + username + "\",\"password\":\"" + password + "\"}");
        assertThat(login.statusCode()).isEqualTo(200);
        var cookie = login.headers().allValues("Set-Cookie").stream()
                .filter(value -> value.startsWith("MW_REFRESH=")).findFirst().orElseThrow();
        return new Session(username, (String) json(login).get("accessToken"),
                cookie.substring("MW_REFRESH=".length(), cookie.indexOf(';')));
    }

    private static Map<String, Role> slashNotFound() {
        var slashes = new LinkedHashMap<String, Role>();
        slashes.put("GET /api/products/", null);
        slashes.put("GET " + PUBLIC_IMAGES, null);
        slashes.put("HEAD " + PUBLIC_IMAGES, null);
        for (String route : List.of("PUT /api/user/me/addresses/", "DELETE /api/user/me/addresses/",
                "PUT /api/user/me/cart/lines/", "DELETE /api/user/me/cart/lines/")) {
            slashes.put(route, Role.CUSTOMER);
        }
        for (String route : List.of("GET /api/staff/products/", "PUT /api/staff/products/",
                "PUT /api/staff/categories/", "PUT /api/staff/products/{productId}/images/",
                "DELETE /api/staff/products/{productId}/images/")) {
            slashes.put(route, Role.MODERATOR);
        }
        slashes.put("PUT /api/staff/discounts/", Role.ADMIN);
        slashes.put("GET /api/admin/users/", Role.ADMIN);
        return slashes;
    }

    private static Route open(String route, int status) {
        return of(route, null, false, Body.NONE, Side.UNBOUNDED, status, null, false);
    }

    private static Route open(String route, int status, String sample) {
        return of(route, null, false, Body.JSON, A, status, sample, false);
    }

    private static Route cookie(String route, int status) {
        return of(route, null, true, Body.NONE, Side.UNBOUNDED, status, null, false);
    }

    private static Route cookie(String route, int status, String sample) {
        return of(route, null, true, Body.JSON, A, status, sample, false);
    }

    private static Route route(Role minimum, String route, int status) {
        return of(route, minimum, false, Body.NONE, Side.UNBOUNDED, status, null, false);
    }

    private static Route command(Role minimum, Side side, String route, String sample) {
        return of(route, minimum, false, Body.JSON, side, 400, sample, false);
    }

    /** A command bounded after authorization whose sample body finds no record under a random identifier. */
    private static Route onRecord(Role minimum, String route, String sample) {
        return of(route, minimum, false, Body.JSON, B, 400, sample, true);
    }

    private static Route typed400(Role minimum, Side side, String route, String sample) {
        return of(route, minimum, false, Body.JSON_400, side, 400, sample, false);
    }

    private static Route upload(String route) {
        return of(route, Role.MODERATOR, false, Body.MULTIPART, Side.UNBOUNDED, 415, null, false);
    }

    private static Route of(String route, Role minimum, boolean csrf, Body body, Side side, int status, String sample,
                            boolean onUnknownRecord) {
        String[] parts = route.split(" ");
        return new Route(parts[0], parts[1], minimum, csrf, body, side, status, sample, onUnknownRecord);
    }
}
