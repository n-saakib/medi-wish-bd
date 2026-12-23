package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.security.crypto.password.PasswordEncoder;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.net.Socket;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.GUEST_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.CheckoutApi.withSavedAddress;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.OrderHistoryIT.ADDRESSES;
import static bd.mediwish.catalog.OrderHistoryIT.page;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Account and guest checkout over real HTTP and PostgreSQL (Ticket 25). The stored rows equal the contract and each line
 * snapshot equals the public price route at placement; a refused or failed placement writes nothing and keeps the cart:
 * closing account, foreign saved address, reviewed total or cart that no longer holds, reused placement id, failure at
 * commit. A lost answer, 400 days and a restart
 * with another Delivery Fee replay the stored Order. The account cart checks of Ticket 25 (8.2) and the restart of the
 * cart are here too; guest command refusals, malformed bodies and logs are in {@code CheckoutSecurityIT}.
 */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutIT {
    /** Rows read as JSON keep each NUMERIC's scale. */
    private static final JsonMapper ROWS = JsonMapper.builder()
            .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).build();
    private static final String MESSAGE =
            ResourceBundle.getBundle("messages", Locale.ROOT).getString("error.PLACEMENT_CONFLICT");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private AccountCartApi carts;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        carts = new AccountCartApi(api);
        product = checkout.product("13.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1; Ticket 25 (8.2): placement empties the cart and nothing else.
    @Test
    @Tag("contract")
    @Tag("regression")
    void anAccountOrderStoresItsSnapshotEmptiesTheCartAndWritesOneOutboxRow() throws Exception {
        var medicine = checkout.listed("MEDICINE", "100.00", "120.00");
        String discounted = (String) medicine.get("id");
        var discount = api.discount(checkout.admin(), "PRODUCT", UUID.fromString(discounted), "PERCENTAGE", "10",
                TODAY, null);
        String plain = checkout.product("35.50");
        var customer = api.actor("CUSTOMER");
        cart(carts.merge(customer, UUID.randomUUID(), List.of(line(discounted, 2))));
        cart(carts.put(customer, plain, 1));
        assertThat(saveAddress(customer, UUID.randomUUID(), CheckoutApi.address()).statusCode()).isEqualTo(201);
        var other = api.actor("CUSTOMER");
        cart(carts.put(other, plain, 3));
        var merges = merges(customer.userId());
        assertThat(merges).hasSize(1);
        String addresses = addresses(customer.userId());
        String user = userRow(customer.userId());
        var otherCart = carts.fingerprint(other.userId());
        var lines = List.of(line(discounted, 2), line(plain, 1));
        var discountedPrice = priceRoute(api, discounted);
        var plainPrice = priceRoute(api, plain);
        var body = checkout.body(UUID.randomUUID(), lines);
        assertThat(body.get("expectedTotal")).isEqualTo("232.75");                        // 2 x 90.00 + 35.50 + 17.25

        var answer = placed(checkout.placeAccount(customer, body), 201, false);
        var order = object(answer.get("order"));
        assertThat(object(order.get("summary"))).containsExactlyEntriesOf(ordered("items", "215.50", "saving", "20.00",
                "deliveryFee", "17.25", "total", "232.75"));
        String tracking = trackingNumber(answer);

        var address = object(body.get("address"));
        var row = orderRow(tracking);
        assertThat(row).containsEntry("status", "PLACED").containsEntry("payment_method", "COD")
                .containsEntry("customer_user_id", customer.userId().toString())
                .containsEntry("guest_binding_hash", null).containsEntry("guest_password_verifier", null)
                .containsEntry("placement_id", body.get("placementId").toString())
                .containsEntry("recipient_name", address.get("recipientName")).containsEntry("mobile", address.get("mobile"))
                .containsEntry("address_line", address.get("addressLine")).containsEntry("city", address.get("city"))
                .containsEntry("items_total", "215.50").containsEntry("saving_total", "20.00")
                .containsEntry("delivery_fee", "17.25").containsEntry("original_total", "232.75")
                .containsEntry("priced_on", TODAY.toString());
        assertThat((String) row.get("request_fingerprint")).matches("[0-9a-f]{64}");
        assertThat(OffsetDateTime.parse((String) row.get("placed_at")).toInstant())
                .isEqualTo(Instant.parse((String) order.get("placedAt")));

        var stored = lines(tracking);
        assertThat(stored).hasSize(2);
        assertThat(stored.get(0)).containsExactlyEntriesOf(storedLine(1, discounted, medicine.get("name"),
                medicine.get("genericName"), medicine.get("saleUnit"), 2, "100.00", "120.00",
                (String) discountedPrice.get("price"), (String) discountedPrice.get("saving"),
                (String) discount.get("id"), "PRODUCT", "PERCENTAGE", "10.00", "180.00"));
        assertThat(discountedPrice).containsEntry("price", "90.00").containsEntry("saving", "10.00");
        var equipment = api.get(checkout.admin(), plain);
        assertThat(stored.get(1)).containsExactlyEntriesOf(storedLine(2, plain, equipment.get("name"), null,
                equipment.get("saleUnit"), 1, "35.50", null, (String) plainPrice.get("price"),
                (String) plainPrice.get("saving"), null, null, null, null, "35.50"));

        assertThat(api.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                customer.userId())).isZero();
        assertThat(api.database().query("SELECT event_type || '|' || (created_at = o.placed_at) FROM outbox_events e "
                + "JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?", r -> r.getString(1), tracking))
                .containsExactly("ORDER_PLACED|true");
        assertThat(merges(customer.userId())).as("nothing else of the User: applied merges").isEqualTo(merges);
        assertThat(addresses(customer.userId())).as("nothing else of the User: saved addresses").isEqualTo(addresses);
        assertThat(userRow(customer.userId())).as("nothing else of the User: the User row").isEqualTo(user);
        assertThat(carts.fingerprint(other.userId())).as("another User").isEqualTo(otherCart);
        assertThat(AccountCartApi.lines(cart(carts.get(customer)))).isEmpty();
    }

    // IT-1
    @Test
    @Tag("contract")
    void aGuestOrderStoresOnlyTheBindingHashAndAnArgon2VerifierOfTheShownPassword() throws Exception {
        String plain = checkout.product("12.00");
        var guest = checkout.guest();
        var lines = List.of(line(plain, 3));
        var body = checkout.body(UUID.randomUUID(), lines);

        var answer = placed(checkout.placeGuest(guest, body), 201, true);
        assertThat(object(object(answer.get("order")).get("summary"))).containsExactlyEntriesOf(ordered("items",
                "36.00", "saving", "0.00", "deliveryFee", "17.25", "total", "53.25"));
        String tracking = trackingNumber(answer);
        String password = (String) answer.get("guestPassword");

        var row = orderRow(tracking);
        assertThat(row).containsEntry("customer_user_id", null)
                .containsEntry("guest_binding_hash", sha256(guest.binding()));
        String verifier = (String) row.get("guest_password_verifier");
        assertThat(verifier).startsWith("$argon2id$").doesNotContain(password);
        var encoder = api.application().bean(PasswordEncoder.class);
        assertThat(encoder.matches(password.replace("-", "").toUpperCase(Locale.ROOT), verifier)).isTrue();
        assertThat(encoder.matches(password, verifier)).as("only the canonical form is hashed").isFalse();
        assertThat(lines(tracking)).singleElement().satisfies(stored -> assertThat(stored)
                .containsEntry("generic_name", null).containsEntry("mrp", null).containsEntry("discount_id", null)
                .containsEntry("discount_target_type", null).containsEntry("discount_kind", null)
                .containsEntry("discount_value", null).containsEntry("line_total", "36.00"));
        assertThat(api.database().single("SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", Long.class, tracking)).isOne();
    }

    // IT-7; a guest never names a saved address (IT-1, IT-8).
    @Test
    @Tag("contract")
    void anotherUsersOrAnUnknownAddressIdIsNotFoundAndWritesNothing() throws Exception {
        var owner = api.actor("CUSTOMER");
        UUID foreign = UUID.randomUUID();
        assertThat(saveAddress(owner, foreign, CheckoutApi.address()).statusCode()).isEqualTo(201);
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        var cart = carts.fingerprint(customer.userId());
        var rows = checkout.fingerprint();

        for (UUID id : List.of(foreign, UUID.randomUUID())) {
            var refused = checkout.placeAccount(customer, withSavedAddress(checkout.body(UUID.randomUUID(), lines), id));
            assertError(refused, 404, "NOT_FOUND");
            assertOmits(refused, List.of(id.toString()));
            assertThat(checkout.fingerprint()).isEqualTo(rows);
            assertThat(carts.fingerprint(customer.userId())).isEqualTo(cart);
        }
        var guest = checkout.placeGuest(checkout.guest(),
                withSavedAddress(checkout.body(UUID.randomUUID(), lines), foreign));
        assertError(guest, 400, "INVALID_REQUEST");
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-6; Ticket 33 C9: a closing account still reads its whole history.
    @Test
    @Tag("contract")
    void aClosingAccountIsRefusedANewOrderButReplaysAnEarlierOne() throws Exception {
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        var earlier = checkout.body(UUID.randomUUID(), lines);
        String tracking = trackingNumber(placed(checkout.placeAccount(customer, earlier), 201, false));
        String id = api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class,
                tracking);
        checkout.fillCart(customer, lines);
        var cart = carts.fingerprint(customer.userId());
        var rows = checkout.fingerprint();
        String list = checkout.history(customer, "").body();
        String detail = checkout.detail(customer, id).body();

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

            assertThat(page(checkout.history(customer, ""))).containsEntry("totalItems", 1);
            assertThat(checkout.history(customer, "").body()).as("list during closure").isEqualTo(list);
            assertThat(checkout.detail(customer, id).body()).as("detail during closure").isEqualTo(detail);
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", customer.userId());
        }
    }

    // IT-5
    @Test
    @Tag("contract")
    void aReviewedTotalThatNoLongerHoldsIsRefusedAndTheSameIdThenSucceeds() throws Exception {
        var admin = checkout.admin();
        var guest = checkout.guest();

        var repriced = checkout.listed("EQUIPMENT", "30.00", null);
        var repricedLines = List.of(line(repriced.get("id"), 2));
        var beforeReprice = checkout.body(UUID.randomUUID(), repricedLines);
        api.price(admin, api.get(admin, repriced.get("id")), "31.00");
        refused("price 30 to 31", () -> checkout.placeGuest(guest, beforeReprice));
        var again = withTotal(beforeReprice, checkout.expectedTotal(repricedLines));
        assertThat(again.get("expectedTotal")).isEqualTo("79.25");
        placed(checkout.placeGuest(guest, again), 201, true);

        String starting = checkout.product("50.00");
        var beforeStart = checkout.body(UUID.randomUUID(), List.of(line(starting, 1)));
        api.discount(admin, "PRODUCT", UUID.fromString(starting), "FLAT", "5.00", TODAY, null);
        refused("a Discount starts", () -> checkout.placeGuest(guest, beforeStart));

        String ending = checkout.product("60.00");
        var discount = api.discount(admin, "PRODUCT", UUID.fromString(ending), "PERCENTAGE", "10", TODAY, null);
        var whileActive = checkout.body(UUID.randomUUID(), List.of(line(ending, 1)));
        assertThat(whileActive.get("expectedTotal")).isEqualTo("71.25");
        api.end(admin, discount);
        refused("a Discount ends", () -> checkout.placeGuest(guest, whileActive));
        placed(checkout.placeGuest(guest, withTotal(whileActive, "77.25")), 201, true);

        var listed = checkout.listed("EQUIPMENT", "25.00", null);
        var reviewed = checkout.body(UUID.randomUUID(), List.of(line(listed.get("id"), 1)));
        var total = new BigDecimal((String) reviewed.get("expectedTotal"));
        for (String tampered : List.of(total.subtract(new BigDecimal("0.01")).toPlainString(),
                total.add(new BigDecimal("0.01")).toPlainString(), "0.00")) {
            refused("total " + tampered + " for " + total, () -> checkout.placeGuest(guest, withTotal(reviewed, tampered)));
        }
        api.edit(admin, api.get(admin, listed.get("id")), Map.of("active", false));
        refused("Product deactivated", () -> checkout.placeGuest(guest, reviewed));
        var unpriced = draft(api, admin, "EQUIPMENT", UUID.fromString((String) listed.get("categoryId")), Map.of());
        refused("Product without a price", () -> checkout.placeGuest(guest, CheckoutApi.body(UUID.randomUUID(),
                List.of(line(unpriced.get("id"), 1)), CheckoutApi.address(), "17.25")));
        refused("unknown Product", () -> checkout.placeGuest(guest, CheckoutApi.body(UUID.randomUUID(),
                List.of(line(UUID.randomUUID().toString(), 1)), CheckoutApi.address(), "17.25")));
    }

    // IT-5
    @Test
    @Tag("contract")
    void anAccountCartChangedInAnotherTabIsRefusedAndKept() throws Exception {
        String a = checkout.product("10.00");
        String b = checkout.product("11.00");
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(a, 2));
        checkout.fillCart(customer, lines);
        var reviewed = checkout.body(UUID.randomUUID(), lines);

        checkout.fillCart(customer, List.of(line(a, 3)));
        refusedAndKept("quantity changed", customer, reviewed);
        checkout.fillCart(customer, List.of(line(a, 2), line(b, 1)));
        refusedAndKept("line added", customer, reviewed);
        assertThat(carts.delete(customer, b).statusCode()).isEqualTo(200);
        assertThat(carts.delete(customer, a).statusCode()).isEqualTo(200);
        refusedAndKept("cart emptied", customer, reviewed);
        assertThat(carts.fingerprint(customer.userId())).isEmpty();

        checkout.fillCart(customer, lines);
        placed(checkout.placeAccount(customer, reviewed), 201, false);
    }

    // IT-4
    @Test
    @Tag("contract")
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

    // IT-4; a Moderator shops too (S6).
    @Test
    @Tag("contract")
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

    // IT-3, R-1: a placement id never expires. The pricing calendar moves, not the auth Clock.
    @Test
    @Tag("recovery")
    @Tag("regression")
    void aResponseLostAfterCommitReplaysWithoutAPasswordAndWritesNothing() throws Exception {
        var lines = List.of(line(checkout.product("11.00"), 1));
        var guest = checkout.guest();
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, lines);
        var guestBody = checkout.body(UUID.randomUUID(), lines);
        var accountBody = checkout.body(UUID.randomUUID(), lines);

        abort(GUEST_ORDERS, "Cookie: XSRF-TOKEN=" + guest.csrf() + "; MW_GUEST_CHECKOUT=" + guest.binding()
                + "\r\nX-XSRF-TOKEN: " + guest.csrf(), encode(guestBody));
        abort(ACCOUNT_ORDERS, "Authorization: Bearer " + customer.token(), encode(accountBody));
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        while ((orders(guestBody) == 0 || orders(accountBody) == 0) && System.nanoTime() < deadline) Thread.sleep(50);
        assertThat(orders(guestBody)).as("the aborted guest request still committed its Order").isOne();
        assertThat(orders(accountBody)).as("the aborted account request still committed its Order").isOne();
        var rows = checkout.fingerprint();

        var guestOrder = placed(checkout.placeGuest(guest, guestBody), 200, false);
        var accountOrder = placed(checkout.placeAccount(customer, accountBody), 200, false);
        assertThat(trackingNumber(guestOrder)).isEqualTo(storedTracking(guestBody));
        assertThat(trackingNumber(accountOrder)).isEqualTo(storedTracking(accountBody));
        assertThat(checkout.fingerprint()).isEqualTo(rows);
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

    // IT-3; Rec-2 of the account cart. The slice's one restart.
    @Test
    @Tag("recovery")
    void aRestartWithAnotherFeeKeepsStoredOrdersAndPricesNewOnesWithTheNewFee() throws Exception {
        var customer = api.actor("CUSTOMER");
        String forty = checkout.product("40.00");
        var lines = List.of(line(forty, 2));
        checkout.fillCart(customer, lines);
        var guest = checkout.guest();
        var guestBody = checkout.body(UUID.randomUUID(), lines);
        var accountBody = checkout.body(UUID.randomUUID(), lines);
        var guestOrder = placed(checkout.placeGuest(guest, guestBody), 201, true);
        var accountOrder = placed(checkout.placeAccount(customer, accountBody), 201, false);
        var rows = checkout.fingerprint();

        var shopper = api.actor("CUSTOMER");
        String a = checkout.product("41.00");
        String b = checkout.product("42.00");
        cart(carts.put(shopper, a, 2));
        cart(carts.seen(shopper));
        UUID mergeId = UUID.randomUUID();
        var guestLines = List.of(line(a, 1), line(b, 3), line(UUID.randomUUID().toString(), 1));
        var merged = cart(carts.merge(shopper, mergeId, guestLines));
        var kept = cart(carts.get(shopper));

        api.application().restart(Map.of("app.checkout.delivery-fee", "20.00"));
        api.today(TODAY);
        try {
            assertAll(() -> assertAll("fee", () -> {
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
            }), () -> assertAll("cart and merge", () -> {
                assertThat(cart(carts.get(shopper))).isEqualTo(kept);
                var replay = cart(carts.merge(shopper, mergeId, guestLines));
                var expected = new LinkedHashMap<>(object(merged.get("merge")));
                expected.put("replayed", true);
                assertThat(replay.get("merge")).isEqualTo(expected);
                assertThat(replay.get("cart")).isEqualTo(kept.get("cart"));
                assertThat(carts.merges(shopper.userId())).isOne();
            }));
        } finally {
            api.application().restart(Map.of("app.checkout.delivery-fee", "17.25"));
            api.today(TODAY);
            assertThat(checkout.deliveryFee()).as("the fee is restored for the other tests").isEqualTo("17.25");
        }
    }

    // Ticket 25 (8.2): the cart is emptied in the Order's own transaction. The deferred triggers fail at COMMIT, when the
    // cart is already emptied; the outbox row too must be written by that transaction.
    @Test
    @Tag("recovery")
    @Tag("regression")
    void aFailureAtCommitWritesNothingKeepsTheCartAndTheSameIdThenPlacesOnce() throws Exception {
        var triggers = new NotificationTestApi(checkout);
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 2));
        checkout.fillCart(customer, lines);
        var body = checkout.body(UUID.randomUUID(), lines);
        var cart = carts.fingerprint(customer.userId());
        var rows = checkout.fingerprint();
        long orders = checkout.count("orders");
        long events = checkout.count("outbox_events");

        for (String table : List.of("orders", "outbox_events")) {
            try (var failing = triggers.withFailingTrigger(table)) {
                var refused = checkout.placeAccount(customer, body);
                assertThat(refused.statusCode()).as("failing " + table).isEqualTo(500);
                assertError(refused, 500, "INTERNAL_ERROR");
                assertThat(checkout.fingerprint()).as("failing " + table).isEqualTo(rows);
                assertThat(carts.fingerprint(customer.userId())).as("failing " + table).isEqualTo(cart);
            }
        }
        placed(checkout.placeAccount(customer, body), 201, false);
        assertThat(carts.fingerprint(customer.userId())).isEmpty();
        assertThat(checkout.count("orders")).isEqualTo(orders + 1);
        assertThat(checkout.count("outbox_events")).isEqualTo(events + 1);
    }

    /** {@code 409 CHECKOUT_CHANGED}, no cookie, and not one row written. */
    private void refused(String change, Callable<HttpResponse<String>> placement) throws Exception {
        var before = checkout.fingerprint();
        var response = placement.call();
        assertThat(response.statusCode()).as(change).isEqualTo(409);
        assertError(response, 409, "CHECKOUT_CHANGED");
        assertThat(response.headers().allValues("Set-Cookie")).as(change).isEmpty();
        assertThat(checkout.fingerprint()).as(change).isEqualTo(before);
    }

    private void refusedAndKept(String change, CatalogTestApi.Actor customer, Map<String, Object> reviewed)
            throws Exception {
        var cart = carts.fingerprint(customer.userId());
        refused(change, () -> checkout.placeAccount(customer, reviewed));
        assertThat(carts.fingerprint(customer.userId())).as(change).isEqualTo(cart);
    }

    private static Map<String, Object> withTotal(Map<String, Object> body, String total) {
        return withKey(body, "expectedTotal", total);
    }

    static Map<String, Object> withKey(Map<String, Object> body, String key, Object value) {
        var changed = new LinkedHashMap<>(body);
        changed.put(key, value);
        return changed;
    }

    private static Map<String, Object> change(Map<String, Object> body, String key, Object value, String total) {
        var changed = withKey(body, key, value);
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

    private long orders(Map<String, Object> body) throws Exception {
        return api.database().single("SELECT count(*) FROM orders WHERE placement_id = ?::uuid", Long.class,
                body.get("placementId").toString());
    }

    private String storedTracking(Map<String, Object> body) throws Exception {
        return api.database().single("SELECT tracking_number FROM orders WHERE placement_id = ?::uuid", String.class,
                body.get("placementId").toString());
    }

    /** Writes one complete placement and closes the connection without reading the answer. */
    private void abort(String path, String credentials, String body) throws Exception {
        var uri = api.application().uri(path);
        byte[] content = body.getBytes(StandardCharsets.UTF_8);
        String head = "POST " + path + " HTTP/1.1\r\nHost: " + uri.getHost() + ":" + uri.getPort()
                + "\r\nContent-Type: application/json\r\nContent-Length: " + content.length
                + "\r\n" + credentials + "\r\nConnection: close\r\n\r\n";
        try (var socket = new Socket(uri.getHost(), uri.getPort())) {
            var out = socket.getOutputStream();
            out.write(head.getBytes(StandardCharsets.US_ASCII));
            out.write(content);
            out.flush();
        }
    }

    private HttpResponse<String> saveAddress(CatalogTestApi.Actor actor, UUID id, Map<String, Object> address)
            throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("id", id);
        body.put("label", "Home");
        body.putAll(address);
        body.put("isDefault", false);
        return api.send("POST", ADDRESSES, actor, body);
    }

    private List<String> merges(UUID userId) throws Exception {
        return api.database().query("SELECT merge_id, outcome::text, applied_at FROM cart_merges WHERE user_id = ?",
                row -> row.getString(1) + "|" + row.getString(2) + "|" + row.getString(3), userId);
    }

    private String addresses(UUID userId) throws Exception {
        return api.database().single("SELECT json_agg(s ORDER BY s.id)::text FROM saved_addresses s "
                + "WHERE user_id = ?", String.class, userId);
    }

    private String userRow(UUID userId) throws Exception {
        return api.database().single("SELECT row_to_json(u)::text FROM users u WHERE id = ?", String.class, userId);
    }

    private Map<String, Object> orderRow(String trackingNumber) throws Exception {
        var rows = api.database().query("SELECT row_to_json(o)::text FROM orders o WHERE tracking_number = ?",
                r -> r.getString(1), trackingNumber);
        assertThat(rows).hasSize(1);
        return text(rows.getFirst());
    }

    private List<Map<String, Object>> lines(String trackingNumber) throws Exception {
        var rows = new ArrayList<Map<String, Object>>();
        for (String json : api.database().query("SELECT row_to_json(l)::text FROM order_lines l JOIN orders o "
                + "ON o.id = l.order_id WHERE o.tracking_number = ? ORDER BY l.line_number", r -> r.getString(1),
                trackingNumber)) {
            var row = text(json);
            row.remove("order_id");
            rows.add(row);
        }
        return rows;
    }

    /** A JSON row with every value as text (numbers keep their scale), nulls kept. */
    private static Map<String, Object> text(String json) {
        var tree = ROWS.readTree(json);
        var row = new LinkedHashMap<String, Object>();
        for (var name : tree.propertyNames()) {
            var value = tree.get(name);
            row.put(name, value.isNull() ? null : value.isNumber() ? value.decimalValue().toPlainString()
                    : value.isBoolean() ? value.booleanValue() : value.asString());
        }
        return row;
    }

    private static Map<String, Object> storedLine(int number, String itemId, Object name, Object genericName,
                                            Object saleUnit, int quantity, String sellingPrice, String mrp,
                                            String unitPrice, String unitSaving, String discountId, String targetType,
                                            String kind, String value, String lineTotal) {
        var line = new LinkedHashMap<String, Object>();
        line.put("line_number", Integer.toString(number));
        line.put("item_type", "PRODUCT");
        line.put("item_id", itemId);
        line.put("name", name);
        line.put("generic_name", genericName);
        line.put("sale_unit", saleUnit);
        line.put("require_validation", false);
        line.put("quantity", Integer.toString(quantity));
        line.put("selling_price", sellingPrice);
        line.put("mrp", mrp);
        line.put("unit_price", unitPrice);
        line.put("unit_saving", unitSaving);
        line.put("discount_id", discountId);
        line.put("discount_target_type", targetType);
        line.put("discount_kind", kind);
        line.put("discount_value", value);
        line.put("line_total", lineTotal);
        return line;
    }

    private static Map<String, Object> ordered(Object... keysAndValues) {
        var map = new LinkedHashMap<String, Object>();
        for (int i = 0; i < keysAndValues.length; i += 2) map.put((String) keysAndValues[i], keysAndValues[i + 1]);
        return map;
    }

    private static String sha256(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.US_ASCII)));
    }
}
