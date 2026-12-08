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
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.GUEST_CURRENT;
import static bd.mediwish.catalog.CheckoutApi.GUEST_LOOKUP;
import static bd.mediwish.catalog.CheckoutApi.accessCookie;
import static bd.mediwish.catalog.CheckoutApi.lookupBody;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.GuestOrderTrackingIT.tracked;
import static bd.mediwish.catalog.GuestOrderTrackingIT.wrongPassword;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 30 IT-2 (R1, security): a placement replay and a placement key retrieve no password, Order or access (C15);
 * bad, non-JSON and oversized lookups are refused uncounted, and the commands need CSRF (C4); the access cookie is not
 * a Bearer token and an access token is not the cookie (C7); other methods and paths are denied (V3); the log holds no
 * Tracking Number, password form, token, verifier or Order id (C14). Every answer is {@code no-store}
 * ({@code TestApplication} asserts it on each call).
 */
@Tag("integration")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderAccessIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        product = checkout.product("15.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-2: C15 (R1)
    @Test
    void aPlacementReplayOrKeyRetrievesNoPasswordOrderOrAccess() throws Exception {
        var guest = checkout.guest();
        var lines = List.of(line(product, 1));
        UUID placementId = UUID.randomUUID();
        var body = checkout.body(placementId, lines);
        var first = placed(checkout.placeGuest(guest, body), 201, true);
        var replay = placed(checkout.placeGuest(guest, body), 200, false);
        assertThat(replay).doesNotContainKey("guestPassword");
        assertThat(trackingNumber(replay)).isEqualTo(trackingNumber(first));

        var withKey = new HashMap<String, Object>();
        withKey.put("trackingNumber", trackingNumber(first));
        withKey.put("password", first.get("guestPassword"));
        withKey.put("placementId", placementId.toString());
        var refused = api.application().send("POST", GUEST_LOOKUP, trackingHeaders(checkout.csrf(), null, true),
                PublicCartQuoteIT.encode(withKey));
        assertError(refused, 400, "INVALID_REQUEST");
        assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
        var keyOnly = api.application().send("POST", GUEST_LOOKUP, trackingHeaders(checkout.csrf(), null, true),
                PublicCartQuoteIT.encode(Map.of("placementId", placementId.toString())));
        assertError(keyOnly, 400, "INVALID_REQUEST");
        // The binding cookie of the placing browser grants nothing on the tracking routes.
        var bound = new HashMap<>(trackingHeaders(null, null, false));
        bound.put("Cookie", "MW_GUEST_CHECKOUT=" + guest.binding());
        assertError(api.application().send("GET", GUEST_CURRENT, bound, null), 401, "AUTHENTICATION_REQUIRED");
    }

    // IT-2: C4
    @Test
    void badNonJsonOversizedAndCsrfLessCommandsAreRefused() throws Exception {
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        String valid = lookupBody(a.trackingNumber(), a.password());
        for (String bad : new String[] {"", "{", "[]", "{}", "null", valid.replace("}", ",\"extra\":\"x\"}"),
                lookupBody("MW-7K3I-92XD", a.password()), lookupBody(a.trackingNumber(), "H4F7-PQ2M-X9Q"),
                lookupBody(a.trackingNumber(), a.password() + "\u00e9")}) {
            var refused = api.application().send("POST", GUEST_LOOKUP, trackingHeaders(checkout.csrf(), null, true), bad);
            assertError(refused, 400, "INVALID_REQUEST");
            assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
        }
        var plain = trackingHeaders(checkout.csrf(), null, false);
        plain.put("Content-Type", "text/plain");
        assertError(api.application().send("POST", GUEST_LOOKUP, plain, valid), 415, "INVALID_REQUEST");
        // A valid lookup padded past 16 KiB would open access without the body limit.
        var oversized = api.application().send("POST", GUEST_LOOKUP, trackingHeaders(checkout.csrf(), null, true),
                valid.replace("}", " ".repeat(16 * 1024) + "}"));
        assertError(oversized, 400, "INVALID_REQUEST");
        assertThat(oversized.headers().allValues("Set-Cookie")).isEmpty();

        var noCsrf = trackingHeaders(null, null, true);
        assertError(api.application().send("POST", GUEST_LOOKUP, noCsrf, valid), 403, "ACCESS_DENIED");
        String cookie = open(checkout, a.trackingNumber(), a.password());
        assertError(api.application().send("DELETE", GUEST_CURRENT, trackingHeaders(null, cookie, false), null), 403,
                "ACCESS_DENIED");
        var wrongToken = trackingHeaders(checkout.csrf(), cookie, false);
        wrongToken.put("X-XSRF-TOKEN", "not-the-token");
        assertError(api.application().send("DELETE", GUEST_CURRENT, wrongToken, null), 403, "ACCESS_DENIED");
        tracked(checkout.trackedOrder(cookie));
    }

    // IT-2: C7, V3
    @Test
    void theAccessCookieIsNotABearerTokenAndAnAccessTokenIsNotTheCookie() throws Exception {
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        String cookie = open(checkout, a.trackingNumber(), a.password());
        assertError(api.send("GET", "/api/user/me/orders", (CatalogTestApi.Actor) null, null), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("GET", "/api/user/me/orders", Map.of("Authorization", "Bearer " + cookie),
                null), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("GET", "/api/user/me", Map.of("Authorization", "Bearer " + cookie), null),
                401, "AUTHENTICATION_REQUIRED");

        var customer = api.actor("CUSTOMER");
        assertError(checkout.trackedOrder(customer.token()), 401, "AUTHENTICATION_REQUIRED");
        var both = trackingHeaders(null, cookie, false);
        both.put("Cookie", both.get("Cookie") + "; MW_GUEST_ORDER=" + cookie);
        assertError(api.application().send("GET", GUEST_CURRENT, both, null), 401, "AUTHENTICATION_REQUIRED");

        for (String path : new String[] {"/api/guest-orders/" + a.trackingNumber(), "/api/guest-orders",
                GUEST_LOOKUP}) {
            assertError(api.application().send("GET", path, trackingHeaders(null, cookie, false), null), 401,
                    "AUTHENTICATION_REQUIRED");
        }
        assertError(api.application().send("PUT", GUEST_CURRENT, trackingHeaders(null, cookie, true), "{}"), 403,
                "ACCESS_DENIED");
        assertError(api.application().send("POST", GUEST_CURRENT, trackingHeaders(checkout.csrf(), cookie, true),
                "{}"), 401, "AUTHENTICATION_REQUIRED");
    }

    // IT-2: C14
    @Test
    void theLogHoldsNoTrackingNumberPasswordTokenVerifierOrOrderId(CapturedOutput output) throws Exception {
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        String cookie = open(checkout, a.trackingNumber(), a.password());
        var shown = tracked(checkout.trackedOrder(cookie));
        assertError(checkout.lookupGuest(a.trackingNumber(), wrongPassword(a.password())), 401,
                "AUTHENTICATION_FAILED");
        assertError(checkout.lookupGuest(a.trackingNumber().toLowerCase(Locale.ROOT), "bad"), 400, "INVALID_REQUEST");
        assertError(checkout.trackedOrder(cookie + "x"), 401, "AUTHENTICATION_REQUIRED");
        assertThat(checkout.endTracking(cookie).statusCode()).isEqualTo(204);
        assertThat(accessCookie(checkout.lookupGuest(a.trackingNumber(), a.password()))).isNotEmpty();

        var secrets = new ArrayList<String>(List.of(a.trackingNumber(), a.trackingNumber().substring(3),
                a.password(), a.password().replace("-", ""), wrongPassword(a.password()), cookie,
                cookie.substring(cookie.lastIndexOf('.') + 1)));
        secrets.add(api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class,
                a.trackingNumber()));
        secrets.add(api.database().single("SELECT guest_password_verifier FROM orders WHERE tracking_number = ?",
                String.class, a.trackingNumber()));
        object(shown.get("delivery")).values().forEach(value -> secrets.add((String) value));
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }
}
