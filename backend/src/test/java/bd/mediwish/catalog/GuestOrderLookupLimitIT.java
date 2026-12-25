package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.GuestOrderTrackingIT.unknownTrackingNumber;
import static bd.mediwish.catalog.GuestOrderTrackingIT.wrongPassword;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 30 IT-3 (the guest lookup limiter, C5 and C6) and Ticket 78 G1–G3 (the guest placement limiter) through HTTP.
 * Every request comes from 127.0.0.1 and windows live in process memory, so each case restarts the application (fresh
 * state) with only the buckets under test lowered. A new window is covered by the limiter unit tests only.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class GuestOrderLookupLimitIT {
    private static final String PER_CLIENT = "app.guest-orders.lookup-limits.per-client";
    private static final String PER_PAIR = "app.guest-orders.lookup-limits.per-tracking-number-and-client";
    private static final String PLACEMENT_LIMITS = "app.checkout.guest-placement-limits.";
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-3: C5
    @Test
    void theThirdLookupOfOneTrackingNumberIsRefusedEvenWithTheRightPassword() throws Exception {
        limits(1000, 2, 1000, 1000, 1000);
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        var b = placeGuest(checkout, List.of(line(product, 1)), mobile());
        String unknown = unknownTrackingNumber(api.database());

        // Bad shapes are not counted.
        for (int i = 0; i < 3; i++) assertError(checkout.lookupGuest(a.trackingNumber(), "short"), 400, "INVALID_REQUEST");
        assertError(checkout.lookupGuest(a.trackingNumber(), wrongPassword(a.password())), 401, "AUTHENTICATION_FAILED");
        open(checkout, a.trackingNumber(), a.password());
        assertLimited(checkout.lookupGuest(a.trackingNumber(), a.password()));
        assertLimited(checkout.lookupGuest(a.trackingNumber().toLowerCase(Locale.ROOT), a.password()));

        assertError(checkout.lookupGuest(unknown, a.password()), 401, "AUTHENTICATION_FAILED");
        assertError(checkout.lookupGuest(unknown, a.password()), 401, "AUTHENTICATION_FAILED");
        assertLimited(checkout.lookupGuest(unknown, a.password()));

        open(checkout, b.trackingNumber(), b.password());

        var c = placeGuest(checkout, List.of(line(product, 1)), mobile());
        var calls = new ArrayList<Callable<HttpResponse<String>>>();
        for (int i = 0; i < 10; i++) calls.add(() -> checkout.lookupGuest(c.trackingNumber(), c.password()));
        assertThat(atOnce(calls).stream().map(HttpResponse::statusCode).filter(status -> status != 429).toList())
                .containsExactly(204, 204);
    }

    // IT-3: C6
    @Test
    void theFourthLookupFromOneAddressIsRefusedOnAnyTrackingNumber() throws Exception {
        limits(3, 1000, 1000, 1000, 1000);
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        for (int i = 0; i < 3; i++) {
            assertError(checkout.lookupGuest(unknownTrackingNumber(api.database()), a.password()), 401,
                    "AUTHENTICATION_FAILED");
        }
        assertLimited(checkout.lookupGuest(a.trackingNumber(), a.password()));
        assertLimited(checkout.lookupGuest(unknownTrackingNumber(api.database()), a.password()));
    }

    // Ticket 78 G1: AC1, AC2, AC3, AC6
    @Test
    @Tag("sanity")
    @Tag("security")
    void theFourthPlacementFromOneBrowserOrForOneMobileIsRefusedAndTakesNoSlot(CapturedOutput output)
            throws Exception {
        limits(1000, 1000, 3, 3, 1000);
        int logged = output.getAll().length();
        var lines = List.of(line(product, 1));
        String total = checkout.expectedTotal(lines);
        String firstMobile = mobile();
        String secondMobile = mobile();
        var first = checkout.guest();

        // Refused carts, replays, a conflict and an account Order take no slot: of these, only the Order does.
        String wrongTotal = new BigDecimal(total).add(BigDecimal.ONE).toPlainString();
        for (int i = 0; i < 2; i++) {
            assertError(checkout.placeGuest(first, placement(lines, firstMobile, wrongTotal)), 409, "CHECKOUT_CHANGED");
        }
        var order = placement(lines, firstMobile, total);
        placed(checkout.placeGuest(first, order), 201, true);
        for (int i = 0; i < 2; i++) placed(checkout.placeGuest(first, order), 200, false);
        var changed = new LinkedHashMap<>(order);
        changed.put("address", placement(lines, firstMobile, total).get("address"));
        var conflict = checkout.placeGuest(first, changed);
        assertThat(conflict.statusCode()).isEqualTo(409);
        assertThat(json(conflict)).containsEntry("code", "PLACEMENT_CONFLICT");
        placeAccount(lines, firstMobile, total);
        for (int i = 0; i < 2; i++) placed(checkout.placeGuest(first, placement(lines, firstMobile, total)), 201, true);

        var rows = checkout.fingerprint();
        assertLimited(checkout.placeGuest(first, placement(lines, secondMobile, total)));
        var second = checkout.guest();
        assertLimited(checkout.placeGuest(second, placement(lines, firstMobile, total)));
        assertThat(checkout.fingerprint()).isEqualTo(rows);
        placed(checkout.placeGuest(first, order), 200, false);

        // The two refusals took no slot from the second browser or the second mobile.
        for (int i = 0; i < 3; i++) {
            placed(checkout.placeGuest(second, placement(lines, secondMobile, total)), 201, true);
        }

        String since = output.getAll().substring(logged);
        assertThat(since).contains("HTTP response status=429");
        assertOmits("captured output", since,
                List.of(firstMobile, secondMobile, first.binding(), second.binding(), "127.0.0.1"));
    }

    // Ticket 78 G2: AC1, AC3
    @Test
    void theFifthGuestPlacementFromOneAddressIsRefusedWhileAnAccountOrderIsPlaced() throws Exception {
        limits(1000, 1000, 1000, 1000, 4);
        var lines = List.of(line(product, 1));
        String total = checkout.expectedTotal(lines);
        for (int i = 0; i < 4; i++) {
            placed(checkout.placeGuest(checkout.guest(), placement(lines, mobile(), total)), 201, true);
        }
        assertLimited(checkout.placeGuest(checkout.guest(), placement(lines, mobile(), total)));
        placeAccount(lines, mobile(), total);
    }

    // Ticket 78 G3: AC4
    @Test
    void parallelPlacementsForOneMobileCannotPassItsLimit() throws Exception {
        limits(1000, 1000, 3, 3, 1000);
        var lines = List.of(line(product, 1));
        String total = checkout.expectedTotal(lines);
        String shared = mobile();
        long orders = checkout.count("orders");
        var calls = new ArrayList<Callable<HttpResponse<String>>>();
        for (int i = 0; i < 10; i++) {
            var guest = checkout.guest();
            var body = placement(lines, shared, total);
            calls.add(() -> checkout.placeGuest(guest, body));
        }

        var responses = atOnce(calls);

        assertThat(responses).extracting(HttpResponse::statusCode)
                .containsExactlyInAnyOrder(201, 201, 201, 429, 429, 429, 429, 429, 429, 429);
        for (var response : responses) {
            if (response.statusCode() == 429) assertLimited(response);
        }
        assertThat(checkout.count("orders")).isEqualTo(orders + 3);
    }

    /**
     * A fresh application (empty limiters) with these limits; the schema is kept. All five are always set, because a
     * restart keeps earlier changes.
     */
    private void limits(int lookupsPerClient, int lookupsPerTrackingNumberAndClient, int placementsPerMobile,
                        int placementsPerBrowser, int placementsPerClient) {
        api.application().restart(Map.of(
                PER_CLIENT, String.valueOf(lookupsPerClient),
                PER_PAIR, String.valueOf(lookupsPerTrackingNumberAndClient),
                PLACEMENT_LIMITS + "per-mobile", String.valueOf(placementsPerMobile),
                PLACEMENT_LIMITS + "per-browser", String.valueOf(placementsPerBrowser),
                PLACEMENT_LIMITS + "per-client", String.valueOf(placementsPerClient)));
        api.today(TODAY);
    }

    /** A new placement (its own id and address line) for this mobile. */
    private static Map<String, Object> placement(List<Map<String, Object>> lines, String mobile, String total) {
        var address = CheckoutApi.address();
        address.put("mobile", mobile);
        return CheckoutApi.body(UUID.randomUUID(), lines, address, total);
    }

    private void placeAccount(List<Map<String, Object>> lines, String mobile, String total) throws Exception {
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, lines);
        placed(checkout.placeAccount(customer, placement(lines, mobile, total)), 201, false);
    }

    /** Releases every call at once and returns the responses in call order. */
    private static List<HttpResponse<String>> atOnce(List<Callable<HttpResponse<String>>> calls) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(calls.size())) {
            var futures = calls.stream().map(call -> pool.submit(() -> {
                start.await();
                return call.call();
            })).toList();
            start.countDown();
            var responses = new ArrayList<HttpResponse<String>>();
            for (var future : futures) responses.add(future.get());
            return responses;
        }
    }

    private static void assertLimited(HttpResponse<String> response) {
        assertError(response, 429, "TOO_MANY_ATTEMPTS");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(response.headers().allValues("Retry-After")).isEmpty();
    }
}
