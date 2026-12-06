package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.GUEST_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-3 (I1): a lost response and an application restart. The same placement replays {@code 200} without a
 * password and writes nothing; after a restart with another Delivery Fee the replay keeps the stored fee and a new
 * Order stores the new one.
 */
@Tag("integration")
@Tag("recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutRecoveryIT {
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

    // IT-3
    @Test
    void aResponseLostAfterCommitReplaysWithoutAPasswordAndWritesNothing() throws Exception {
        var guest = checkout.guest();
        var body = checkout.body(UUID.randomUUID(), List.of(line(checkout.product("11.00"), 1)));
        String placement = body.get("placementId").toString();

        abort(guest, encode(body));
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        while (orders(placement) == 0 && System.nanoTime() < deadline) Thread.sleep(50);
        assertThat(orders(placement)).as("the aborted request still committed its Order").isOne();
        var rows = checkout.fingerprint();

        var replay = placed(checkout.placeGuest(guest, body), 200, false);
        assertThat(trackingNumber(replay)).isEqualTo(api.database().single(
                "SELECT tracking_number FROM orders WHERE placement_id = ?::uuid", String.class, placement));
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-3
    @Test
    void aRestartWithAnotherFeeKeepsStoredOrdersAndPricesNewOnesWithTheNewFee() throws Exception {
        var customer = api.actor("CUSTOMER");
        String product = checkout.product("40.00");
        var lines = List.of(line(product, 2));
        checkout.fillCart(customer, lines);
        var guest = checkout.guest();
        var guestBody = checkout.body(UUID.randomUUID(), lines);
        var accountBody = checkout.body(UUID.randomUUID(), lines);
        var guestOrder = placed(checkout.placeGuest(guest, guestBody), 201, true);
        var accountOrder = placed(checkout.placeAccount(customer, accountBody), 201, false);
        var rows = checkout.fingerprint();

        api.application().restart(Map.of("app.checkout.delivery-fee", "20.00"));
        api.today(TODAY);
        try {
            assertThat(checkout.deliveryFee()).isEqualTo("20.00");
            var guestReplay = placed(checkout.placeGuest(guest, guestBody), 200, false);
            var accountReplay = placed(checkout.placeAccount(customer, accountBody), 200, false);
            assertThat(guestReplay.get("order")).isEqualTo(guestOrder.get("order"));
            assertThat(accountReplay.get("order")).isEqualTo(accountOrder.get("order"));
            assertThat(object(object(guestReplay.get("order")).get("summary"))).containsEntry("deliveryFee", "17.25")
                    .containsEntry("total", "97.25");
            assertThat(checkout.fingerprint()).isEqualTo(rows);

            // A new placement reviewed at the old fee has changed; at the new fee it is stored with the new fee.
            var stale = checkout.placeGuest(guest, CheckoutApi.body(UUID.randomUUID(), lines, CheckoutApi.address(),
                    "97.25"));
            assertError(stale, 409, "CHECKOUT_CHANGED");
            assertThat(checkout.fingerprint()).isEqualTo(rows);
            var fresh = placed(checkout.placeGuest(guest, checkout.body(UUID.randomUUID(), lines)), 201, true);
            assertThat(object(object(fresh.get("order")).get("summary"))).containsEntry("deliveryFee", "20.00")
                    .containsEntry("total", "100.00");
            assertThat(api.database().single("SELECT delivery_fee::text FROM orders WHERE tracking_number = ?",
                    String.class, trackingNumber(fresh))).isEqualTo("20.00");
        } finally {
            api.application().restart(Map.of("app.checkout.delivery-fee", "17.25"));
            api.today(TODAY);
        }
    }

    private long orders(String placement) throws Exception {
        return api.database().single("SELECT count(*) FROM orders WHERE placement_id = ?::uuid", Long.class, placement);
    }

    /** Writes one complete guest placement and closes the connection without reading the answer. */
    private void abort(CheckoutApi.Guest guest, String body) throws Exception {
        var uri = api.application().uri(GUEST_ORDERS);
        byte[] content = body.getBytes(StandardCharsets.UTF_8);
        String head = "POST " + GUEST_ORDERS + " HTTP/1.1\r\nHost: " + uri.getHost() + ":" + uri.getPort()
                + "\r\nContent-Type: application/json\r\nContent-Length: " + content.length
                + "\r\nCookie: XSRF-TOKEN=" + guest.csrf() + "; MW_GUEST_CHECKOUT=" + guest.binding()
                + "\r\nX-XSRF-TOKEN: " + guest.csrf() + "\r\nConnection: close\r\n\r\n";
        try (var socket = new Socket(uri.getHost(), uri.getPort())) {
            var out = socket.getOutputStream();
            out.write(head.getBytes(StandardCharsets.US_ASCII));
            out.write(content);
            out.flush();
        }
    }
}
