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

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.BINDING;
import static bd.mediwish.catalog.CheckoutApi.GUEST_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.csrfHeaders;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-8: authentication, CSRF and binding refusals, bounded bad bodies, every role allowed to shop (S6), and
 * captured logs and error bodies that hold no password, binding, address, Tracking Number or request body. Every
 * response is {@code no-store} ({@code TestApplication} asserts it on each call).
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutSecurityIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        product = checkout.product("13.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-8
    @Test
    void anAccountOrderNeedsACurrentBearerAndEveryRoleMayPlaceOne() throws Exception {
        var lines = List.of(line(product, 1));
        var body = checkout.body(UUID.randomUUID(), lines);
        var rows = checkout.fingerprint();
        var anonymous = api.send("POST", ACCOUNT_ORDERS, (CatalogTestApi.Actor) null, body);
        assertError(anonymous, 401, "AUTHENTICATION_REQUIRED");
        var forged = new CatalogTestApi.Actor(UUID.randomUUID(), "forged", "not-a-token", "CUSTOMER");
        assertError(api.send("POST", ACCOUNT_ORDERS, forged, body), 401, "AUTHENTICATION_REQUIRED");

        // A role change revokes the earlier session: its token can no longer place.
        var revoked = api.actor("CUSTOMER");
        checkout.fillCart(revoked, lines);
        assertThat(api.send("PUT", "/api/admin/users/" + revoked.userId() + "/roles", checkout.admin(),
                Map.of("role", "DELIVERY_PERSON", "rolesVersion", 0)).statusCode()).isEqualTo(200);
        assertError(checkout.placeAccount(revoked, body), 401, "AUTHENTICATION_REQUIRED");
        assertThat(checkout.fingerprint()).isEqualTo(rows);

        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN")) {
            var actor = api.actor(role);
            checkout.fillCart(actor, lines);
            placed(checkout.placeAccount(actor, checkout.body(UUID.randomUUID(), lines)), 201, false);
        }
    }

    // IT-8
    @Test
    void guestCommandsNeedTheCsrfPairAndExactlyOneBindingCookie() throws Exception {
        var guest = checkout.guest();
        var body = encode(checkout.body(UUID.randomUUID(), List.of(line(product, 1))));
        var rows = checkout.fingerprint();
        var json = Map.of("Content-Type", "application/json");

        assertError(api.application().send("POST", BINDING, Map.of(), null), 403, "ACCESS_DENIED");
        assertError(api.application().send("POST", GUEST_ORDERS, with(json, Map.of("Cookie",
                "MW_GUEST_CHECKOUT=" + guest.binding())), body), 403, "ACCESS_DENIED");                 // no CSRF pair
        assertError(api.application().send("POST", GUEST_ORDERS, with(json, Map.of("Cookie", "XSRF-TOKEN="
                + guest.csrf() + "; MW_GUEST_CHECKOUT=" + guest.binding(), "X-XSRF-TOKEN", "other")), body), 403,
                "ACCESS_DENIED");                                                                         // mismatched
        assertError(api.application().send("POST", GUEST_ORDERS, with(json, csrfHeaders(guest.csrf(), null)), body),
                403, "ACCESS_DENIED");                                                                    // no binding
        var duplicate = with(json, csrfHeaders(guest.csrf(), guest.binding()));
        duplicate.put("Cookie", duplicate.get("Cookie") + "; MW_GUEST_CHECKOUT=" + checkout.guest().binding());
        var refused = api.application().send("POST", GUEST_ORDERS, duplicate, body);
        assertError(refused, 403, "ACCESS_DENIED");
        assertOmits(refused, List.of(guest.binding()));
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-8
    @Test
    void oversizedAndMalformedBodiesAreBoundedRefusalsThatEchoNothing() throws Exception {
        var guest = checkout.guest();
        var customer = api.actor("CUSTOMER");
        String m = word();
        var valid = checkout.body(UUID.randomUUID(), List.of(line(product, 1)));
        var rows = checkout.fingerprint();

        // Over 16 KiB: 400 before authentication, CSRF or binding.
        String oversized = encode(valid).replace("\"COD\"", "\"COD\"" + " ".repeat(17 * 1024));
        assertError(api.send("POST", ACCOUNT_ORDERS, (CatalogTestApi.Actor) null, oversized), 400, "INVALID_REQUEST");
        assertError(api.application().send("POST", GUEST_ORDERS, Map.of("Content-Type", "application/json"), oversized),
                400, "INVALID_REQUEST");

        var bad = new ArrayList<String>(List.of("{", "[]", "null", "\"" + m + "\"",
                encode(valid).replace("\"COD\"", "\"" + m + "\""),
                encode(valid).replace("}", ",\"" + m + "\":1}"),
                encode(valid).replace("\"expectedTotal\":\"", "\"expectedTotal\":\"" + m),
                encode(withKey(valid, "price", m)),
                encode(withKey(valid, "userId", customer.userId().toString())),
                "{\"placementId\":" + "[".repeat(2_000) + "\"" + m + "\"" + "]".repeat(2_000) + "}"));
        for (String body : bad) {
            for (var response : List.of(checkout.placeGuest(guest, body), api.send("POST", ACCOUNT_ORDERS, customer, body))) {
                assertError(response, 400, "INVALID_REQUEST");
                assertOmits(response, List.of(m, customer.userId().toString()));
            }
        }
        // A guest never names a saved address.
        var saved = new LinkedHashMap<>(valid);
        saved.remove("address");
        saved.put("savedAddressId", UUID.randomUUID().toString());
        assertError(checkout.placeGuest(guest, saved), 400, "INVALID_REQUEST");
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-8
    @Test
    void placementsLeaveNoPasswordBindingAddressTrackingNumberOrBodyInTheLogs(CapturedOutput output) throws Exception {
        var secrets = new ArrayList<String>();
        var guest = checkout.guest();
        var lines = List.of(line(product, 2));
        var guestBody = checkout.body(UUID.randomUUID(), lines);
        var guestOrder = placed(checkout.placeGuest(guest, guestBody), 201, true);
        placed(checkout.placeGuest(guest, guestBody), 200, false);
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, lines);
        var accountBody = checkout.body(UUID.randomUUID(), lines);
        var accountOrder = placed(checkout.placeAccount(customer, accountBody), 201, false);
        var conflict = new LinkedHashMap<>(accountBody);
        conflict.put("address", CheckoutApi.address());
        assertThat(checkout.placeAccount(customer, conflict).statusCode()).isEqualTo(409);
        assertError(checkout.placeGuest(guest, CheckoutApi.body(UUID.randomUUID(), lines, CheckoutApi.address(),
                "1.00")), 409, "CHECKOUT_CHANGED");

        secrets.add((String) guestOrder.get("guestPassword"));
        secrets.add(((String) guestOrder.get("guestPassword")).replace("-", ""));
        secrets.add(guest.binding());
        secrets.add(trackingNumber(guestOrder));
        secrets.add(trackingNumber(accountOrder));
        for (var body : List.of(guestBody, accountBody, conflict)) {
            secrets.add(body.get("placementId").toString());
            @SuppressWarnings("unchecked")
            var address = (Map<String, Object>) body.get("address");
            for (var value : address.values()) secrets.add((String) value);
        }
        secrets.add(api.database().single("SELECT guest_password_verifier FROM orders WHERE tracking_number = ?",
                String.class, trackingNumber(guestOrder)));

        // Positive control: request logging reached the captured output, so the omission check is meaningful.
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    private static Map<String, String> with(Map<String, String> base, Map<String, String> more) {
        var headers = new HashMap<>(base);
        headers.putAll(more);
        return headers;
    }

    private static Map<String, Object> withKey(Map<String, Object> body, String key, Object value) {
        var changed = new LinkedHashMap<>(body);
        changed.put(key, value);
        return changed;
    }
}
