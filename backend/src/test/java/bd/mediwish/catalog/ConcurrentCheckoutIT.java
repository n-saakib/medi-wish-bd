package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-2 (I1): eight parallel identical placements per mode create exactly one Order. One answer is {@code 201},
 * seven are {@code 200} replays of the same Tracking Number; only the {@code 201} carries a guest password, and that
 * password is the one the stored verifier accepts.
 */
@Tag("integration")
@Tag("concurrency")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ConcurrentCheckoutIT {
    private static final int PARALLEL = 8;

    private DiscountTestApi api;
    private CheckoutApi checkout;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-2
    @Test
    void eightParallelGuestPlacementsCreateOneOrderAndOnlyTheWinnerSeesThePassword() throws Exception {
        var guest = checkout.guest();
        var body = checkout.body(UUID.randomUUID(), List.of(line(checkout.product("14.00"), 2)));

        var answers = race(() -> checkout.placeGuest(guest, body));

        var created = answers.stream().filter(response -> response.statusCode() == 201).toList();
        assertThat(created).hasSize(1);
        var winner = placed(created.getFirst(), 201, true);
        String tracking = trackingNumber(winner);
        for (var replay : answers.stream().filter(response -> response.statusCode() != 201).toList()) {
            assertThat(trackingNumber(placed(replay, 200, false))).isEqualTo(tracking);
        }
        assertOneOrder(tracking);
        String verifier = api.database().single("SELECT guest_password_verifier FROM orders WHERE tracking_number = ?",
                String.class, tracking);
        String password = (String) winner.get("guestPassword");
        assertThat(api.application().bean(PasswordEncoder.class)
                .matches(password.replace("-", "").toUpperCase(Locale.ROOT), verifier)).isTrue();
    }

    // IT-2
    @Test
    void eightParallelAccountPlacementsCreateOneOrderAndEmptyTheCartOnce() throws Exception {
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(checkout.product("15.00"), 3));
        checkout.fillCart(customer, lines);
        var body = checkout.body(UUID.randomUUID(), lines);

        var answers = race(() -> checkout.placeAccount(customer, body));

        assertThat(answers).filteredOn(response -> response.statusCode() == 201).hasSize(1);
        String tracking = null;
        for (var answer : answers) {
            String number = trackingNumber(placed(answer, answer.statusCode(), false));
            if (tracking == null) tracking = number;
            assertThat(number).isEqualTo(tracking);
        }
        assertOneOrder(tracking);
        assertThat(api.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                customer.userId())).isZero();
    }

    private void assertOneOrder(String tracking) throws Exception {
        assertThat(api.database().single("SELECT count(*) FROM orders WHERE tracking_number = ?", Long.class, tracking))
                .isOne();
        assertThat(api.database().single("SELECT count(*) FROM orders o WHERE placement_id = (SELECT placement_id FROM "
                + "orders WHERE tracking_number = ?)", Long.class, tracking)).isOne();
        assertThat(api.database().single("SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", Long.class, tracking)).isOne();
    }

    /** Sends the same request from eight threads released together; every answer is returned. */
    private static List<HttpResponse<String>> race(Callable<HttpResponse<String>> request) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(PARALLEL)) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (int i = 0; i < PARALLEL; i++) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return request.call();
                }));
            }
            start.countDown();
            var answers = new ArrayList<HttpResponse<String>>();
            for (var future : futures) answers.add(future.get(60, TimeUnit.SECONDS));
            return answers;
        }
    }
}
