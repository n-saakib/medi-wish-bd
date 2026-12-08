package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.GuestPasswordRegenerationIT.command;
import static bd.mediwish.catalog.GuestPasswordRegenerationIT.result;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 45 R1, R2 and the log rule (C10, C11): a Moderator cannot reach a registered account through the guest
 * password route or the Admin recovery routes, no route resets by mobile or in bulk, and the API log after fresh,
 * replayed, not-verified, stale, raced and refused commands holds no password, note, verifier, Tracking Number, Order
 * id or mobile. A demoted Moderator's session ends, and a Customer, Delivery Person or anonymous caller is refused.
 */
@Tag("integration")
@Tag("regression")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestPasswordRegressionIT {
    private static final String ROUTE = "POST /api/staff/orders/{orderId}/guest-password";
    private static final String NOTE = "Caller confirmed the address and the items.";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private String product;

    @BeforeAll
    void start() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-45: C10 (R1)
    @Test
    void aModeratorCannotResetARegisteredAccountThroughAnyRoute() throws Exception {
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        String account = orderId(CheckoutApi.trackingNumber(CheckoutApi.placed(
                checkout.placeAccount(customer, checkout.body(UUID.randomUUID(), lines)), 201, false)));
        var guest = placeGuest(checkout, lines, mobile());
        var userRows = userRows(customer.userId());
        var orders = checkout.fingerprint();
        var audits = audits();

        for (var actor : List.of(moderator, admin)) {
            assertError(checkout.regenerateGuestPassword(actor, account,
                    command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE)), 404, "NOT_FOUND");
            assertError(checkout.regenerateGuestPassword(actor, account,
                    command(UUID.randomUUID(), 1, List.of("ADDRESS"), "NOT_VERIFIED", NOTE)), 404, "NOT_FOUND");
        }
        // The Admin recovery routes stay Admin only.
        assertError(api.send("GET", "/api/admin/users/" + customer.userId() + "/account-recovery", moderator, null),
                403, "ACCESS_DENIED");
        assertError(api.send("POST", "/api/admin/users/" + customer.userId() + "/account-recovery", moderator,
                Map.of("commandId", UUID.randomUUID(), "method", "VIDEO_CALL", "outcome", "VERIFIED")), 403,
                "ACCESS_DENIED");
        assertThat(userRows(customer.userId())).as("the account is untouched").isEqualTo(userRows);
        assertThat(checkout.fingerprint()).isEqualTo(orders);
        assertThat(audits()).isEqualTo(audits);

        // The route takes no mobile and no list of Orders: such bodies are refused and nothing changes.
        String id = orderId(guest.trackingNumber());
        var good = command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE);
        for (String key : List.of("mobile", "mobiles", "orderIds", "trackingNumber", "all")) {
            var body = new LinkedHashMap<>(good);
            body.put(key, key.equals("orderIds") || key.equals("mobiles") ? List.of(id) : guest.trackingNumber());
            assertError(checkout.regenerateGuestPassword(moderator, id, body), 400, "INVALID_REQUEST");
        }
        assertThat(audits()).isEqualTo(audits);
        open(checkout, guest.trackingNumber(), guest.password());
    }

    // IT-45: C10 (R1)
    @Test
    void noRouteResetsByMobileOrInBulk() throws Exception {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()
                        .filter(path -> path.contains("guest") && (path.contains("password") || path.contains("reset")
                                || path.contains("regenerat") || path.contains("recover")))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        // Ticket 32 adds the guest's own send of a just-shown password and the Admin option; neither resets a password.
        assertThat(routes).containsExactlyInAnyOrder(ROUTE, "POST /api/checkout/guest-orders/password-email",
                "GET /api/admin/settings/guest-password-email", "PUT /api/admin/settings/guest-password-email");

        var guest = placeGuest(checkout, List.of(line(product, 1)), mobile());
        var orders = checkout.fingerprint();
        var audits = audits();
        var body = Map.of("mobile", "01711000000", "commandId", UUID.randomUUID(), "outcome", "VERIFIED");
        for (String path : List.of("/api/staff/orders/guest-password", "/api/staff/orders/guest-password/bulk",
                "/api/staff/guest-orders/guest-password", "/api/staff/guest-orders/regenerate",
                "/api/staff/guest-orders/reset", "/api/staff/guest-orders/search/guest-password",
                "/api/guest-orders/regenerate", "/api/guest-orders/lookup/guest-password")) {
            for (var actor : List.of(moderator, admin)) {
                int status = api.send("POST", path, actor, body).statusCode();
                assertThat(status).as(path).isBetween(400, 499);
            }
        }
        assertThat(checkout.fingerprint()).isEqualTo(orders);
        assertThat(audits()).isEqualTo(audits);
        open(checkout, guest.trackingNumber(), guest.password());
    }

    // IT-45: C10 (log rule)
    @Test
    void theApiLogHoldsNoPasswordNoteVerifierTrackingNumberOrderIdOrMobile(CapturedOutput output) throws Exception {
        String note = "Reason " + PublicCatalogIT.token() + " confirmed";
        String shared = mobile();
        var order = placeGuest(checkout, List.of(line(product, 1)), shared);
        String id = orderId(order.trackingNumber());
        var secrets = new ArrayList<String>(List.of(order.password(), order.password().replace("-", ""), note,
                "$argon2id", order.trackingNumber(), id, shared));
        secrets.add(verifier(id));

        var body = command(UUID.randomUUID(), 1, List.of("ADDRESS", "PRODUCTS"), "VERIFIED", note);
        var fresh = result(checkout.regenerateGuestPassword(moderator, id, body));
        secrets.add(fresh.password());
        secrets.add(fresh.password().replace("-", ""));
        secrets.add(verifier(id));
        assertThat(result(checkout.regenerateGuestPassword(moderator, id, body)).replayed()).isTrue();
        assertThat(result(checkout.regenerateGuestPassword(admin, id,
                command(UUID.randomUUID(), 2, List.of("OTHER"), "NOT_VERIFIED", note))).password()).isNull();
        assertError(checkout.regenerateGuestPassword(admin, id,
                command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", note)), 409, "STALE_UPDATE");
        assertError(checkout.regenerateGuestPassword(admin, id, command(UUID.fromString(fresh.commandId()), 2, List.of("ADDRESS"),
                "VERIFIED", note)), 409, "ID_CONFLICT");
        assertError(checkout.regenerateGuestPassword(moderator, UUID.randomUUID(), body), 404, "NOT_FOUND");
        assertError(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.randomUUID(), 0, List.of("ADDRESS"), "VERIFIED", note)), 400, "INVALID_REQUEST");

        // A race: two commands at the version just reached.
        var start = new CountDownLatch(1);
        var answers = new ArrayList<HttpResponse<String>>();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (var actor : List.of(moderator, admin)) {
                futures.add(pool.submit(() -> {
                    assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                    return checkout.regenerateGuestPassword(actor, id,
                            command(UUID.randomUUID(), 2, List.of("CALLBACK"), "VERIFIED", note));
                }));
            }
            start.countDown();
            for (var future : futures) answers.add(future.get(30, TimeUnit.SECONDS));
        }
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        var winner = result(answers.stream().filter(a -> a.statusCode() == 200).findFirst().orElseThrow());
        secrets.add(winner.password());
        secrets.add(winner.password().replace("-", ""));
        secrets.add(verifier(id));

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    // IT-45: C11
    @Test
    void aDemotedModeratorIsSignedOutAndOtherRolesAreRefused() throws Exception {
        var carts = new AccountCartApi(api);
        var first = placeGuest(checkout, List.of(line(product, 1)), mobile());
        var second = placeGuest(checkout, List.of(line(product, 1)), mobile());
        String firstId = orderId(first.trackingNumber());
        String secondId = orderId(second.trackingNumber());

        var account = carts.register("MODERATOR");
        var session = carts.signIn(account);
        assertThat(session.role()).isEqualTo("MODERATOR");
        assertThat(result(checkout.regenerateGuestPassword(session, firstId,
                command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE))).credentialVersion()).isEqualTo(2);

        var rows = checkout.fingerprint();
        var audits = audits();
        var user = json(api.send("GET", "/api/admin/users/" + account.userId(), admin, null));
        assertThat(api.send("PUT", "/api/admin/users/" + account.userId() + "/roles", admin,
                Map.of("role", "CUSTOMER", "rolesVersion", user.get("rolesVersion"))).statusCode()).isEqualTo(200);
        var attempt = command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE);
        assertError(checkout.regenerateGuestPassword(session, secondId, attempt), 401, "AUTHENTICATION_REQUIRED");
        var demoted = carts.signIn(account);
        assertThat(demoted.role()).isEqualTo("CUSTOMER");
        assertError(checkout.regenerateGuestPassword(demoted, secondId, attempt), 403, "ACCESS_DENIED");
        assertThat(checkout.fingerprint()).as("refused commands write nothing").isEqualTo(rows);
        assertThat(audits()).isEqualTo(audits);

        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON")) {
            assertError(checkout.regenerateGuestPassword(api.actor(role), secondId, attempt), 403, "ACCESS_DENIED");
        }
        assertError(checkout.regenerateGuestPassword(null, secondId, attempt), 401, "AUTHENTICATION_REQUIRED");
        assertThat(checkout.fingerprint()).isEqualTo(rows);
        assertThat(audits()).isEqualTo(audits);
        open(checkout, second.trackingNumber(), second.password());
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    private String verifier(String id) throws Exception {
        return api.database().single("SELECT guest_password_verifier FROM orders WHERE id = ?::uuid", String.class, id);
    }

    private List<String> audits() throws Exception {
        return api.database().query("SELECT r::text FROM guest_password_regenerations r ORDER BY r::text",
                row -> row.getString(1));
    }

    private List<String> userRows(UUID userId) throws Exception {
        var rows = new ArrayList<String>(api.database().query("SELECT r::text FROM users r WHERE id = ?",
                row -> row.getString(1), userId));
        rows.addAll(api.database().query("SELECT r::text FROM user_roles r WHERE user_id = ? ORDER BY r::text",
                row -> row.getString(1), userId));
        return rows;
    }
}
