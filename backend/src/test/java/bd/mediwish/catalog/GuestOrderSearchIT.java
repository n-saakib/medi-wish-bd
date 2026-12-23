package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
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
import java.util.concurrent.Callable;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.mobile;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.trackingNumber;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 44 IT C1 to C5, C7, C8, C10 and C11 on real PostgreSQL: staff find guest Orders by checkout mobile and/or
 * Tracking Number, newest first in pages of 20; account Orders never appear (even with the same mobile or their own
 * Tracking Number); the projection carries only the contract keys and no credential; Moderator equals Admin; the log
 * holds no searched value; a search costs what a Ticket 34 queue page costs (one count, one page) and one less past the
 * end; and no anonymous or Customer route returns Orders by mobile. Which roles may call the route, and its body type
 * and size, are {@code RouteAccessIT}'s.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderSearchIT {
    private static final String VERIFIER = "$argon2id$v=19$m=19456,t=2,p=1$synthetic$gso";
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
    private Seeded seedOrder(UUID customer, String mobile, OffsetDateTime placedAt) throws SQLException {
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
        return seedOrder(null, mobile, at);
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

    // C2, C3, C4
    @Test
    void mobileAndTrackingFiltersFindGuestOrdersAndNeverAccountOrders() throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var g1 = guest(mobile, now.minusHours(2));
        var g2 = guest(mobile, now.minusHours(1));
        var g3 = guest(mobile("016"), now.minusHours(3));
        var account = seedOrder(seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test"),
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
        assertError(search(moderator, "{"), 400, "INVALID_REQUEST");
    }

    // C5
    @Test
    void theProjectionCarriesOnlyTheContractKeysAndNoCredential() throws Exception {
        String mobile = mobile("017");
        var order = guest(mobile, OffsetDateTime.now(ZoneOffset.UTC).withNano(0));
        var customer = seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test");
        var username = api.database().single("SELECT username FROM users WHERE id = ?", String.class, customer);
        seedOrder(customer, mobile, OffsetDateTime.now(ZoneOffset.UTC));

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

        assertThat(search(admin, Map.of("mobile", mobile)).body()).as("Moderator and Admin read the same")
                .isEqualTo(response.body());

        // Ticket 37 (cross-44-37): a rejected guest Order is found with status CANCELLED and the same keys.
        var review = new ManualReviewTestApi(checkout);
        var rejected = review.flagged(null);
        assertThat(review.reject(moderator, rejected.id(), 0, "Synthetic search reason").statusCode()).isEqualTo(200);
        var answer = found(moderator, Map.of("trackingNumber", rejected.tracking()));
        assertThat(items(answer, "items")).as("a rejected guest Order").singleElement().satisfies(entry -> {
            assertThat(entry.keySet()).containsExactlyElementsOf(KEYS);
            assertThat(entry).containsEntry("id", rejected.id()).containsEntry("status", "CANCELLED");
        });
        assertThat(answer.toString()).doesNotContain("Synthetic search reason");
    }

    // C1, C7
    @Test
    void pagesOfTwentyWithTheRealTotalAndAnEmptyPastTheEnd() throws Exception {
        // C1: without a filter the list is every guest Order, newest first; the dates keep these three at the top.
        String shared = mobile("017");
        var future = OffsetDateTime.now(ZoneOffset.UTC).plusYears(10).withNano(0);
        var g1 = guest(shared, future.minusHours(1));
        var g2 = guest(shared, future);
        var g3 = guest(mobile("016"), future.minusHours(2));
        var account = seedOrder(seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test"),
                shared, future.plusMinutes(30));
        var unfiltered = found(admin, Map.of());
        assertThat(ids(unfiltered).subList(0, 3)).containsExactly(g2.id(), g1.id(), g3.id());
        assertThat(ids(unfiltered)).doesNotContain(account.id());
        assertThat(unfiltered).containsEntry("page", 0).containsEntry("size", 20).containsEntry("totalItems",
                api.database().single("SELECT count(*) FROM orders WHERE customer_user_id IS NULL", Long.class)
                        .intValue());
        assertThat(found(admin, Map.of("page", 0)).get("items")).isEqualTo(unfiltered.get("items"));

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

    // C10
    @Test
    void theLogHoldsNeitherTheMobileNorAnyTrackingNumber(CapturedOutput output) throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var g1 = guest(mobile, now);
        var g2 = guest(mobile, now.minusMinutes(1));
        var account = seedOrder(seedCustomer(api.database(), "gso." + PublicCatalogIT.token() + "@example.test"),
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

    // C8
    @Test
    @Tag("performance")
    void aSearchCostsOneCountAndOnePageAndOneLessPastTheEnd() throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var first = guest(mobile, now);
        statements("queue warm-up", () -> checkout.staffQueue(moderator, ""));
        long queue = statements("staff queue page", () -> checkout.staffQueue(moderator, ""));
        statements("warm-up", () -> search(moderator, Map.of("mobile", mobile)));
        long one = statements("mobile, 1 match", () -> search(moderator, Map.of("mobile", mobile)));
        assertThat(one).as("one count and one page, as a Ticket 34 queue page").isEqualTo(queue);

        for (int i = 1; i < 25; i++) guest(mobile, now.minusMinutes(i));
        assertThat(statements("mobile, 25 matches", () -> search(moderator, Map.of("mobile", mobile))))
                .as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(statements("unfiltered", () -> search(moderator, Map.of()))).isEqualTo(one);
        assertThat(statements("tracking number", () -> search(moderator, Map.of("trackingNumber", first.tracking()))))
                .isEqualTo(one);
        assertThat(statements("past the end", () -> search(moderator, Map.of("mobile", mobile, "page", 9))))
                .as("past the end skips the page query").isEqualTo(one - 1);
        assertThat(statements("no match", () -> search(moderator, Map.of("mobile", mobile("016")))))
                .isEqualTo(one - 1);
    }

    // C11 (R1)
    @Test
    @Tag("regression")
    @Tag("security")
    void noAnonymousOrCustomerRouteReturnsOrdersByMobile() throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var guest = guest(mobile, now);
        var carts = new AccountCartApi(api);
        var account = carts.register("CUSTOMER", mobile, "gso." + PublicCatalogIT.token() + "@example.test");
        var customer = carts.signIn(account);
        var own = seedOrder(account.userId(), mobile, now.minusMinutes(1));

        // Guest tracking needs the Tracking Number and password: the mobile (or a wrong password) opens nothing.
        for (String[] attempt : new String[][] {{mobile, "ABCD-EFGH-JKMN"}, {guest.tracking(), "ABCD-EFGH-JKMN"}}) {
            var refused = checkout.lookupGuest(attempt[0], attempt[1]);
            assertThat(refused.statusCode()).isIn(400, 401);
            assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
            assertOmits(refused, List.of(mobile, guest.id(), own.id()));
        }
        assertError(checkout.lookupGuest(guest.tracking(), "ABCD-EFGH-JKMN"), 401, "AUTHENTICATION_FAILED");

        // My orders lists only the customer's own Order, and takes no mobile filter.
        var history = checkout.history(customer, "");
        assertThat(history.statusCode()).isEqualTo(200);
        assertThat(items(json(history), "items")).extracting(item -> item.get("id")).containsExactly(own.id());
        assertOmits(history, List.of(guest.id(), guest.tracking()));
        assertError(checkout.history(customer, "?mobile=" + mobile), 400, "INVALID_REQUEST");
    }

    /** Statements prepared while one request is answered with {@code 200}. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var response = request.call();
        long count = statistics.getPrepareStatementCount();
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        return count;
    }
}
