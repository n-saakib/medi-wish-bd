package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.StaffOrderIT.detail;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 34 IT-34-04 (R1): the staff projection carries no customer profile and is the same for Admin and Moderator
 * (C3); only Moderator and Admin reach the three routes, and a demoted Moderator's session ends (C10); the new routes
 * widen no other Moderator access (C11); the {@code /api/staff/orders} handler inventory is exactly twenty-two routes:
 * Ticket 26's status read, Ticket 34's three, Ticket 45's guest-password command, Ticket 37's approve and reject, Ticket
 * 40's ready and assignment, Ticket 41's retry, returned and failed, Ticket 52's customer-message read and follow-up
 * and Ticket 42's collection record and void, Ticket 38's staff cancel, Ticket 39's revision, Ticket 35's refund
 * review, Ticket 36's refund record and Ticket 43's cancellation request and coordination note, plus Ticket 40's
 * delivery-people read and two delivery routes and Ticket 41's two delivery outcomes (V3), with the customer and guest
 * Order routes exactly the known reads plus Ticket 38's two cancel routes and Ticket 35's two refund-request routes (no
 * customer or guest revision route); reads and confirms leave no Order data in the log (4.6).
 */
@Tag("integration")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class StaffOrderAccessIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountCartApi carts;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        carts = new AccountCartApi(api);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-34-04: C3
    @Test
    void theStaffProjectionCarriesNoCustomerProfileAndIsTheSameForAdmin() throws Exception {
        var customer = notifications.customer(true);
        var saved = CheckoutApi.address();
        saved.put("addressLine", "Saved " + PublicCatalogIT.token());
        var address = new LinkedHashMap<String, Object>();
        address.put("id", UUID.randomUUID());
        address.put("label", "Saved label " + PublicCatalogIT.token());
        address.putAll(saved);
        address.put("isDefault", true);
        assertThat(api.send("POST", OrderHistoryIT.ADDRESSES, customer.actor(), address).statusCode()).isEqualTo(201);
        var order = notifications.accountOrder(customer.actor());
        var other = notifications.accountOrder(customer.actor());
        String id = orderId(order.tracking());

        var secrets = new ArrayList<String>(List.of(customer.actor().userId().toString(), customer.actor().username(),
                customer.email(), (String) address.get("label"), (String) saved.get("addressLine"), other.tracking(),
                orderId(other.tracking())));
        secrets.addAll(api.database().query("SELECT placement_id::text, request_fingerprint FROM orders WHERE id = ?::uuid",
                row -> List.of(row.getString(1), row.getString(2)), id).getFirst());
        if (!customer.mobile().equals(order.mobile())) secrets.add(customer.mobile());

        var read = checkout.staffDetail(moderator, id);
        assertThat(detail(read)).containsEntry("orderType", "ACCOUNT")
                .containsEntry("delivery", object(order.body().get("address")));
        assertOmits(read, secrets);
        assertThat(checkout.staffDetail(admin, id).body()).isEqualTo(read.body());
        var page = checkout.staffQueue(moderator, "");
        queue(page);
        assertOmits(page, List.of(customer.actor().userId().toString(), customer.actor().username(), customer.email()));
        assertThat(checkout.staffQueue(admin, "").body()).isEqualTo(page.body());

        var confirmed = checkout.staffConfirm(admin, id, Map.of("version", 0));
        assertThat(detail(confirmed)).containsEntry("status", "CONFIRMED");
        assertOmits(confirmed, secrets);
        assertThat(checkout.staffDetail(moderator, id).body()).isEqualTo(confirmed.body());
    }

    // IT-34-04: C10
    @Test
    void onlyModeratorAndAdminReachTheRoutesAndADemotedModeratorIsSignedOut() throws Exception {
        String id = orderId(notifications.guestOrder().tracking());
        var rows = checkout.fingerprint();
        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON")) {
            var actor = api.actor(role);
            assertError(checkout.staffQueue(actor, ""), 403, "ACCESS_DENIED");
            assertError(checkout.staffDetail(actor, id), 403, "ACCESS_DENIED");
            assertError(checkout.staffConfirm(actor, id, Map.of("version", 0)), 403, "ACCESS_DENIED");
        }
        assertError(checkout.staffQueue(null, ""), 401, "AUTHENTICATION_REQUIRED");
        assertError(checkout.staffDetail(null, id), 401, "AUTHENTICATION_REQUIRED");
        assertError(checkout.staffConfirm(null, id, Map.of("version", 0)), 401, "AUTHENTICATION_REQUIRED");
        assertThat(checkout.fingerprint()).as("refused confirms write nothing").isEqualTo(rows);

        var account = carts.register("MODERATOR");
        var session = carts.signIn(account);
        assertThat(session.role()).isEqualTo("MODERATOR");
        queue(checkout.staffQueue(session, ""));
        var user = json(api.send("GET", "/api/admin/users/" + account.userId(), admin, null));
        assertThat(api.send("PUT", "/api/admin/users/" + account.userId() + "/roles", admin,
                Map.of("role", "CUSTOMER", "rolesVersion", user.get("rolesVersion"))).statusCode()).isEqualTo(200);
        assertError(checkout.staffQueue(session, ""), 401, "AUTHENTICATION_REQUIRED");
        assertError(checkout.staffConfirm(session, id, Map.of("version", 0)), 401, "AUTHENTICATION_REQUIRED");
        var demoted = carts.signIn(account);
        assertThat(demoted.role()).isEqualTo("CUSTOMER");
        assertError(checkout.staffDetail(demoted, id), 403, "ACCESS_DENIED");
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-34-04: C11
    @Test
    void aModeratorStillCannotPriceDiscountOrAdministerUsers() throws Exception {
        String product = checkout.product("10.00");
        var pricing = new LinkedHashMap<String, Object>();
        pricing.put("sellingPrice", "11.00");
        pricing.put("mrp", null);
        pricing.put("version", api.get(admin, product).get("version"));
        assertError(api.send("PUT", "/api/staff/products/" + product + "/pricing", moderator, pricing), 403,
                "ACCESS_DENIED");
        assertError(api.send("GET", "/api/staff/discounts?status=ACTIVE&size=20", moderator, null), 403,
                "ACCESS_DENIED");
        assertError(api.send("POST", "/api/staff/discounts", moderator, DiscountTestApi.createBody(UUID.randomUUID(),
                "PRODUCT", UUID.fromString(product), "FLAT", "1.00", DiscountTestApi.TODAY, null)), 403,
                "ACCESS_DENIED");
        assertError(api.send("GET", "/api/admin/users/" + moderator.userId(), moderator, null), 403, "ACCESS_DENIED");
        assertError(api.send("POST", "/api/admin/users/search", moderator, Map.of("query", "x")), 403,
                "ACCESS_DENIED");
    }

    // IT-34-04: V3 route inventory, Ticket 37 (two review commands, no line-level, upload or customer review route),
    // Ticket 40 (ready, assignment, the delivery-people read and the two delivery routes; no unassign, no
    // back-to-Confirmed and no staff pickup route), Ticket 41 (retry, returned, staff failed and the assignee's
    // delivered and failed; no staff delivered and no assignee retry or return), Ticket 52 (the customer-message read
    // and its follow-up; no resend), Ticket 42 (collection record and void; no collection edit and no delivery-person
    // collection route), Ticket 38 (the staff cancel), Ticket 39 (the staff revision; no customer or guest revision
    // route, @cross-34-39), Ticket 35 (the staff refund review and the two customer refund requests; no staff-created
    // request, no withdraw, no refund list and no delivery-person refund route), Ticket 36 (the staff refund record; no
    // correction, no delete and no void of a record), Ticket 43 (the staff cancellation request and its coordination
    // note; no customer, guest or delivery-person route, no edit, withdraw or delete, @cross-08-43)
    @Test
    void theStaffOrderRoutesAreExactlyTheTwentyTwoKnownOnes() {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream().filter(path -> path.startsWith(STAFF_ORDERS))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(routes).containsExactlyInAnyOrder("POST " + NotificationTestApi.STATUS, "GET " + STAFF_ORDERS,
                "GET " + STAFF_ORDERS + "/{orderId}", "POST " + STAFF_ORDERS + "/{orderId}/confirm",
                "POST " + STAFF_ORDERS + "/{orderId}/guest-password", "POST " + STAFF_ORDERS + "/{orderId}/approve",
                "POST " + STAFF_ORDERS + "/{orderId}/reject", "POST " + STAFF_ORDERS + "/{orderId}/ready",
                "POST " + STAFF_ORDERS + "/{orderId}/assignment", "POST " + STAFF_ORDERS + "/{orderId}/retry",
                "POST " + STAFF_ORDERS + "/{orderId}/returned", "POST " + STAFF_ORDERS + "/{orderId}/failed",
                "GET " + STAFF_ORDERS + "/{orderId}/customer-messages",
                "POST " + STAFF_ORDERS + "/{orderId}/customer-messages/follow-up",
                "POST " + STAFF_ORDERS + "/{orderId}/collection", "POST " + STAFF_ORDERS + "/{orderId}/collection/void",
                "POST " + STAFF_ORDERS + "/{orderId}/cancel", "POST " + STAFF_ORDERS + "/{orderId}/revise",
                "POST " + STAFF_ORDERS + "/{orderId}/refund/review",
                "POST " + STAFF_ORDERS + "/{orderId}/refund/record",
                "POST " + STAFF_ORDERS + "/{orderId}/cancellation-request",
                "POST " + STAFF_ORDERS + "/{orderId}/cancellation-request/notes");
        Set<String> customer = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()
                        .filter(path -> path.startsWith("/api/user/me/orders") || path.startsWith("/api/guest-orders"))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(customer).as("Ticket 35: one refund-request route each for the account and the guest Order")
                .containsExactlyInAnyOrder("POST /api/user/me/orders", "GET /api/user/me/orders",
                        "GET /api/user/me/orders/{orderId}", "POST /api/user/me/orders/{orderId}/cancel",
                        "POST /api/user/me/orders/{orderId}/refund-request", "POST /api/guest-orders/lookup",
                        "GET /api/guest-orders/current", "DELETE /api/guest-orders/current",
                        "POST /api/guest-orders/current/cancel", "POST /api/guest-orders/current/refund-request");
        Set<String> dispatch = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()
                        .filter(path -> path.startsWith("/api/staff/delivery-people") || path.startsWith("/api/delivery"))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(dispatch).as("Ticket 40: one staff read and the two delivery routes; Ticket 41: two outcomes")
                .containsExactlyInAnyOrder("GET /api/staff/delivery-people", "GET /api/delivery/orders",
                        "POST /api/delivery/orders/{orderId}/pickup", "POST /api/delivery/orders/{orderId}/delivered",
                        "POST /api/delivery/orders/{orderId}/failed");
    }

    // IT-34-04: 4.6
    @Test
    void readsAndConfirmsLeaveNoOrderDataInTheLog(CapturedOutput output) throws Exception {
        var guest = notifications.guestOrder();
        String id = orderId(guest.tracking());
        var shown = detail(checkout.staffDetail(moderator, id));
        queue(checkout.staffQueue(moderator, "?status=PLACED"));
        assertError(checkout.staffQueue(moderator, "?status=" + guest.tracking()), 400, "INVALID_REQUEST");
        assertError(checkout.staffDetail(moderator, guest.tracking()), 404, "NOT_FOUND");
        assertError(checkout.staffConfirm(moderator, id, Map.of("version", 7)), 409, "STALE_UPDATE");
        assertThat(detail(checkout.staffConfirm(moderator, id, Map.of("version", 0)))).containsEntry("status",
                "CONFIRMED");
        assertError(checkout.staffConfirm(moderator, id, Map.of("version", 0)), 409, "STALE_UPDATE");

        var secrets = new ArrayList<String>(List.of(id, guest.tracking()));
        object(shown.get("delivery")).values().forEach(value -> secrets.add((String) value));
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }
}
