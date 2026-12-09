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

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.mobile;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.trackingNumber;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 44 IT C1 to C7, C10 and C12 on real PostgreSQL: staff find guest Orders by checkout mobile and/or Tracking
 * Number, newest first in pages of 20; account Orders never appear (even with the same mobile or their own Tracking
 * Number); the projection carries only the contract keys and no credential; Moderator equals Admin, other roles are
 * refused and a demoted Moderator loses access; the log holds no searched value.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderSearchIT {
    static final String VERIFIER = "$argon2id$v=19$m=19456,t=2,p=1$synthetic$gso";
    private static final List<String> KEYS = List.of("id", "trackingNumber", "placedAt", "recipientName", "mobile",
            "status", "total");
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    /** A seeded Order: its id, Tracking Number, and the secrets that must never be served. */
    record Seeded(String id, String tracking, String bindingHash, UUID placement) {}

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    /** A guest Order ({@code customer} null) or an account Order, placed at {@code placedAt}. */
    static Seeded seedOrder(DiscountTestApi api, UUID customer, String mobile, OffsetDateTime placedAt)
            throws SQLException {
        var id = UUID.randomUUID();
        var placement = UUID.randomUUID();
        String tracking = trackingNumber();
        byte[] bytes = new byte[32];
        ThreadLocalRandom.current().nextBytes(bytes);
        String binding = HexFormat.of().formatHex(bytes);
        api.database().update("INSERT INTO orders(id, tracking_number, status, payment_method, customer_user_id, "
                + "guest_binding_hash, guest_password_verifier, placement_id, request_fingerprint, recipient_name, "
                + "mobile, address_line, city, items_total, saving_total, delivery_fee, original_total, priced_on, "
                + "placed_at) VALUES (?, ?, 'PLACED', 'COD', ?, ?, ?, ?, ?, 'Seeded Recipient', ?, 'House 1', 'City', "
                + "100.00, 0.00, 17.25, 117.25, DATE '2020-01-15', ?)", id, tracking, customer,
                customer == null ? binding : null, customer == null ? VERIFIER : null, placement, "f".repeat(64),
                mobile, placedAt);
        return new Seeded(id.toString(), tracking, binding, placement);
    }

    private Seeded guest(String mobile, OffsetDateTime at) throws SQLException {
        return seedOrder(api, null, mobile, at);
    }

    private HttpResponse<String> search(CatalogTestApi.Actor actor, Object body) throws Exception {
        return checkout.staffGuestSearch(actor, body);
    }

    private Map<String, Object> found(CatalogTestApi.Actor actor, Map<String, Object> body) throws Exception {
        var response = search(actor, body);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return json(response);
    }

    private List<Object> ids(Map<String, Object> answer) {
        return items(answer, "items").stream().map(item -> item.get("id")).toList();
    }

    // C1
    @Test
    void theUnfilteredListIsEveryGuestOrderNewestFirstAndNeverAnAccountOrder() throws Exception {
        String mobile = mobile("017");
        var future = OffsetDateTime.now(ZoneOffset.UTC).plusYears(10).withNano(0);
        var g1 = guest(mobile, future.minusHours(1));
        var g2 = guest(mobile, future);
        var g3 = guest(mobile("016"), future.minusHours(2));
        var account = seedOrder(api, seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test"),
                mobile, future.plusMinutes(30));

        var answer = found(admin, Map.of());
        assertThat(ids(answer).subList(0, 3)).containsExactly(g2.id(), g1.id(), g3.id());
        assertThat(ids(answer)).doesNotContain(account.id());
        assertThat(answer).containsEntry("page", 0).containsEntry("size", 20).containsEntry("totalItems",
                api.database().single("SELECT count(*) FROM orders WHERE customer_user_id IS NULL", Long.class)
                        .intValue());
        assertThat(found(admin, Map.of("page", 0)).get("items")).isEqualTo(answer.get("items"));
    }

    // C2, C3, C4
    @Test
    void mobileAndTrackingFiltersFindGuestOrdersAndNeverAccountOrders() throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var g1 = guest(mobile, now.minusHours(2));
        var g2 = guest(mobile, now.minusHours(1));
        var g3 = guest(mobile("016"), now.minusHours(3));
        var account = seedOrder(api, seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test"),
                mobile, now);

        // C2: mobile in any accepted form, A excluded
        for (String typed : new String[] {mobile, "+88" + mobile, "+880 " + mobile.substring(1, 5) + "-" + mobile.substring(5)}) {
            var answer = found(moderator, Map.of("mobile", typed));
            assertThat(ids(answer)).as(typed).containsExactly(g2.id(), g1.id());
            assertThat(answer).containsEntry("totalItems", 2);
        }
        // C3: an account Order's own Tracking Number finds nothing, as an unknown number does
        var leak = found(moderator, Map.of("trackingNumber", account.tracking()));
        assertThat(leak).isEqualTo(Map.of("items", List.of(), "page", 0, "size", 20, "totalItems", 0));
        assertThat(found(moderator, Map.of("trackingNumber", trackingNumber()))).isEqualTo(leak);
        // C4: both filters must match one Order
        assertThat(ids(found(moderator, Map.of("mobile", mobile, "trackingNumber", g1.tracking().toLowerCase()))))
                .containsExactly(g1.id());
        assertThat(ids(found(moderator, Map.of("mobile", mobile, "trackingNumber", g3.tracking())))).isEmpty();
        assertThat(ids(found(moderator, Map.of("trackingNumber", g3.tracking())))).containsExactly(g3.id());
    }

    // C5
    @Test
    void theProjectionCarriesOnlyTheContractKeysAndNoCredential() throws Exception {
        String mobile = mobile("017");
        var order = guest(mobile, OffsetDateTime.now(ZoneOffset.UTC).withNano(0));
        var customer = seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test");
        var username = api.database().single("SELECT username FROM users WHERE id = ?", String.class, customer);
        seedOrder(api, customer, mobile, OffsetDateTime.now(ZoneOffset.UTC));

        var response = search(moderator, Map.of("mobile", mobile));
        var item = items(json(response), "items").getFirst();
        assertThat(item.keySet()).containsExactlyElementsOf(KEYS);
        assertThat(item).containsEntry("id", order.id()).containsEntry("trackingNumber", order.tracking())
                .containsEntry("recipientName", "Seeded Recipient").containsEntry("mobile", mobile)
                .containsEntry("status", "PLACED").containsEntry("total", "117.25");
        var secrets = List.of("$argon2id", order.bindingHash(), order.placement().toString(), "f".repeat(64),
                customer.toString(), username, "@example.test");
        ApiAssertions.assertOmits(response, secrets);
        // AC2: the staff detail of the found Order carries no credential, verifier or binding field either
        var detail = checkout.staffDetail(moderator, order.id());
        assertThat(detail.statusCode()).isEqualTo(200);
        assertThat(DiscountTestApi.object(json(detail).get("delivery"))).containsEntry("mobile", mobile);
        ApiAssertions.assertOmits(detail, secrets);
    }

    // C6
    @Test
    void onlyModeratorAndAdminSearchAndADemotedModeratorLosesAccess() throws Exception {
        String mobile = mobile("017");
        guest(mobile, OffsetDateTime.now(ZoneOffset.UTC).withNano(0));
        assertThat(search(moderator, Map.of("mobile", mobile)).body())
                .isEqualTo(search(admin, Map.of("mobile", mobile)).body());
        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON")) {
            assertError(search(api.actor(role), Map.of("mobile", mobile)), 403, "ACCESS_DENIED");
        }
        assertError(search(null, Map.of("mobile", mobile)), 401, "AUTHENTICATION_REQUIRED");
        assertError(search(null, "{"), 401, "AUTHENTICATION_REQUIRED");

        var carts = new AccountCartApi(api);
        var account = carts.register("MODERATOR");
        var session = carts.signIn(account);
        assertThat(search(session, Map.of("mobile", mobile)).statusCode()).isEqualTo(200);
        var user = json(api.send("GET", "/api/admin/users/" + account.userId(), admin, null));
        assertThat(api.send("PUT", "/api/admin/users/" + account.userId() + "/roles", admin,
                Map.of("role", "CUSTOMER", "rolesVersion", user.get("rolesVersion"))).statusCode()).isEqualTo(200);
        assertError(search(session, Map.of("mobile", mobile)), 401, "AUTHENTICATION_REQUIRED");
        assertError(search(carts.signIn(account), Map.of("mobile", mobile)), 403, "ACCESS_DENIED");
    }

    // C7
    @Test
    void pagesOfTwentyWithTheRealTotalAndAnEmptyPastTheEnd() throws Exception {
        String mobile = mobile("017");
        var base = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var seeded = new ArrayList<String>();
        for (int i = 0; i < 21; i++) seeded.add(guest(mobile, base.minusMinutes(i)).id());
        var first = found(moderator, Map.of("mobile", mobile, "page", 0));
        var second = found(moderator, Map.of("mobile", mobile, "page", 1));
        assertThat(ids(first)).isEqualTo(seeded.subList(0, 20));
        assertThat(ids(second)).isEqualTo(seeded.subList(20, 21));
        assertThat(first).containsEntry("totalItems", 21);
        assertThat(found(moderator, Map.of("mobile", mobile, "page", 5)))
                .isEqualTo(Map.of("items", List.of(), "page", 5, "size", 20, "totalItems", 21));
    }

    // Bounded errors through the real stack
    @Test
    void malformedBodiesAreBounded() throws Exception {
        for (Object body : new Object[] {"{", "[]", "null", Map.of("mobile", "0171"), Map.of("mobile", 1711),
                Map.of("trackingNumber", "nope"), Map.of("page", -1), Map.of("size", 20), Map.of("mobile", " ")}) {
            assertError(search(moderator, body), 400, "INVALID_REQUEST");
        }
        var wrongType = api.application().send("POST", CheckoutApi.STAFF_GUEST_SEARCH,
                Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "text/plain"), "{}");
        assertThat(wrongType.statusCode()).isEqualTo(415);
        assertError(search(moderator, "{\"x\":\"" + "a".repeat(17 * 1024) + "\"}"), 400, "INVALID_REQUEST");
        assertError(search(api.actor("CUSTOMER"), "{\"x\":\"" + "a".repeat(17 * 1024) + "\"}"), 403, "ACCESS_DENIED");
    }

    // Ticket 37 (cross-44-37): a rejected guest Order is found with status CANCELLED and the same keys.
    @Test
    void aRejectedGuestOrderIsFoundCancelled() throws Exception {
        var review = new ManualReviewTestApi(checkout);
        var order = review.flagged(null);
        assertThat(review.reject(moderator, order.id(), 0, "Synthetic search reason").statusCode()).isEqualTo(200);

        var answer = found(moderator, Map.of("trackingNumber", order.tracking()));
        assertThat(items(answer, "items")).singleElement().satisfies(item -> {
            assertThat(item.keySet()).containsExactlyElementsOf(KEYS);
            assertThat(item).containsEntry("id", order.id()).containsEntry("status", "CANCELLED");
        });
        assertThat(answer.toString()).doesNotContain("Synthetic search reason");
    }

    // C10
    @Test
    void theLogHoldsNeitherTheMobileNorAnyTrackingNumber(CapturedOutput output) throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var g1 = guest(mobile, now);
        var g2 = guest(mobile, now.minusMinutes(1));
        var account = seedOrder(api, seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test"),
                mobile, now);
        found(moderator, Map.of("mobile", mobile));
        found(moderator, Map.of("trackingNumber", account.tracking()));
        found(moderator, Map.of("mobile", mobile, "trackingNumber", g1.tracking()));
        found(admin, Map.of());
        assertError(search(moderator, Map.of("mobile", mobile, "extra", 1)), 400, "INVALID_REQUEST");
        assertError(search(moderator, Map.of("trackingNumber", g2.tracking().replace("MW-", "XX-"))), 400,
                "INVALID_REQUEST");

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(),
                List.of(mobile, g1.tracking(), g2.tracking(), account.tracking(), mobile.substring(1)));
    }

    // C12: documented, not prevented
    @Test
    void anOrderPlacedBetweenTwoPagesShiftsRowsWithoutAnErrorAndEachTotalIsHonest() throws Exception {
        String mobile = mobile("017");
        var base = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        for (int i = 0; i < 21; i++) guest(mobile, base.minusMinutes(i + 1));
        var first = found(moderator, Map.of("mobile", mobile, "page", 0));
        assertThat(first).containsEntry("totalItems", 21);
        var newest = guest(mobile, base);
        var second = found(moderator, Map.of("mobile", mobile, "page", 1));
        assertThat(second).containsEntry("totalItems", 22);
        assertThat(ids(second)).hasSize(2).doesNotContain(newest.id());
        assertThat(ids(second).getFirst()).isEqualTo(ids(first).getLast());
    }
}
