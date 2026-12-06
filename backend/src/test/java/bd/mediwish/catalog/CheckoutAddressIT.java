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
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.CheckoutApi.withSavedAddress;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-7 (Ticket 12 cross-story): an Order copies the owner's saved address as a snapshot, so editing or deleting
 * that address later leaves the Order unchanged; another User's address id is {@code 404}; and saving the address after
 * placement, refused for a full book or an exhausted change limit, never touches the Order.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutAddressIT {
    private static final String ADDRESSES = "/api/user/me/addresses";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        product = checkout.product("16.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-7
    @Test
    void theSavedAddressIsCopiedAndLaterEditsOrDeletesLeaveTheOrderUnchanged() throws Exception {
        var customer = api.actor("CUSTOMER");
        var address = CheckoutApi.address();
        UUID saved = UUID.randomUUID();
        assertThat(create(customer, saved, address).statusCode()).isEqualTo(201);
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);

        String tracking = trackingNumber(placed(checkout.placeAccount(customer,
                withSavedAddress(checkout.body(UUID.randomUUID(), lines), saved)), 201, false));
        assertThat(api.database().single("SELECT recipient_name || '|' || mobile || '|' || address_line || '|' || city "
                + "FROM orders WHERE tracking_number = ?", String.class, tracking)).isEqualTo(address.get("recipientName")
                + "|" + address.get("mobile") + "|" + address.get("addressLine") + "|" + address.get("city"));
        var rows = checkout.orderRows(tracking);

        var edit = new LinkedHashMap<String, Object>(CheckoutApi.address());
        edit.put("label", "Edited");
        edit.put("isDefault", true);
        edit.put("version", 0);
        assertThat(api.send("PUT", ADDRESSES + "/" + saved, customer, edit).statusCode()).isEqualTo(200);
        assertThat(checkout.orderRows(tracking)).isEqualTo(rows);
        assertThat(api.send("DELETE", ADDRESSES + "/" + saved + "?version=1", customer, null).statusCode())
                .isEqualTo(200);
        assertThat(checkout.orderRows(tracking)).isEqualTo(rows);
    }

    // IT-7
    @Test
    void anotherUsersOrAnUnknownAddressIdIsNotFoundAndWritesNothing() throws Exception {
        var owner = api.actor("CUSTOMER");
        UUID foreign = UUID.randomUUID();
        assertThat(create(owner, foreign, CheckoutApi.address()).statusCode()).isEqualTo(201);
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        var carts = new AccountCartApi(api);
        var cart = carts.fingerprint(customer.userId());
        var rows = checkout.fingerprint();

        for (UUID id : List.of(foreign, UUID.randomUUID())) {
            var refused = checkout.placeAccount(customer, withSavedAddress(checkout.body(UUID.randomUUID(), lines), id));
            assertError(refused, 404, "NOT_FOUND");
            assertOmits(refused, List.of(id.toString()));
            assertThat(checkout.fingerprint()).isEqualTo(rows);
            assertThat(carts.fingerprint(customer.userId())).isEqualTo(cart);
        }
    }

    // IT-7: "save this address" runs after the Order commits; its refusals leave the Order as placed.
    @Test
    void savingTheAddressAfterPlacementIsRefusedForAFullBookOrAnExhaustedLimitAndTheOrderIsUnchanged() throws Exception {
        var full = api.actor("CUSTOMER");
        for (int i = 0; i < 3; i++) assertThat(create(full, UUID.randomUUID(), CheckoutApi.address()).statusCode()).isEqualTo(201);
        var limited = api.actor("CUSTOMER");
        for (int i = 0; i < 5; i++) {
            UUID id = UUID.randomUUID();
            assertThat(create(limited, id, CheckoutApi.address()).statusCode()).isEqualTo(201);
            assertThat(api.send("DELETE", ADDRESSES + "/" + id + "?version=0", limited, null).statusCode()).isEqualTo(200);
        }

        for (var refusal : List.of(Map.entry(full, "ADDRESS_BOOK_FULL"), Map.entry(limited, "ADDRESS_CHANGE_LIMIT_REACHED"))) {
            var customer = refusal.getKey();
            var lines = List.of(line(product, 2));
            checkout.fillCart(customer, lines);
            var body = checkout.body(UUID.randomUUID(), lines);
            String tracking = trackingNumber(placed(checkout.placeAccount(customer, body), 201, false));
            var rows = checkout.orderRows(tracking);
            @SuppressWarnings("unchecked")
            var address = (Map<String, Object>) body.get("address");

            assertError(create(customer, UUID.randomUUID(), address), 409, refusal.getValue());
            assertThat(checkout.orderRows(tracking)).isEqualTo(rows);
        }
    }

    private HttpResponse<String> create(CatalogTestApi.Actor actor, UUID id, Map<String, Object> address) throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("id", id);
        body.put("label", "Home");
        body.putAll(address);
        body.put("isDefault", false);
        return api.send("POST", ADDRESSES, actor, body);
    }
}
