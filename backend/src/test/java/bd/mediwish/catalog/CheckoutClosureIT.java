package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.List;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-6 (E5): an account whose closure is requested cannot place a new Order (nothing is written and the cart
 * is kept), but an Order it placed earlier still replays {@code 200}.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutClosureIT {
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

    // IT-6
    @Test
    void aClosingAccountIsRefusedANewOrderButReplaysAnEarlierOne() throws Exception {
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(checkout.product("18.00"), 1));
        checkout.fillCart(customer, lines);
        var earlier = checkout.body(UUID.randomUUID(), lines);
        String tracking = trackingNumber(placed(checkout.placeAccount(customer, earlier), 201, false));
        checkout.fillCart(customer, lines);
        var carts = new AccountCartApi(api);
        var cart = carts.fingerprint(customer.userId());
        var rows = checkout.fingerprint();

        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                customer.userId())).isOne();
        try {
            assertError(checkout.placeAccount(customer, checkout.body(UUID.randomUUID(), lines)), 409,
                    "ACCOUNT_CLOSING");
            assertThat(checkout.fingerprint()).isEqualTo(rows);
            assertThat(carts.fingerprint(customer.userId())).isEqualTo(cart);

            var replay = placed(checkout.placeAccount(customer, earlier), 200, false);
            assertThat(trackingNumber(replay)).isEqualTo(tracking);
            assertThat(checkout.fingerprint()).isEqualTo(rows);
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", customer.userId());
        }
    }
}
