package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.AccountCartApi.CART;
import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.AccountCartApi.lineIds;
import static bd.mediwish.catalog.AccountCartApi.lines;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 24 T6 guards of the account cart over real HTTP and PostgreSQL: ownership (S-1), account closure (IT-8, S-4),
 * logs (S-3) and a lost database through a disconnectable proxy (Rec-3). Its own file only because
 * {@code AccountCartIT} would pass 700 lines. The log and outage cases also cover the guest quote. Every case registers
 * its own Users and Products in one shared schema.
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountCartRegressionIT {
    private DiscountTestApi api;
    private AccountCartApi carts;
    private CatalogTestApi.Actor admin;
    private Map<String, Object> shelf;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        carts = new AccountCartApi(api);
        admin = api.actor("ADMIN");
        shelf = category(api, admin, "Account cart regression " + token());
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // S-1, IT-2
    @Test
    @Tag("security")
    @Tag("regression")
    @Tag("contract")
    void twoCustomersInterleavingEveryCommandOnlyEverSeeTheirOwnLines() throws Exception {
        var account = carts.register("CUSTOMER");
        var k = carts.signIn(account);
        // The second owner is staff: a role does not widen whose cart is reached.
        var l = api.actor("MODERATOR");
        String a = product("11.00");
        String b = product("12.00");
        String c = product("13.00");
        var expectedK = new LinkedHashMap<String, Integer>();
        var expectedL = new LinkedHashMap<String, Integer>();
        UUID sharedMergeId = UUID.randomUUID();

        expectedK.put(a, 2);
        step(carts.put(k, a, 2), k, expectedK, l, expectedL);
        expectedL.put(a, 5);
        step(carts.put(l, a, 5), l, expectedL, k, expectedK);
        expectedK.put(b, 1);
        step(carts.put(k, b, 1), k, expectedK, l, expectedL);
        expectedL.put(a, 6);
        expectedL.put(c, 2);
        var mergedL = step(carts.merge(l, sharedMergeId, List.of(line(a, 1), line(c, 2))), l, expectedL, k, expectedK);
        assertThat(object(mergedL.get("merge"))).containsEntry("replayed", false);
        // Merge ids belong to their owner: the same id from another Customer is a first application, not a replay.
        expectedK.put(a, 5);
        var mergedK = step(carts.merge(k, sharedMergeId, List.of(line(a, 3))), k, expectedK, l, expectedL);
        assertThat(object(mergedK.get("merge"))).containsEntry("replayed", false).containsEntry("merged", List.of(a));
        expectedL.remove(a);
        step(carts.delete(l, a), l, expectedL, k, expectedK);
        step(carts.seen(k), k, expectedK, l, expectedL);
        step(carts.seen(l), l, expectedL, k, expectedK);
        step(carts.delete(k, c), k, expectedK, l, expectedL);                        // absent for K, held by L
        expectedL.put(b, 9);
        step(carts.put(l, b, 9), l, expectedL, k, expectedK);
        step(carts.get(k), k, expectedK, l, expectedL);
        assertThat(api.database().query("SELECT user_id FROM cart_merges WHERE merge_id = ? ORDER BY user_id",
                row -> row.getObject(1, UUID.class), sharedMergeId)).containsExactlyInAnyOrder(k.userId(), l.userId());

        // No request shape names another User: a userId key is refused, and a query parameter is ignored.
        var beforeK = carts.fingerprint(k.userId());
        var beforeL = carts.fingerprint(l.userId());
        String other = l.userId().toString();
        for (var refused : List.of(
                api.send("PUT", CART + "/lines/" + a, k, "{\"quantity\":1,\"userId\":\"" + other + "\"}"),
                api.send("POST", CART + "/merges", k, "{\"mergeId\":\"" + UUID.randomUUID() + "\",\"userId\":\""
                        + other + "\",\"lines\":[{\"productId\":\"" + a + "\",\"quantity\":1}]}"),
                api.send("POST", CART + "/merges", k, "{\"mergeId\":\"" + UUID.randomUUID() + "\",\"lines\":[{"
                        + "\"productId\":\"" + a + "\",\"quantity\":1,\"userId\":\"" + other + "\"}]}"))) {
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(other));
        }
        // Seen prices take no body (plan 4.1): a userId in it is ignored and only the caller's own cart answers.
        var seen = cart(api.send("PUT", CART + "/seen-prices", k, "{\"userId\":\"" + other + "\"}"));
        assertThat(quantities(seen)).containsExactlyEntriesOf(expectedK);
        assertThat(quantities(cart(api.send("GET", CART + "?userId=" + other, k, null))))
                .containsExactlyEntriesOf(expectedK);
        assertThat(carts.fingerprint(k.userId())).isEqualTo(beforeK);
        assertThat(carts.fingerprint(l.userId())).isEqualTo(beforeL);

        // The cart belongs to the User, not to the session: a new sign-in reads an equal cart.
        var again = carts.signIn(account);
        assertThat(again.token()).isNotEqualTo(k.token());
        assertThat(cart(carts.get(again))).isEqualTo(cart(carts.get(k)));
    }

    // IT-8, S-4: the token is older than the closure request, so the refusal comes from the row's state.
    @Test
    @Tag("security")
    @Tag("contract")
    @Tag("regression")
    void aClosingAccountCanReadButNotChangeItsCart() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("11.00");
        String b = product("12.00");
        cart(carts.put(customer, a, 1));
        var before = carts.fingerprint(customer.userId());
        var read = cart(carts.get(customer));
        assertThat(read.get("accountState")).isEqualTo("ACTIVE");
        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                customer.userId())).isOne();
        try {
            String user = userRow(customer.userId());
            // The read itself says the account is closing (accepted 2026-12-06), so the cart is read-only at once.
            var closing = new LinkedHashMap<>(read);
            closing.put("accountState", "CLOSURE_REQUESTED");
            assertThat(cart(carts.get(customer))).isEqualTo(closing);
            UUID mergeId = UUID.randomUUID();
            for (var response : List.of(carts.put(customer, a, 3), carts.put(customer, b, 1),
                    carts.put(customer, UUID.randomUUID(), 1), carts.delete(customer, a),
                    carts.merge(customer, mergeId, List.of(line(b, 1))), carts.seen(customer))) {
                assertError(response, 409, "ACCOUNT_CLOSING");
                assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
            }
            assertThat(carts.fingerprint(customer.userId())).isEqualTo(before);
            assertThat(carts.merges(customer.userId())).isZero();
            assertThat(userRow(customer.userId())).isEqualTo(user);
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", customer.userId());
        }
        // The same token writes again once the row is ACTIVE: the token never carried the state.
        var reopened = cart(carts.merge(customer, UUID.randomUUID(), List.of(line(b, 1))));
        assertThat(lineIds(reopened)).containsExactly(a, b);
        assertThat(reopened.get("accountState")).isEqualTo("ACTIVE");
    }

    // S-3, Ticket 23 S-2
    @Test
    @Tag("security")
    @Tag("regression")
    void cartRequestsLeaveNoProductIdNameMergeIdOrRejectedValueInTheLogs(CapturedOutput output) throws Exception {
        String prefix = "Cartlog " + token() + " ";
        var category = category(api, admin, prefix + "category");
        var products = new ArrayList<String>();
        for (int i = 0; i <= MAX_LINES; i++) {
            products.add((String) listed(api, admin, "EQUIPMENT", id(category), Map.of("name", prefix + i), "4.00")
                    .get("id"));
        }
        String a = products.get(0);
        String b = products.get(1);
        String c = products.get(2);
        String unknown = UUID.randomUUID().toString();
        UUID mergeId = UUID.randomUUID();
        String w = word();

        // IT-1 style round trip.
        var customer = api.actor("CUSTOMER");
        cart(carts.get(customer));
        cart(carts.put(customer, a, 2));
        cart(carts.put(customer, b, 1));
        cart(carts.put(customer, a, 5));
        cart(carts.delete(customer, b));
        cart(carts.seen(customer));
        // IT-3 style merge, then its replay.
        cart(carts.put(customer, c, 98));
        var guest = List.of(line(a, 2), line(b, 1), line(c, 5), line(unknown, 1));
        assertThat(object(cart(carts.merge(customer, mergeId, guest)).get("merge"))).containsEntry("capped", List.of(c));
        assertThat(object(cart(carts.merge(customer, mergeId, guest)).get("merge"))).containsEntry("replayed", true);
        // IT-7 style: a full cart refuses a 51st line; validation refusals carry a unique word.
        var full = api.actor("CUSTOMER");
        carts.seedLines(full, products.subList(0, MAX_LINES));
        assertError(carts.put(full, products.get(MAX_LINES), 1), 409, "CART_FULL");
        assertError(api.send("PUT", CART + "/lines/" + a, full, "{\"quantity\":1,\"" + w + "\":1}"), 400,
                "INVALID_REQUEST");
        assertError(api.send("POST", CART + "/merges", full, mergeWith(mergeId.toString(),
                "{\"productId\":\"" + a + "\",\"quantity\":1,\"" + w + "\":1}")), 400, "INVALID_REQUEST");
        assertError(api.send("POST", CART + "/merges", full, mergeWith(mergeId.toString(),
                "{\"productId\":\"" + a + "\",\"quantity\":1,\"price\":\"" + w + "\"}")), 400, "INVALID_REQUEST");
        assertError(api.send("PUT", CART + "/lines/" + w, full, "{\"quantity\":1}"), 400, "INVALID_REQUEST");
        // The guest quote: a listed Product, an unknown id and a refused value.
        assertThat(PublicCartQuoteIT.post(api, encode(PublicCartQuoteIT.cart(List.of(line(a, 1), line(unknown, 1)))))
                .statusCode()).isEqualTo(200);
        assertError(PublicCartQuoteIT.post(api, encode(PublicCartQuoteIT.cart(List.of(line(w, 1))))), 400,
                "INVALID_REQUEST");

        // Positive control: request logging reached the captured output, so the omission check is meaningful.
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        var secrets = new ArrayList<String>(products);
        secrets.addAll(List.of(prefix, unknown, mergeId.toString(), mergeId.toString().toUpperCase(Locale.ROOT), w));
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    // Rec-3, Ticket 23 Rec-2: the one lost connection of the cart and the guest quote.
    @Test
    @Tag("recovery")
    @Tag("regression")
    void aDatabaseOutageIsABoundedInternalErrorAndTheSameMergeAppliesOnceAfterReconnect() throws Exception {
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 3), MovableDiscountCalendar.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var customer = api.actor("CUSTOMER");
            String a = product("51.00");
            String b = product("52.00");
            cart(carts.put(customer, a, 1));
            var headers = Map.of("Authorization", "Bearer " + customer.token(), "Content-Type", "application/json");
            UUID mergeId = UUID.randomUUID();
            String merge = encode(Map.of("mergeId", mergeId.toString(), "lines", List.of(line(a, 2), line(b, 1))));
            assertThat(quantities(cart(proxied.send("GET", CART, headers, null)))).containsExactlyEntriesOf(ordered(a, 1));

            String quote = encode(PublicCartQuoteIT.cart(List.of(line(a, 1))));
            var anonymous = Map.of("Content-Type", "application/json");
            var quoted = proxied.send("POST", PublicCartQuoteIT.ROUTE, anonymous, quote);
            assertThat(quoted.statusCode()).isEqualTo(200);

            proxy.disconnect();
            try {
                for (var failed : List.of(proxied.send("GET", CART, headers, null),
                        proxied.send("POST", CART + "/merges", headers, merge),
                        proxied.send("POST", PublicCartQuoteIT.ROUTE, anonymous, quote))) {
                    assertError(failed, 500, "INTERNAL_ERROR");
                    assertThat(failed.headers().allValues("Set-Cookie")).isEmpty();
                    assertOmits(failed, List.of(a, b, mergeId.toString()));
                }
                assertThat(carts.merges(customer.userId())).isZero();
            } finally {
                proxy.reconnect();
            }

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", CART + "/merges", headers, merge);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            var applied = cart(recovered);
            assertThat(object(applied.get("merge"))).containsEntry("replayed", false)
                    .containsEntry("merged", List.of(a, b));
            assertThat(quantities(applied)).containsExactlyEntriesOf(ordered(a, 3, b, 1));
            var replay = cart(proxied.send("POST", CART + "/merges", headers, merge));
            assertThat(object(replay.get("merge"))).containsEntry("replayed", true);
            assertThat(quantities(replay)).containsExactlyEntriesOf(ordered(a, 3, b, 1));
            assertThat(carts.merges(customer.userId())).isOne();
            var requoted = proxied.send("POST", PublicCartQuoteIT.ROUTE, anonymous, quote);
            assertThat(requoted.statusCode()).isEqualTo(200);
            assertThat(requoted.body()).as("the guest quote after reconnect").isEqualTo(quoted.body());
        }
    }

    /**
     * Asserts a command's own answer and then both carts read afresh: the actor's equals its model, and the other
     * Customer's is untouched. Every seen price belongs to a line of that cart. Returns the command's answer.
     */
    private Map<String, Object> step(HttpResponse<String> command, CatalogTestApi.Actor actor,
            Map<String, Integer> expected, CatalogTestApi.Actor other, Map<String, Integer> otherExpected)
            throws Exception {
        var answer = cart(command);
        assertThat(quantities(answer)).containsExactlyEntriesOf(expected);
        for (var current : List.of(Map.entry(actor, expected), Map.entry(other, otherExpected))) {
            var read = cart(carts.get(current.getKey()));
            assertThat(quantities(read)).containsExactlyEntriesOf(current.getValue());
            assertThat(items(read, "seenPrices")).extracting(seen -> seen.get("productId"))
                    .isSubsetOf(lineIds(read));
        }
        return answer;
    }

    private String product(String price) throws Exception {
        return (String) listed(api, admin, "MEDICINE", id(shelf), Map.of("name", word() + " regression"), price)
                .get("id");
    }

    private String userRow(UUID userId) throws Exception {
        return api.database().single("SELECT row_to_json(u)::text FROM users u WHERE id = ?", String.class, userId);
    }

    private static String mergeWith(String mergeId, String rawLine) {
        return "{\"mergeId\":\"" + mergeId + "\",\"lines\":[" + rawLine + "]}";
    }

    /** Line id to quantity, in cart order. */
    static Map<String, Integer> quantities(Map<String, Object> response) {
        var quantities = new LinkedHashMap<String, Integer>();
        for (var line : lines(response)) quantities.put((String) line.get("productId"), (Integer) line.get("quantity"));
        return quantities;
    }

    private static Map<String, Integer> ordered(Object... idsAndQuantities) {
        var ordered = new LinkedHashMap<String, Integer>();
        for (int i = 0; i < idsAndQuantities.length; i += 2) {
            ordered.put((String) idsAndQuantities[i], (Integer) idsAndQuantities[i + 1]);
        }
        return ordered;
    }
}
