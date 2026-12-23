package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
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
import org.springframework.web.servlet.mvc.method.RequestMappingInfoHandlerMapping;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 56 IT-56-02 (AC2, AC3; implementation plan section 5) on real PostgreSQL 18: the one table of every route the
 * server maps, kept in this class, is complete and honest. (a) Every method and path that a
 * {@link RequestMappingInfoHandlerMapping} serves, Actuator included, has one row here, and no row is without a route
 * or twice. (b) One request for each actor class (anonymous, Customer, DeliveryPerson, Moderator, Admin) to one
 * representative route of each access level is answered or refused as the level says, with the bounded envelope and no
 * write; an anonymous request to every non-public row is {@code 401 AUTHENTICATION_REQUIRED}, and a caller one level
 * below the row's level is {@code 403 ACCESS_DENIED}, so a row cannot name a higher level than the server enforces (a
 * server stricter than its row is caught only by the four representative reads at the level).
 * (c) A JSON body over 16 KiB is {@code 400 INVALID_REQUEST} on every row the table marks as limited: before
 * authentication (even anonymous) or after authorization (anonymous {@code 401}, Admin {@code 400}); the planted text is
 * in neither answer nor log and nothing is written. Unknown-field refusal is not a global rule and is not asserted here.
 * Routes with no JSON body or with a multipart body carry the reason instead of a limit.
 */
@Tag("integration")
@Tag("security")
@Tag("contract")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-56-02 release route inventory: access level and body limit of every mapped route (@cross-03-56, @cross-50-56)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReleaseRouteInventoryIT {
    /** The lowest role that may use the route; {@code INTERNAL} routes are refused to every caller. */
    private enum Level { PUBLIC, CUSTOMER, DELIVERY_PERSON, MODERATOR, ADMIN, INTERNAL }

    /**
     * {@code BEFORE_AUTH}: JSON over 16 KiB is refused before authentication. {@code AFTER_AUTH}: refused after
     * authorization. {@code NO_BODY}: the route reads no body. {@code MULTIPART}: a file upload, not JSON, bounded by the
     * multipart limits instead.
     */
    private enum Body { BEFORE_AUTH, AFTER_AUTH, NO_BODY, MULTIPART }

    private record Row(String method, String path, Level level, Body body) {
        String key() { return method + " " + path; }
    }

    private static final int OVERSIZE = 16 * 1024 + 512;
    private static final String PLANT = "ZzPlantedRouteText";

    /** The route table: every method and path the server maps, with the lowest role and the body-limit position. */
    private static final List<Row> TABLE = new ArrayList<>();

    private static void row(String method, String path, Level level, Body body) {
        TABLE.add(new Row(method, path, level, body));
    }

    static {
        // Public: credentials, catalog reads, checkout and guest tracking.
        row("POST", "/api/auth/register", Level.PUBLIC, Body.BEFORE_AUTH);
        row("POST", "/api/auth/login", Level.PUBLIC, Body.BEFORE_AUTH);
        row("GET", "/api/auth/csrf", Level.PUBLIC, Body.NO_BODY);
        row("POST", "/api/auth/refresh", Level.PUBLIC, Body.NO_BODY);
        row("POST", "/api/auth/logout", Level.PUBLIC, Body.NO_BODY);
        row("POST", "/api/auth/account-recovery/complete", Level.PUBLIC, Body.BEFORE_AUTH);
        row("GET", "/api/catalog/version", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/categories", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/categories/{id}/products", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/products/{id}", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/products/{id}/price", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/discounted-products", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/most-sold-products", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/public/product-images/{fileName}", Level.PUBLIC, Body.NO_BODY);
        row("POST", "/api/products/search", Level.PUBLIC, Body.BEFORE_AUTH);
        row("POST", "/api/cart/quote", Level.PUBLIC, Body.BEFORE_AUTH);
        row("GET", "/api/checkout/delivery-fee", Level.PUBLIC, Body.NO_BODY);
        row("GET", "/api/checkout/options", Level.PUBLIC, Body.NO_BODY);
        row("POST", "/api/checkout/guest-binding", Level.PUBLIC, Body.BEFORE_AUTH);
        row("POST", "/api/checkout/guest-orders", Level.PUBLIC, Body.BEFORE_AUTH);
        row("POST", "/api/checkout/guest-orders/password-email", Level.PUBLIC, Body.BEFORE_AUTH);
        row("POST", "/api/guest-orders/lookup", Level.PUBLIC, Body.BEFORE_AUTH);
        row("GET", "/api/guest-orders/current", Level.PUBLIC, Body.NO_BODY);
        row("DELETE", "/api/guest-orders/current", Level.PUBLIC, Body.NO_BODY);
        row("POST", "/api/guest-orders/current/cancel", Level.PUBLIC, Body.BEFORE_AUTH);
        row("POST", "/api/guest-orders/current/refund-request", Level.PUBLIC, Body.BEFORE_AUTH);

        // Any signed-in User: the account's own data.
        row("GET", "/api/user/me", Level.CUSTOMER, Body.NO_BODY);
        row("GET", "/api/user/me/profile", Level.CUSTOMER, Body.NO_BODY);
        row("PUT", "/api/user/me/profile", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("GET", "/api/user/me/addresses", Level.CUSTOMER, Body.NO_BODY);
        row("POST", "/api/user/me/addresses", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("PUT", "/api/user/me/addresses/{id}", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("DELETE", "/api/user/me/addresses/{id}", Level.CUSTOMER, Body.NO_BODY);
        row("GET", "/api/user/me/cart", Level.CUSTOMER, Body.NO_BODY);
        row("PUT", "/api/user/me/cart/lines/{productId}", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("DELETE", "/api/user/me/cart/lines/{productId}", Level.CUSTOMER, Body.NO_BODY);
        row("POST", "/api/user/me/cart/merges", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("PUT", "/api/user/me/cart/seen-prices", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("GET", "/api/user/me/closure", Level.CUSTOMER, Body.NO_BODY);
        row("POST", "/api/user/me/closure", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("POST", "/api/user/me/orders", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("GET", "/api/user/me/orders", Level.CUSTOMER, Body.NO_BODY);
        row("GET", "/api/user/me/orders/{orderId}", Level.CUSTOMER, Body.NO_BODY);
        row("POST", "/api/user/me/orders/{orderId}/cancel", Level.CUSTOMER, Body.BEFORE_AUTH);
        row("POST", "/api/user/me/orders/{orderId}/refund-request", Level.CUSTOMER, Body.BEFORE_AUTH);

        // DeliveryPerson (and the roles above): the assigned deliveries.
        row("GET", "/api/delivery/orders", Level.DELIVERY_PERSON, Body.NO_BODY);
        row("POST", "/api/delivery/orders/{orderId}/pickup", Level.DELIVERY_PERSON, Body.AFTER_AUTH);
        row("POST", "/api/delivery/orders/{orderId}/delivered", Level.DELIVERY_PERSON, Body.AFTER_AUTH);
        row("POST", "/api/delivery/orders/{orderId}/failed", Level.DELIVERY_PERSON, Body.AFTER_AUTH);

        // Moderator (and Admin): the catalog, the Orders and the reads that run the store.
        row("GET", "/api/staff/me", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/categories", Level.MODERATOR, Body.NO_BODY);
        row("POST", "/api/staff/categories", Level.MODERATOR, Body.AFTER_AUTH);
        row("PUT", "/api/staff/categories/{id}", Level.MODERATOR, Body.AFTER_AUTH);
        row("GET", "/api/staff/products", Level.MODERATOR, Body.NO_BODY);
        row("POST", "/api/staff/products", Level.MODERATOR, Body.AFTER_AUTH);
        row("GET", "/api/staff/products/{id}", Level.MODERATOR, Body.NO_BODY);
        row("PUT", "/api/staff/products/{id}", Level.MODERATOR, Body.AFTER_AUTH);
        row("GET", "/api/staff/products/export", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/products/{productId}/images", Level.MODERATOR, Body.NO_BODY);
        row("POST", "/api/staff/products/{productId}/images", Level.MODERATOR, Body.MULTIPART);
        row("PUT", "/api/staff/products/{productId}/images/{imageId}", Level.MODERATOR, Body.AFTER_AUTH);
        row("PUT", "/api/staff/products/{productId}/image-order", Level.MODERATOR, Body.AFTER_AUTH);
        row("DELETE", "/api/staff/products/{productId}/images/{imageId}", Level.MODERATOR, Body.NO_BODY);
        row("POST", "/api/staff/catalog-imports/preview", Level.MODERATOR, Body.MULTIPART);
        row("POST", "/api/staff/catalog-imports", Level.MODERATOR, Body.MULTIPART);
        row("GET", "/api/staff/most-sold", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/work-queues", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/reports/summary", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/reports/summary/export", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/delivery-people", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/api/staff/orders", Level.MODERATOR, Body.NO_BODY);
        row("POST", "/api/staff/orders/notification-status", Level.MODERATOR, Body.BEFORE_AUTH);
        row("GET", "/api/staff/orders/{orderId}", Level.MODERATOR, Body.NO_BODY);
        for (String command : List.of("confirm", "approve", "reject", "cancel", "revise", "cancellation-request",
                "cancellation-request/notes", "ready", "assignment", "retry", "returned", "failed", "collection",
                "collection/void", "refund/review", "refund/record", "guest-password")) {
            row("POST", "/api/staff/orders/{orderId}/" + command, Level.MODERATOR, Body.AFTER_AUTH);
        }
        row("GET", "/api/staff/orders/{orderId}/customer-messages", Level.MODERATOR, Body.NO_BODY);
        row("POST", "/api/staff/orders/{orderId}/customer-messages/follow-up", Level.MODERATOR, Body.AFTER_AUTH);
        row("POST", "/api/staff/guest-orders/search", Level.MODERATOR, Body.AFTER_AUTH);

        // Admin only: users, store settings, pricing and discounts.
        row("PUT", "/api/staff/products/{id}/pricing", Level.ADMIN, Body.AFTER_AUTH);
        row("GET", "/api/staff/discounts", Level.ADMIN, Body.NO_BODY);
        row("POST", "/api/staff/discounts", Level.ADMIN, Body.AFTER_AUTH);
        row("PUT", "/api/staff/discounts/{id}", Level.ADMIN, Body.AFTER_AUTH);
        row("POST", "/api/staff/discounts/{id}/end", Level.ADMIN, Body.AFTER_AUTH);
        row("POST", "/api/admin/users/search", Level.ADMIN, Body.BEFORE_AUTH);
        row("GET", "/api/admin/users/{userId}", Level.ADMIN, Body.NO_BODY);
        row("PUT", "/api/admin/users/{userId}/roles", Level.ADMIN, Body.BEFORE_AUTH);
        row("POST", "/api/admin/users/profile-search", Level.ADMIN, Body.AFTER_AUTH);
        row("GET", "/api/admin/users/{userId}/profile", Level.ADMIN, Body.NO_BODY);
        row("GET", "/api/admin/users/{userId}/account-recovery", Level.ADMIN, Body.NO_BODY);
        row("POST", "/api/admin/users/{userId}/account-recovery", Level.ADMIN, Body.BEFORE_AUTH);
        row("GET", "/api/admin/settings/guest-password-email", Level.ADMIN, Body.NO_BODY);
        row("PUT", "/api/admin/settings/guest-password-email", Level.ADMIN, Body.AFTER_AUTH);
        row("GET", "/api/admin/settings/cancellation-cutoff", Level.ADMIN, Body.NO_BODY);
        row("PUT", "/api/admin/settings/cancellation-cutoff", Level.ADMIN, Body.AFTER_AUTH);

        // The error dispatch is internal: a direct request is refused like any unlisted route.
        row("ANY", "/error", Level.INTERNAL, Body.NO_BODY);

        // Actuator (health and metrics exposed): Admin or Moderator. Under /actuator/health/** only the liveness and
        // readiness probes are public; any other sub-path is refused like an unlisted route.
        row("GET", "/actuator/health", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/actuator/health/**", Level.INTERNAL, Body.NO_BODY);
        row("GET", "/actuator/metrics", Level.MODERATOR, Body.NO_BODY);
        row("GET", "/actuator/metrics/{requiredMetricName}", Level.MODERATOR, Body.NO_BODY);
    }

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private CatalogTestApi.Actor customer;
    private CatalogTestApi.Actor delivery;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private String csrf;

    @BeforeAll
    void start() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        customer = api.actor("CUSTOMER");
        delivery = stack.assignee().session();
        moderator = stack.moderator();
        admin = stack.admin();
        csrf = stack.checkout().csrf();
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

    // IT-56-02a
    @Test
    @DisplayName("IT-56-02a every mapped method and path has one row, and every row has a route")
    void everyMappedRouteHasOneRow() {
        var mapped = mappedRoutes();
        var rows = TABLE.stream().map(Row::key).toList();
        assertThat(rows).as("one row for each route").doesNotHaveDuplicates();
        assertThat(new TreeSet<>(rows)).as("rows against mapped routes (extra = a row without a route, missing = a route without a row)")
                .isEqualTo(new TreeSet<>(mapped));
        assertThat(TABLE).as("every row names its limit or why it has none").allSatisfy(row -> {
            assertThat(row.body()).isNotNull();
            if (row.level() == Level.INTERNAL) assertThat(row.body()).isEqualTo(Body.NO_BODY);
        });
        assertThat(TABLE.stream().filter(row -> row.body() == Body.BEFORE_AUTH || row.body() == Body.AFTER_AUTH)
                .filter(row -> row.method().equals("GET") || row.method().equals("DELETE")).toList())
                .as("a limited row is a command that carries JSON").isEmpty();
    }

    // IT-56-02b
    @Test
    @DisplayName("IT-56-02b each actor class meets its access level; anonymous is 401 and one level below is 403 on every non-public row")
    void accessLevelsAreEnforced() throws Exception {
        var tables = stack.reports().tableHashes();
        var actors = new HashMap<String, CatalogTestApi.Actor>();
        actors.put("CUSTOMER", customer);
        actors.put("DELIVERY_PERSON", delivery);
        actors.put("MODERATOR", moderator);
        actors.put("ADMIN", admin);
        // One representative route for each level: who is let in (a read) and who is refused.
        var representatives = Map.of(
                "/api/user/me/orders", List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"),
                "/api/delivery/orders?status=READY_FOR_DELIVERY", List.of("DELIVERY_PERSON", "MODERATOR", "ADMIN"),
                "/api/staff/orders", List.of("MODERATOR", "ADMIN"),
                "/api/admin/settings/cancellation-cutoff", List.of("ADMIN"));
        for (var route : representatives.entrySet()) {
            assertError(api.send("GET", route.getKey(), (CatalogTestApi.Actor) null, null), 401, "AUTHENTICATION_REQUIRED");
            for (var actor : actors.entrySet()) {
                var response = api.send("GET", route.getKey(), actor.getValue(), null);
                if (route.getValue().contains(actor.getKey())) {
                    assertThat(response.statusCode()).as("%s on %s", actor.getKey(), route.getKey()).isEqualTo(200);
                } else {
                    assertError(response, 403, "ACCESS_DENIED");
                }
            }
        }
        // A refused command writes nothing.
        String order = UUID.randomUUID().toString();
        assertError(api.send("POST", "/api/staff/orders/" + order + "/confirm", customer, "{}"), 403, "ACCESS_DENIED");
        assertError(api.send("PUT", "/api/admin/settings/cancellation-cutoff", moderator, "{}"), 403, "ACCESS_DENIED");

        // Every non-public row: anonymous 401, and the actor one level below 403.
        for (var row : TABLE) {
            if (row.level() == Level.PUBLIC) continue;
            assertError(send(row, null, "{}"), 401, "AUTHENTICATION_REQUIRED");
            var below = switch (row.level()) {
                case DELIVERY_PERSON -> customer;
                case MODERATOR -> delivery;
                case ADMIN -> moderator;
                default -> null;
            };
            if (below != null) assertError(send(row, below, "{}"), 403, "ACCESS_DENIED");
        }
        assertThat(stack.reports().tableHashes()).as("no refused request wrote a row").isEqualTo(tables);
    }

    // IT-56-02c
    @Test
    @DisplayName("IT-56-02c a JSON body over 16 KiB is 400 INVALID_REQUEST on every limited row, before or after authorization")
    void oversizedBodiesAreRefused(CapturedOutput output) throws Exception {
        var tables = stack.reports().tableHashes();
        String oversize = "{\"note\":\"" + PLANT + "x".repeat(OVERSIZE) + "\"}";
        int checked = 0;
        for (var row : TABLE) {
            switch (row.body()) {
                case BEFORE_AUTH -> {
                    var anonymous = send(row, null, oversize);
                    assertError(anonymous, 400, "INVALID_REQUEST");
                    assertThat(anonymous.body()).doesNotContain(PLANT);
                    checked++;
                }
                case AFTER_AUTH -> {
                    assertError(send(row, null, oversize), 401, "AUTHENTICATION_REQUIRED");
                    var signedIn = send(row, admin, oversize);
                    assertError(signedIn, 400, "INVALID_REQUEST");
                    assertThat(signedIn.body()).doesNotContain(PLANT);
                    checked++;
                }
                default -> { }
            }
        }
        assertThat(checked).as("limited rows exercised").isPositive();
        assertThat(stack.reports().tableHashes()).as("no oversized request wrote a row").isEqualTo(tables);
        // Positive control: the log holds the refusals, so "the planted text is not logged" is not true of an empty log.
        assertThat(output.getAll()).as("the log holds the refusals").contains("HTTP response status=400")
                .as("the planted text is not logged").doesNotContain(PLANT);
    }

    // ---- helpers ----

    /** One request to a row's route: the path variables are random ids, a CSRF pair is always sent, a body only for commands. */
    private HttpResponse<String> send(Row row, CatalogTestApi.Actor actor, String body) throws Exception {
        var headers = new HashMap<>(CheckoutApi.csrfHeaders(csrf, null));
        if (actor != null) headers.put("Authorization", "Bearer " + actor.token());
        boolean command = !row.method().equals("GET") && !row.method().equals("DELETE") && !row.method().equals("ANY");
        if (command) headers.put("Content-Type", "application/json");
        String method = row.method().equals("ANY") ? "GET" : row.method();
        return api.application().send(method, concrete(row.path()), headers, command ? body : null);
    }

    private static String concrete(String path) {
        return path.replace("/**", "/x").replaceAll("\\{[a-zA-Z]+}", UUID.randomUUID().toString());
    }

    /** {@code METHOD path} of every mapping of every request-mapping handler mapping (Actuator's included); {@code ANY} when no method. */
    private Set<String> mappedRoutes() {
        var found = new LinkedHashSet<String>();
        var mappings = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingInfoHandlerMapping.class::isInstance)
                .map(RequestMappingInfoHandlerMapping.class::cast).toList();
        assertThat(mappings).as("request-mapping handler mappings").isNotEmpty();
        for (var mapping : mappings) {
            for (var info : mapping.getHandlerMethods().keySet()) {
                var methods = info.getMethodsCondition().getMethods().stream().map(Enum::name).toList();
                for (String path : info.getPatternValues()) {
                    if (methods.isEmpty()) found.add("ANY " + path);
                    else methods.forEach(method -> found.add(method + " " + path));
                }
            }
        }
        return found.stream().collect(Collectors.toCollection(TreeSet::new));
    }
}
