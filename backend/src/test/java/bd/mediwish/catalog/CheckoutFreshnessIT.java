package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-5: anything that changes the reviewed total between review and placement is {@code 409
 * CHECKOUT_CHANGED} and writes nothing, and the refused placement id can then succeed. An Order already placed keeps its
 * rows when its Product is later repriced, renamed or deactivated (immutable accepted Order evidence).
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutFreshnessIT {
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

    // IT-5
    @Test
    void aPriceChangeAfterReviewIsRefusedAndTheSameIdThenSucceedsAtTheNewTotal() throws Exception {
        var product = checkout.listed("EQUIPMENT", "30.00", null);
        var lines = List.of(line(product.get("id"), 2));
        var guest = checkout.guest();
        var reviewed = checkout.body(UUID.randomUUID(), lines);

        api.price(checkout.admin(), api.get(checkout.admin(), product.get("id")), "31.00");
        refused(() -> checkout.placeGuest(guest, reviewed));

        var again = withTotal(reviewed, checkout.expectedTotal(lines));
        assertThat(again.get("expectedTotal")).isEqualTo("79.25");
        placed(checkout.placeGuest(guest, again), 201, true);
    }

    // IT-5
    @Test
    void aDiscountStartingOrEndingAfterReviewIsRefused() throws Exception {
        String starting = checkout.product("50.00");
        var guest = checkout.guest();
        var reviewedBeforeStart = checkout.body(UUID.randomUUID(), List.of(line(starting, 1)));
        api.discount(checkout.admin(), "PRODUCT", UUID.fromString(starting), "FLAT", "5.00", TODAY, null);
        refused(() -> checkout.placeGuest(guest, reviewedBeforeStart));

        String ending = checkout.product("60.00");
        var discount = api.discount(checkout.admin(), "PRODUCT", UUID.fromString(ending), "PERCENTAGE", "10", TODAY, null);
        var reviewedWhileActive = checkout.body(UUID.randomUUID(), List.of(line(ending, 1)));
        assertThat(reviewedWhileActive.get("expectedTotal")).isEqualTo("71.25");
        api.end(checkout.admin(), discount);
        refused(() -> checkout.placeGuest(guest, reviewedWhileActive));
        placed(checkout.placeGuest(guest, withTotal(reviewedWhileActive, "77.25")), 201, true);
    }

    // IT-5
    @Test
    void aDeactivatedUnpricedUnknownProductOrATamperedTotalIsRefused() throws Exception {
        var product = checkout.listed("EQUIPMENT", "25.00", null);
        var guest = checkout.guest();
        var lines = List.of(line(product.get("id"), 1));
        var reviewed = checkout.body(UUID.randomUUID(), lines);
        String total = (String) reviewed.get("expectedTotal");

        for (String tampered : List.of(new BigDecimal(total).subtract(new BigDecimal("0.01")).toPlainString(),
                new BigDecimal(total).add(new BigDecimal("0.01")).toPlainString(), "0.00")) {
            refused(() -> checkout.placeGuest(guest, withTotal(reviewed, tampered)));
        }
        api.edit(checkout.admin(), api.get(checkout.admin(), product.get("id")), Map.of("active", false));
        refused(() -> checkout.placeGuest(guest, reviewed));

        var unpriced = draft(api, checkout.admin(), "EQUIPMENT", UUID.fromString((String) product.get("categoryId")),
                Map.of());
        refused(() -> checkout.placeGuest(guest, CheckoutApi.body(UUID.randomUUID(), List.of(line(unpriced.get("id"), 1)),
                CheckoutApi.address(), "17.25")));
        refused(() -> checkout.placeGuest(guest, CheckoutApi.body(UUID.randomUUID(),
                List.of(line(UUID.randomUUID().toString(), 1)), CheckoutApi.address(), "17.25")));
    }

    // IT-5
    @Test
    void anAccountCartChangedInAnotherTabIsRefusedAndKept() throws Exception {
        String a = checkout.product("10.00");
        String b = checkout.product("11.00");
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(a, 2));
        checkout.fillCart(customer, lines);
        var reviewed = checkout.body(UUID.randomUUID(), lines);
        var carts = new AccountCartApi(api);

        checkout.fillCart(customer, List.of(line(a, 3)));                                    // quantity changed
        refused(() -> checkout.placeAccount(customer, reviewed));
        checkout.fillCart(customer, List.of(line(a, 2), line(b, 1)));                        // a line added
        refused(() -> checkout.placeAccount(customer, reviewed));
        assertThat(carts.delete(customer, b).statusCode()).isEqualTo(200);
        assertThat(carts.delete(customer, a).statusCode()).isEqualTo(200);                   // emptied
        refused(() -> checkout.placeAccount(customer, reviewed));
        var before = carts.fingerprint(customer.userId());
        assertThat(before).isEmpty();

        checkout.fillCart(customer, lines);
        placed(checkout.placeAccount(customer, reviewed), 201, false);
    }

    // IT-5: owner of "immutable accepted Order evidence".
    @Test
    void aPlacedOrderKeepsItsRowsWhenItsProductIsRepricedRenamedAndDeactivated() throws Exception {
        var product = checkout.listed("MEDICINE", "45.00", "50.00");
        var lines = List.of(line(product.get("id"), 2));
        String tracking = trackingNumber(placed(checkout.placeGuest(checkout.guest(),
                checkout.body(UUID.randomUUID(), lines)), 201, true));
        var rows = checkout.orderRows(tracking);
        assertThat(rows).hasSize(2);

        var current = api.price(checkout.admin(), api.get(checkout.admin(), product.get("id")), "47.00");
        current = api.edit(checkout.admin(), current, Map.of("name", "Renamed " + PublicCatalogIT.token()));
        api.edit(checkout.admin(), current, Map.of("active", false));

        assertThat(checkout.orderRows(tracking)).isEqualTo(rows);
    }

    /** {@code 409 CHECKOUT_CHANGED}, and not one row written. */
    private void refused(Callable<HttpResponse<String>> placement) throws Exception {
        var before = checkout.fingerprint();
        var response = placement.call();
        assertError(response, 409, "CHECKOUT_CHANGED");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(checkout.fingerprint()).isEqualTo(before);
    }

    private static Map<String, Object> withTotal(Map<String, Object> body, String total) {
        var changed = new LinkedHashMap<>(body);
        changed.put("expectedTotal", total);
        return changed;
    }
}
