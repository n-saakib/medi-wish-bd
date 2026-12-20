package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.ResourceBundle;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-4: a placement id reused with different details is {@code 409 PLACEMENT_CONFLICT} carrying the first
 * Tracking Number and no password, and writes nothing. The same id in another scope (another binding, another User) is
 * that scope's own placement and never reveals the first Order.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutConflictIT {
    private static final String MESSAGE = ResourceBundle.getBundle("messages", Locale.ROOT).getString("error.PLACEMENT_CONFLICT");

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

    // IT-4
    @Test
    void aGuestPlacementReusedWithOtherDetailsConflictsAndAnotherBindingIsItsOwnScope() throws Exception {
        String a = checkout.product("10.00");
        String b = checkout.product("12.00");
        var guest = checkout.guest();
        var lines = List.of(line(a, 1));
        var first = checkout.body(UUID.randomUUID(), lines);
        String tracking = trackingNumber(placed(checkout.placeGuest(guest, first), 201, true));
        var rows = checkout.fingerprint();

        for (var changed : List.of(change(first, "lines", List.of(line(a, 2)), checkout.expectedTotal(List.of(line(a, 2)))),
                change(first, "lines", List.of(line(b, 1)), checkout.expectedTotal(List.of(line(b, 1)))),
                change(first, "address", CheckoutApi.address(), null))) {
            assertConflict(checkout.placeGuest(guest, changed), tracking);
            assertThat(checkout.fingerprint()).isEqualTo(rows);
        }
        // The unchanged body is still a replay.
        assertThat(trackingNumber(placed(checkout.placeGuest(guest, first), 200, false))).isEqualTo(tracking);

        // Another browser session with the same id and body creates its own Order; its conflicts name its own.
        var other = checkout.guest();
        var own = placed(checkout.placeGuest(other, first), 201, true);
        assertThat(trackingNumber(own)).isNotEqualTo(tracking);
        assertConflict(checkout.placeGuest(other, change(first, "address", CheckoutApi.address(), null)),
                trackingNumber(own));
    }

    // IT-4
    @Test
    void anAccountPlacementReusedWithOtherDetailsConflictsAndAnotherUserIsItsOwnScope() throws Exception {
        String a = checkout.product("20.00");
        var lines = List.of(line(a, 1));
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, lines);
        var first = checkout.body(UUID.randomUUID(), lines);
        String tracking = trackingNumber(placed(checkout.placeAccount(customer, first), 201, false));
        var rows = checkout.fingerprint();

        checkout.fillCart(customer, List.of(line(a, 3)));
        assertConflict(checkout.placeAccount(customer, change(first, "lines", List.of(line(a, 3)),
                checkout.expectedTotal(List.of(line(a, 3))))), tracking);
        assertConflict(checkout.placeAccount(customer, change(first, "address", CheckoutApi.address(), null)), tracking);
        assertThat(checkout.fingerprint()).isEqualTo(rows);
        assertThat(api.database().single("SELECT quantity FROM cart_lines WHERE user_id = ?", Integer.class,
                customer.userId())).as("a conflict leaves the cart").isEqualTo(3);

        // Another User, and a guest, reusing the same id each get their own Order.
        var other = api.actor("MODERATOR");
        checkout.fillCart(other, lines);
        assertThat(trackingNumber(placed(checkout.placeAccount(other, first), 201, false))).isNotEqualTo(tracking);
        assertThat(trackingNumber(placed(checkout.placeGuest(checkout.guest(), first), 201, true)))
                .isNotEqualTo(tracking);
    }

    private static Map<String, Object> change(Map<String, Object> body, String key, Object value, String total) {
        var changed = new LinkedHashMap<>(body);
        changed.put(key, value);
        if (total != null) changed.put("expectedTotal", total);
        return changed;
    }

    /** The conflict envelope: exactly code, message, requestId and the first Tracking Number; no password, no cookie. */
    private static void assertConflict(HttpResponse<String> response, String trackingNumber) {
        assertThat(response.statusCode()).isEqualTo(409);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body).containsOnlyKeys("code", "message", "requestId", "trackingNumber")
                .containsEntry("code", "PLACEMENT_CONFLICT").containsEntry("message", MESSAGE)
                .containsEntry("requestId", response.headers().firstValue("X-Request-ID").orElseThrow())
                .containsEntry("trackingNumber", trackingNumber);
    }
}
