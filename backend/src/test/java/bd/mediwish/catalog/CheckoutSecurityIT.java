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
import static bd.mediwish.catalog.CheckoutApi.GUEST_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.csrfHeaders;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.CheckoutIT.withKey;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-8: binding and CSRF refusals, bounded bad bodies, and captured logs and error bodies that hold no
 * password, binding, address, Tracking Number or request body. Callers, roles and the 16 KiB bound are in
 * {@code RouteAccessIT}; the happy paths and every other refusal are in {@code CheckoutIT}. Every response is
 * {@code no-store} ({@code TestApplication} asserts it on each call).
 */
@Tag("integration")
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

    // IT-8; the missing CSRF token alone is in RouteAccessIT.
    @Test
    @Tag("security")
    void guestCommandsNeedTheCsrfPairAndExactlyOneBindingCookie() throws Exception {
        var guest = checkout.guest();
        String second = checkout.guest().binding();
        var body = encode(checkout.body(UUID.randomUUID(), List.of(line(product, 1))));
        var rows = checkout.fingerprint();
        var json = Map.of("Content-Type", "application/json");

        var mismatched = with(json, Map.of("Cookie", "XSRF-TOKEN=" + guest.csrf() + "; MW_GUEST_CHECKOUT="
                + guest.binding(), "X-XSRF-TOKEN", "other"));
        var unbound = with(json, csrfHeaders(guest.csrf(), null));
        var doubled = with(json, csrfHeaders(guest.csrf(), guest.binding()));
        doubled.put("Cookie", doubled.get("Cookie") + "; MW_GUEST_CHECKOUT=" + second);
        for (var headers : List.of(mismatched, unbound, doubled)) {
            var refused = api.application().send("POST", GUEST_ORDERS, headers, body);
            assertError(refused, 403, "ACCESS_DENIED");
            assertOmits(refused, List.of(guest.binding(), second));
            assertThat(checkout.fingerprint()).isEqualTo(rows);
        }
    }

    // IT-8; more shapes are in CheckoutRequestsTest, the size bound is in RouteAccessIT.
    @Test
    @Tag("security")
    void oversizedAndMalformedBodiesAreBoundedRefusalsThatEchoNothing() throws Exception {
        var guest = checkout.guest();
        var customer = api.actor("CUSTOMER");
        String m = word();
        var valid = checkout.body(UUID.randomUUID(), List.of(line(product, 1)));
        var rows = checkout.fingerprint();

        for (String body : List.of(encode(valid).replace("\"COD\"", "\"" + m + "\""),
                encode(withKey(valid, "userId", customer.userId().toString())),
                encode(valid).replace("\"expectedTotal\":\"", "\"expectedTotal\":\"" + m),
                "{\"placementId\":" + "[".repeat(2_000) + "\"" + m + "\"" + "]".repeat(2_000) + "}")) {
            for (var response : List.of(checkout.placeGuest(guest, body),
                    api.send("POST", ACCOUNT_ORDERS, customer, body))) {
                assertError(response, 400, "INVALID_REQUEST");
                assertOmits(response, List.of(m, customer.userId().toString()));
            }
        }
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-8
    @Test
    @Tag("security")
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
            for (var value : object(body.get("address")).values()) secrets.add((String) value);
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
}
