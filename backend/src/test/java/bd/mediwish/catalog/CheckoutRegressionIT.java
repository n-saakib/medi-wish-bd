package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.List;
import java.util.UUID;

import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCartQuoteIT.quote;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 R-1: a placement id never expires (400 days later it still replays and creates nothing), a deliberate new id
 * with an identical cart is a second Order, and the guest quote and account cart routes are unchanged by checkout.
 * The pricing calendar is moved, not the auth Clock, so sessions stay valid.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutRegressionIT {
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

    // R-1
    @Test
    void aPlacementStillReplaysFourHundredDaysLaterAndANewIdIsASecondOrder() throws Exception {
        String product = checkout.product("22.00");
        var lines = List.of(line(product, 2));
        var guest = checkout.guest();
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, lines);
        var guestBody = checkout.body(UUID.randomUUID(), lines);
        var accountBody = checkout.body(UUID.randomUUID(), lines);
        var guestOrder = placed(checkout.placeGuest(guest, guestBody), 201, true);
        var accountOrder = placed(checkout.placeAccount(customer, accountBody), 201, false);
        var rows = checkout.fingerprint();
        long orders = checkout.count("orders");
        long events = checkout.count("outbox_events");

        api.today(TODAY.plusDays(400));
        try {
            assertThat(placed(checkout.placeGuest(guest, guestBody), 200, false).get("order"))
                    .isEqualTo(guestOrder.get("order"));
            assertThat(placed(checkout.placeAccount(customer, accountBody), 200, false).get("order"))
                    .isEqualTo(accountOrder.get("order"));
            assertThat(checkout.fingerprint()).isEqualTo(rows);

            // The same cart under a deliberately new id is a second Order in each mode.
            var secondGuest = placed(checkout.placeGuest(guest, checkout.body(UUID.randomUUID(), lines)), 201, true);
            assertThat(trackingNumber(secondGuest)).isNotEqualTo(trackingNumber(guestOrder));
            checkout.fillCart(customer, lines);
            var secondAccount = placed(checkout.placeAccount(customer, checkout.body(UUID.randomUUID(), lines)), 201,
                    false);
            assertThat(trackingNumber(secondAccount)).isNotEqualTo(trackingNumber(accountOrder));
            assertThat(checkout.count("orders")).isEqualTo(orders + 2);
            assertThat(checkout.count("outbox_events")).isEqualTo(events + 2);
        } finally {
            api.today(TODAY);
        }
    }

    // R-1
    @Test
    void theGuestQuoteAndAccountCartRoutesAreUnchangedByCheckout() throws Exception {
        String product = checkout.product("9.00");
        var lines = List.of(line(product, 3));
        var before = quote(api, PublicCartQuoteIT.cart(lines));
        placed(checkout.placeGuest(checkout.guest(), checkout.body(UUID.randomUUID(), lines)), 201, true);
        assertThat(quote(api, PublicCartQuoteIT.cart(lines))).isEqualTo(before);

        var customer = api.actor("CUSTOMER");
        var carts = new AccountCartApi(api);
        checkout.fillCart(customer, lines);
        placed(checkout.placeAccount(customer, checkout.body(UUID.randomUUID(), lines)), 201, false);
        var empty = cart(carts.get(customer));
        assertThat(AccountCartApi.lines(empty)).isEmpty();
        assertThat(empty).containsEntry("accountState", "ACTIVE");
        assertThat(AccountCartApi.lineIds(cart(carts.put(customer, product, 1)))).containsExactly(product);
        assertThat(AccountCartApi.lineIds(cart(carts.delete(customer, product)))).isEmpty();
    }
}
