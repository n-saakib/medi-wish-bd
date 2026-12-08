package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.GuestOrderTrackingIT.unknownTrackingNumber;
import static bd.mediwish.catalog.GuestOrderTrackingIT.wrongPassword;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 30 IT-3: the lookup limiter through HTTP (C5, C6). Every request comes from 127.0.0.1 and windows live in
 * process memory, so each case restarts the application (fresh state) with only the bucket under test lowered. Window
 * recovery is covered by {@code GuestLookupLimiterTest} only.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderLookupLimitIT {
    private static final String PER_CLIENT = "app.guest-orders.lookup-limits.per-client";
    private static final String PER_PAIR = "app.guest-orders.lookup-limits.per-tracking-number-and-client";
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
        limits(1000, 2);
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
        var start = new CountDownLatch(1);
        var calls = new ArrayList<Callable<Integer>>();
        for (int i = 0; i < 10; i++) calls.add(() -> {
            start.await();
            return checkout.lookupGuest(c.trackingNumber(), c.password()).statusCode();
        });
        try (var pool = Executors.newFixedThreadPool(10)) {
            var futures = calls.stream().map(pool::submit).toList();
            start.countDown();
            var statuses = new ArrayList<Integer>();
            for (var future : futures) statuses.add(future.get());
            assertThat(statuses.stream().filter(status -> status != 429).toList()).containsExactly(204, 204);
        }
    }

    // IT-3: C6
    @Test
    void theFourthLookupFromOneAddressIsRefusedOnAnyTrackingNumber() throws Exception {
        limits(3, 1000);
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        for (int i = 0; i < 3; i++) {
            assertError(checkout.lookupGuest(unknownTrackingNumber(api.database()), a.password()), 401,
                    "AUTHENTICATION_FAILED");
        }
        assertLimited(checkout.lookupGuest(a.trackingNumber(), a.password()));
        assertLimited(checkout.lookupGuest(unknownTrackingNumber(api.database()), a.password()));
    }

    /** A fresh application (empty limiter) with these limits; the schema is kept. */
    private void limits(int perClient, int perTrackingNumberAndClient) {
        api.application().restart(Map.of(PER_CLIENT, String.valueOf(perClient), PER_PAIR,
                String.valueOf(perTrackingNumberAndClient)));
        api.today(TODAY);
    }

    private static void assertLimited(HttpResponse<String> response) {
        assertError(response, 429, "TOO_MANY_ATTEMPTS");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
    }
}
