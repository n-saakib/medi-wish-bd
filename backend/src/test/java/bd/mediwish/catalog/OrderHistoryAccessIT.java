package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.OrderHistoryIT.detail;
import static bd.mediwish.catalog.OrderHistoryIT.page;
import static bd.mediwish.catalog.OrderHistoryIT.trackingNumbers;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 33 IT-3 (R1): ownership and access regressions of the history reads. Another User's, a guest, an unknown and a
 * malformed Order id answer one identical {@code 404} (C5); a contact change keeps the history and gives none of it to
 * a later holder of the old contact, and revokes the other session (C6, C7); a role change through the Admin route
 * revokes the token and keeps the history (C7, S6); staff read only their own account Orders (C8); reads leave a guest
 * Order untouched; the log and error bodies hold no Order data (C13). Every answer is {@code no-store}
 * ({@code TestApplication} asserts it on each call).
 */
@Tag("integration")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderHistoryAccessIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private AccountCartApi carts;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        carts = new AccountCartApi(api);
        product = checkout.product("19.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-3: C5, guest credentials independent
    @Test
    void anotherUsersAGuestAnUnknownAndAMalformedIdAnswerTheSameNotFound() throws Exception {
        var owner = api.actor("CUSTOMER");
        var other = api.actor("CUSTOMER");
        String own = orderId(place(owner));
        String foreign = orderId(place(other));
        String guestTracking = placeGuest();
        String guest = orderId(guestTracking);
        var guestRows = checkout.orderRows(guestTracking);

        var bodies = new ArrayList<String>();
        for (String id : List.of(foreign, guest, UUID.randomUUID().toString(), "not-a-uuid", own.toUpperCase())) {
            var refused = checkout.detail(owner, id);
            assertError(refused, 404, "NOT_FOUND");
            assertOmits(refused, List.of(id, foreign, guest, guestTracking));
            bodies.add(refused.body().replace(refused.headers().firstValue("X-Request-ID").orElseThrow(), ""));
        }
        assertThat(bodies).containsOnly(bodies.getFirst());
        assertThat(detail(checkout.detail(owner, own))).containsEntry("id", own);
        var named = checkout.history(owner, "?userId=" + other.userId());
        assertError(named, 400, "INVALID_REQUEST");
        assertOmits(named, List.of(other.userId().toString()));
        assertThat(checkout.orderRows(guestTracking)).isEqualTo(guestRows);
    }

    // IT-3: C6, C7 (revoked session, role change), S6
    @Test
    void contactAndRoleChangesKeepTheHistoryAndGiveNoneOfItToTheOldContact() throws Exception {
        String oldMobile = mobile();
        String oldEmail = "access." + token() + "@example.test";
        var account = carts.register("CUSTOMER", oldMobile, oldEmail);
        var saving = carts.signIn(account);
        var otherSession = carts.signIn(account);
        place(saving);
        place(saving);
        String history = checkout.history(saving, "").body();
        assertThat(checkout.history(otherSession, "").body()).isEqualTo(history);

        var profile = json(api.send("GET", "/api/user/me/profile", saving, null));
        var change = new LinkedHashMap<String, Object>();
        change.put("fullName", "History Owner");
        change.put("email", "changed." + token() + "@example.test");
        change.put("mobile", mobile());
        change.put("dateOfBirth", profile.get("dateOfBirth"));
        change.put("version", profile.get("version"));
        change.put("currentPassword", account.password());
        assertThat(api.send("PUT", "/api/user/me/profile", saving, change).statusCode()).isEqualTo(200);

        assertError(checkout.history(otherSession, ""), 401, "AUTHENTICATION_REQUIRED");
        assertThat(checkout.history(saving, "").body()).isEqualTo(history);
        assertThat(checkout.history(carts.signIn(account), "").body()).isEqualTo(history);
        var oldContact = carts.signIn(carts.register("CUSTOMER", oldMobile, oldEmail));
        assertThat(page(checkout.history(oldContact, ""))).containsEntry("totalItems", 0);

        var admin = checkout.admin();
        var user = json(api.send("GET", "/api/admin/users/" + account.userId(), admin, null));
        assertThat(api.send("PUT", "/api/admin/users/" + account.userId() + "/roles", admin,
                Map.of("role", "MODERATOR", "rolesVersion", user.get("rolesVersion"))).statusCode()).isEqualTo(200);
        assertError(checkout.history(saving, ""), 401, "AUTHENTICATION_REQUIRED");
        var moderator = carts.signIn(account);
        assertThat(moderator.role()).isEqualTo("MODERATOR");
        assertThat(checkout.history(moderator, "").body()).isEqualTo(history);
    }

    // IT-3: C8
    @Test
    void everyRoleReadsOnlyItsOwnAccountOrders() throws Exception {
        var customer = api.actor("CUSTOMER");
        String customerOrder = place(customer);
        for (String role : List.of("DELIVERY_PERSON", "MODERATOR", "ADMIN")) {
            var actor = api.actor(role);
            assertThat(page(checkout.history(actor, ""))).containsEntry("totalItems", 0);
            String own = place(actor);
            assertThat(trackingNumbers(page(checkout.history(actor, "")))).as(role).containsExactly(own);
            assertThat(detail(checkout.detail(actor, orderId(own)))).containsEntry("trackingNumber", own);
            assertError(checkout.detail(actor, orderId(customerOrder)), 404, "NOT_FOUND");
        }
        assertThat(trackingNumbers(page(checkout.history(customer, "")))).containsExactly(customerOrder);
    }

    // IT-3: C13
    @Test
    void readsLeaveNoOrderIdTrackingNumberOrDeliveryDataInTheLog(CapturedOutput output) throws Exception {
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, List.of(line(product, 1)));
        var body = checkout.body(UUID.randomUUID(), List.of(line(product, 1)));
        String tracking = trackingNumber(placed(checkout.placeAccount(customer, body), 201, false));
        String id = orderId(tracking);
        String foreign = orderId(placeGuest());

        var shown = detail(checkout.detail(customer, id));
        page(checkout.history(customer, ""));
        page(checkout.history(customer, "?page=3"));
        assertError(checkout.detail(customer, foreign), 404, "NOT_FOUND");
        assertError(checkout.detail(customer, "not-a-uuid"), 404, "NOT_FOUND");
        assertError(checkout.history(customer, "?page=" + tracking), 400, "INVALID_REQUEST");

        var secrets = new ArrayList<String>(List.of(id, foreign, tracking));
        object(shown.get("delivery")).values().forEach(value -> secrets.add((String) value));
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    private String place(CatalogTestApi.Actor actor) throws Exception {
        var lines = List.of(line(product, 1));
        checkout.fillCart(actor, lines);
        return trackingNumber(placed(checkout.placeAccount(actor, checkout.body(UUID.randomUUID(), lines)), 201,
                false));
    }

    private String placeGuest() throws Exception {
        return trackingNumber(placed(checkout.placeGuest(checkout.guest(),
                checkout.body(UUID.randomUUID(), List.of(line(product, 1)))), 201, true));
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    private static String mobile() {
        return "016" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
    }
}
