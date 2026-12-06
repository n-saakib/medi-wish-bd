package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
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
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.FRONTEND_ORIGIN;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 24 T5 IT-1 to IT-11 and the T7 sanity method: the signed-in account cart over real HTTP and PostgreSQL. Each case registers its own
 * Users and Products, so no case depends on another's rows or on method order.
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountCartIT {
    /** V4: the owner's account state (added 2026-12-06), cart lines, then the quote's Products, Discount candidates and main images. */
    private static final long EXPECTED_READ_STATEMENTS = 5;

    private DiscountTestApi api;
    private AccountCartApi carts;
    private CatalogTestApi.Actor admin;
    private Map<String, Object> shelf;
    /** 52 listed Products for the 50-line cases; seeded on first use. */
    private List<String> many;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        carts = new AccountCartApi(api);
        admin = api.actor("ADMIN");
        shelf = category(api, admin, "Account cart shelf " + token());
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1
    @Test
    void commandsRoundTripInStoredOrderAndPriceLikeTheGuestQuote() throws Exception {
        var customer = api.actor("CUSTOMER");
        var empty = cart(carts.get(customer));
        assertThat(lines(empty)).isEmpty();
        assertThat(empty.get("seenPrices")).isEqualTo(List.of());
        assertThat(empty).containsEntry("merge", null);
        assertThat(object(object(empty.get("cart")).get("summary"))).containsEntry("items", "0.00")
                .containsEntry("availableLines", 0);

        String a = product("120.00");
        String b = product("80.00");
        assertThat(lineIds(cart(carts.put(customer, a, 2)))).containsExactly(a);
        assertThat(lineIds(cart(carts.put(customer, b.toUpperCase(Locale.ROOT), 1)))).containsExactly(a, b);
        var changed = cart(carts.put(customer, a, 5));
        assertThat(lineIds(changed)).containsExactly(a, b);
        assertThat(lines(changed).getFirst()).containsEntry("quantity", 5);
        var last = cart(carts.delete(customer, b));
        assertThat(lineIds(last)).containsExactly(a);
        assertThat(last).containsEntry("merge", null);

        assertThat(cart(carts.get(customer))).isEqualTo(last);
        assertThat(last.get("cart")).isEqualTo(PublicCartQuoteIT.quote(api, PublicCartQuoteIT.cart(List.of(line(a, 5)))));
        // A removed line is gone; removing it again is a no-op answered with the cart.
        assertThat(cart(carts.delete(customer, b))).isEqualTo(last);
    }

    // IT-2
    @Test
    void theCartSurvivesANewSessionAndBelongsToItsOwnerOnly() throws Exception {
        var account = carts.register("CUSTOMER");
        var first = carts.signIn(account);
        String a = product("40.00");
        String b = product("50.00");
        var stored = cart(carts.put(first, a, 3));

        var again = carts.signIn(account);
        assertThat(again.token()).isNotEqualTo(first.token());
        assertThat(cart(carts.get(again))).isEqualTo(stored);

        var other = api.actor("CUSTOMER");
        assertThat(lines(cart(carts.get(other)))).isEmpty();
        cart(carts.put(other, a, 9));
        cart(carts.put(other, b, 1));
        cart(carts.delete(other, a));
        cart(carts.merge(other, UUID.randomUUID(), List.of(line(a, 1))));
        cart(carts.seen(other));
        assertThat(cart(carts.get(again))).isEqualTo(stored);
        assertThat(lineIds(cart(carts.get(other)))).containsExactly(b, a);
    }

    // IT-3
    @Test
    void aMergeSumsCapsAppendsAndReportsEachGuestLine() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("10.00");
        String b = product("20.00");
        String c = product("30.00");
        String d = UUID.randomUUID().toString();
        cart(carts.put(customer, a, 1));
        cart(carts.put(customer, c, 98));
        UUID mergeId = UUID.randomUUID();

        var merged = cart(carts.merge(customer, mergeId.toString().toUpperCase(Locale.ROOT),
                List.of(line(a, 2), line(b, 1), line(c, 5), line(d, 1))));

        assertThat(lineIds(merged)).containsExactly(a, c, b);
        assertThat(lines(merged)).extracting(line -> line.get("quantity")).containsExactly(3, 99, 1);
        var merge = new LinkedHashMap<String, Object>();
        merge.put("mergeId", mergeId.toString());
        merge.put("replayed", false);
        merge.put("merged", List.of(a, b, c));
        merge.put("capped", List.of(c));
        merge.put("notMerged", List.of(Map.of("productId", d, "reason", "UNAVAILABLE")));
        assertThat(merged.get("merge")).isEqualTo(merge);
        assertThat(merged.get("seenPrices")).isEqualTo(List.of());
        assertThat(carts.merges(customer.userId())).isOne();
        assertThat(cart(carts.get(customer))).containsEntry("merge", null);
    }

    // IT-4
    @Test
    void aMergeIdIsAppliedOnceAndAnyRepeatIsAReplay() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("10.00");
        String b = product("12.00");
        cart(carts.put(customer, a, 1));
        UUID mergeId = UUID.randomUUID();
        var first = cart(carts.merge(customer, mergeId, List.of(line(a, 2), line(b, 1))));
        var stored = carts.fingerprint(customer.userId());

        for (var guest : List.of(List.of(line(a, 2), line(b, 1)), List.of(line(b, 7)))) {
            var replay = cart(carts.merge(customer, mergeId, guest));
            assertThat(object(replay.get("merge"))).containsEntry("replayed", true)
                    .containsEntry("merged", List.of(a, b)).containsEntry("capped", List.of())
                    .containsEntry("notMerged", List.of());
            assertThat(replay.get("cart")).isEqualTo(first.get("cart"));
            assertThat(carts.fingerprint(customer.userId())).isEqualTo(stored);
        }
        // A new id is a new selection: it sums again (documented behavior).
        var again = cart(carts.merge(customer, UUID.randomUUID(), List.of(line(a, 2))));
        assertThat(lines(again).getFirst()).containsEntry("quantity", 5);
        assertThat(carts.merges(customer.userId())).isEqualTo(2);
    }

    // IT-5
    @Test
    void linesAreRepricedOnEveryReadAndSeenPricesMoveOnlyWhenAcknowledged() throws Exception {
        var customer = api.actor("CUSTOMER");
        var both = category(api, admin, "Account cart greater " + token());
        var product = listed(api, admin, "MEDICINE", id(both), Map.of("name", word() + " repriced"), "100.00");
        String p = (String) product.get("id");
        api.discount(admin, "CATEGORY", id(both), "PERCENTAGE", "10", TODAY, null);
        api.discount(admin, "PRODUCT", id(product), "FLAT", "15.00", TODAY, null);           // product 15.00 wins

        var added = cart(carts.put(customer, p, 2));
        assertThat(object(lines(added).getFirst().get("price"))).containsEntry("price", "85.00")
                .containsEntry("saving", "15.00");
        assertThat(added.get("seenPrices")).as("a new line has no seen price").isEqualTo(List.of());
        var seen = cart(carts.seen(customer));
        assertThat(seen.get("seenPrices")).isEqualTo(List.of(Map.of("productId", p, "price", "85.00")));

        api.price(admin, api.get(admin, p), "200.00");
        var repriced = cart(carts.get(customer));
        assertThat(object(lines(repriced).getFirst().get("price"))).containsEntry("sellingPrice", "200.00")
                .containsEntry("price", "180.00").containsEntry("saving", "20.00");               // category 20.00 wins
        assertThat(repriced.get("seenPrices")).isEqualTo(List.of(Map.of("productId", p, "price", "85.00")));
        assertThat(cart(carts.seen(customer)).get("seenPrices"))
                .isEqualTo(List.of(Map.of("productId", p, "price", "180.00")));

        String fresh = product("5.00");
        assertThat(cart(carts.put(customer, fresh, 1)).get("seenPrices"))
                .isEqualTo(List.of(Map.of("productId", p, "price", "180.00")));
        // A forged body on seen-prices is ignored: the server price is stored.
        var forged = api.send("PUT", CART + "/seen-prices", customer,
                Map.of("seenPrices", List.of(Map.of("productId", p, "price", "0.01"))));
        assertThat(cart(forged).get("seenPrices")).isEqualTo(List.of(Map.of("productId", p, "price", "180.00"),
                Map.of("productId", fresh, "price", "5.00")));
    }

    // IT-6
    @Test
    void onlyListedProductsCanBeAddedAndAnUnlistedLineStaysAsUnavailable() throws Exception {
        var customer = api.actor("CUSTOMER");
        String w = word();
        var inactive = api.price(admin, draft(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " off")), "9.00");
        var unpriced = draft(api, admin, "EQUIPMENT", id(shelf), Map.of("name", w + " draft"));
        var bodies = new ArrayList<String>();
        for (Object hidden : List.of(UUID.randomUUID(), inactive.get("id"), unpriced.get("id"))) {
            var response = carts.put(customer, hidden, 1);
            assertError(response, 404, "NOT_FOUND");
            bodies.add(json(response).get("message").toString());
        }
        assertThat(bodies).containsOnly(bodies.getFirst());
        assertThat(carts.fingerprint(customer.userId())).isEmpty();

        var kept = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " kept"), "60.00");
        String gone = product("70.00");
        cart(carts.put(customer, kept.get("id"), 2));
        cart(carts.put(customer, gone, 1));
        var deactivated = api.edit(admin, api.get(admin, kept.get("id")), Map.of("active", false));
        api.edit(admin, api.get(admin, gone), Map.of("active", false));

        var hidden = cart(carts.get(customer));
        assertThat(lines(hidden)).containsExactly(PublicCartQuoteIT.unavailable((String) kept.get("id"), 2),
                PublicCartQuoteIT.unavailable(gone, 1));
        assertThat(object(object(hidden.get("cart")).get("summary"))).containsEntry("items", "0.00")
                .containsEntry("unavailableLines", 2);
        // An existing line of an unlisted Product can still change and be removed.
        assertThat(lines(cart(carts.put(customer, gone, 4))).get(1)).containsEntry("quantity", 4);
        assertThat(lineIds(cart(carts.delete(customer, gone)))).containsExactly(kept.get("id"));

        api.edit(admin, deactivated, Map.of("active", true));
        assertThat(lines(cart(carts.get(customer))).getFirst()).containsEntry("status", "AVAILABLE")
                .containsEntry("lineTotal", "120.00");
    }

    // IT-7
    @Test
    void fiftyLinesAreTheLimitAndInvalidRequestsAreRefusedWithoutEcho() throws Exception {
        var products = many();
        var full = api.actor("CUSTOMER");
        carts.seedLines(full, products.subList(0, MAX_LINES));
        var before = carts.fingerprint(full.userId());
        assertError(carts.put(full, products.get(MAX_LINES), 1), 409, "CART_FULL");
        assertThat(carts.fingerprint(full.userId())).isEqualTo(before);
        assertThat(lines(cart(carts.put(full, products.getFirst(), 7))).getFirst()).containsEntry("quantity", 7);
        var fullMerge = cart(carts.merge(full, UUID.randomUUID(), List.of(line(products.get(1), 1),
                line(products.get(MAX_LINES), 1))));
        assertThat(object(fullMerge.get("merge"))).containsEntry("merged", List.of(products.get(1)))
                .containsEntry("notMerged", List.of(Map.of("productId", products.get(MAX_LINES), "reason", "CART_FULL")));

        var almost = api.actor("CUSTOMER");
        carts.seedLines(almost, products.subList(0, MAX_LINES - 1));
        var merged = cart(carts.merge(almost, UUID.randomUUID(), List.of(line(products.get(49), 1),
                line(products.get(50), 1), line(products.get(51), 1))));
        assertThat(lines(merged)).hasSize(MAX_LINES);
        assertThat(object(merged.get("merge"))).containsEntry("merged", List.of(products.get(49)))
                .containsEntry("notMerged", List.of(Map.of("productId", products.get(50), "reason", "CART_FULL"),
                        Map.of("productId", products.get(51), "reason", "CART_FULL")));

        var customer = api.actor("CUSTOMER");
        String v = products.getFirst();
        String m = word();
        for (String path : List.of("%7Buuid%7D", m, "1234", v + "0")) {
            for (var response : List.of(api.send("PUT", CART + "/lines/" + path, customer, Map.of("quantity", 1)),
                    api.send("DELETE", CART + "/lines/" + path, customer, null))) {
                assertError(response, 400, "INVALID_REQUEST");
                assertOmits(response, List.of(m));
            }
        }
        for (String body : List.of("", "{", "null", "[]", "{}", "{\"quantity\":0}", "{\"quantity\":100}",
                "{\"quantity\":2.5}", "{\"quantity\":\"1\"}", "{\"quantity\":1,\"" + m + "\":1}",
                "{\"quantity\":1,\"price\":\"" + m + "\"}")) {
            var response = api.send("PUT", CART + "/lines/" + v, customer, body);
            assertError(response, 400, "INVALID_REQUEST");
            assertOmits(response, List.of(m));
        }
        var mergeBodies = new ArrayList<Object>();
        for (Object invalid : PublicCartQuoteIT.invalidBodies(v, m)) {
            if (invalid instanceof Map<?, ?> map && map.isEmpty()) continue;
            String lines = PublicCartQuoteIT.encode(invalid);
            if (lines.startsWith("{\"lines\":")) mergeBodies.add("{\"mergeId\":\"" + UUID.randomUUID() + "\"," + lines.substring(1));
        }
        mergeBodies.add("{\"lines\":[{\"productId\":\"" + v + "\",\"quantity\":1}]}");
        mergeBodies.add("{\"mergeId\":\"" + m + "\",\"lines\":[{\"productId\":\"" + v + "\",\"quantity\":1}]}");
        mergeBodies.add("{\"mergeId\":null,\"lines\":[{\"productId\":\"" + v + "\",\"quantity\":1}]}");
        mergeBodies.add("{\"mergeId\":\"" + UUID.randomUUID() + "\",\"lines\":[]}");
        mergeBodies.add("{\"mergeId\":\"" + UUID.randomUUID() + "\",\"userId\":\"" + customer.userId()
                + "\",\"lines\":[{\"productId\":\"" + v + "\",\"quantity\":1}]}");
        assertThat(mergeBodies).hasSizeGreaterThan(30);
        for (Object body : mergeBodies) {
            var response = api.send("POST", CART + "/merges", customer, body);
            assertError(response, 400, "INVALID_REQUEST");
            assertOmits(response, List.of(m));
        }
        assertThat(carts.fingerprint(customer.userId())).isEmpty();

        // The 16 KiB body limit: exactly 16 KiB is read, one byte more is refused.
        String quantity = "{\"quantity\":1}";
        String exact = quantity.substring(0, quantity.length() - 1) + " ".repeat(16 * 1024 - quantity.length()) + "}";
        assertThat(exact).hasSize(16 * 1024);
        assertThat(lines(cart(api.send("PUT", CART + "/lines/" + v, customer, exact)))).hasSize(1);
        assertError(api.send("PUT", CART + "/lines/" + v, customer, " " + exact), 400, "INVALID_REQUEST");
        var fifty = new ArrayList<Map<String, Object>>();
        for (String id : products.subList(0, MAX_LINES)) fifty.add(line(id, 99));
        var mergeBody = new LinkedHashMap<String, Object>();
        mergeBody.put("mergeId", UUID.randomUUID());
        mergeBody.put("lines", fifty);
        assertError(api.send("POST", CART + "/merges", customer, PublicCartQuoteIT.padded(mergeBody)), 400,
                "INVALID_REQUEST");

        for (String type : List.of("text/plain", "application/x-www-form-urlencoded")) {
            var headers = Map.of("Authorization", "Bearer " + customer.token(), "Content-Type", type);
            assertError(api.application().send("PUT", CART + "/lines/" + v, headers, quantity), 415,
                    "INVALID_REQUEST");
            assertError(api.application().send("POST", CART + "/merges", headers, "mergeId=" + m), 415,
                    "INVALID_REQUEST");
        }
    }

    // IT-8
    @Test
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
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", customer.userId());
        }
        var reopened = cart(carts.merge(customer, UUID.randomUUID(), List.of(line(b, 1))));
        assertThat(lineIds(reopened)).containsExactly(a, b);
        assertThat(reopened.get("accountState")).isEqualTo("ACTIVE");
    }

    // IT-9
    @Test
    void onlyACurrentSessionReachesTheCartAndEveryRoleHasItsOwn() throws Exception {
        String a = product("13.00");
        var signedOut = api.actor("CUSTOMER");
        cart(carts.get(signedOut));
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.userId())).isOne();
        var roleChanged = api.actor("CUSTOMER");
        cart(carts.get(roleChanged));
        api.database().update("UPDATE user_roles SET role = 'DELIVERY_PERSON' WHERE user_id = ?", roleChanged.userId());
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'role-changed' "
                + "WHERE user_id = ? AND revoked_at IS NULL", roleChanged.userId())).isOne();
        for (String token : new String[]{null, "garbage", signedOut.token(), roleChanged.token()}) {
            for (var response : List.of(send("GET", CART, token, null),
                    send("PUT", CART + "/lines/" + a, token, "{\"quantity\":1}"),
                    send("DELETE", CART + "/lines/" + a, token, null),
                    send("POST", CART + "/merges", token, "{\"mergeId\":\"" + UUID.randomUUID()
                            + "\",\"lines\":[{\"productId\":\"" + a + "\",\"quantity\":1}]}"),
                    send("PUT", CART + "/seen-prices", token, null))) {
                assertError(response, 401, "AUTHENTICATION_REQUIRED");
                assertThat(response.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
            }
        }
        assertThat(carts.fingerprint(signedOut.userId())).isEmpty();
        assertThat(carts.fingerprint(roleChanged.userId())).isEmpty();

        var owners = new ArrayList<CatalogTestApi.Actor>();
        int quantity = 1;
        for (String role : List.of("DELIVERY_PERSON", "MODERATOR", "ADMIN")) {
            var staff = api.actor(role);
            assertThat(lines(cart(carts.get(staff)))).isEmpty();
            cart(carts.put(staff, a, quantity++));
            owners.add(staff);
        }
        for (int i = 0; i < owners.size(); i++) {
            assertThat(lines(cart(carts.get(owners.get(i))))).singleElement().satisfies(line ->
                    assertThat(line).containsEntry("productId", a));
            assertThat(lines(cart(carts.get(owners.get(i)))).getFirst()).containsEntry("quantity", i + 1);
        }
    }

    // IT-10
    @Test
    void everyAnswerIsNoStoreCorrelatedCookieFreeAndPreflightIsAllowed() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("14.00");
        var responses = new ArrayList<HttpResponse<String>>();
        responses.add(carts.get(customer));
        responses.add(carts.put(customer, a, 1));
        responses.add(carts.merge(customer, UUID.randomUUID(), List.of(line(a, 1))));
        responses.add(carts.seen(customer));
        responses.add(carts.delete(customer, a));
        for (var response : responses) cart(response);
        var errors = List.of(carts.put(customer, UUID.randomUUID(), 1), carts.put(customer, a, 0),
                carts.get(null), api.application().send("PUT", CART + "/lines/" + a,
                        Map.of("Authorization", "Bearer " + customer.token(), "Content-Type", "text/plain"), "1"));
        for (var response : errors) {
            assertThat(response.statusCode()).isIn(400, 401, 404, 415);
            assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
            assertThat(response.headers().allValues("X-Request-ID")).singleElement().asString()
                    .matches(bd.mediwish.testsupport.TestApplication.UUID_PATTERN);
            assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        }
        for (String method : List.of("PUT", "DELETE")) {
            var preflight = api.application().send("OPTIONS", CART + "/lines/" + a, Map.of("Origin", FRONTEND_ORIGIN,
                    "Access-Control-Request-Method", method,
                    "Access-Control-Request-Headers", "authorization,content-type"), null);
            assertThat(preflight.statusCode()).isIn(200, 204);
            assertThat(preflight.headers().firstValue("Access-Control-Allow-Origin")).hasValue(FRONTEND_ORIGIN);
            assertThat(preflight.headers().firstValue("Access-Control-Allow-Methods").orElseThrow()).contains(method);
        }
        var crossOrigin = api.application().send("GET", CART, Map.of("Origin", FRONTEND_ORIGIN,
                "Authorization", "Bearer " + customer.token()), null);
        cart(crossOrigin);
        assertThat(crossOrigin.headers().firstValue("Access-Control-Allow-Origin")).hasValue(FRONTEND_ORIGIN);

        // Recorded deny-by-default answers for unlisted methods and paths under the cart (no route is opened).
        var bearer = Map.of("Authorization", "Bearer " + customer.token(), "Content-Type", "application/json");
        for (String path : List.of(CART + "/lines/" + a, CART + "/merges", CART + "/seen-prices", CART + "/x")) {
            var read = api.application().send("GET", path, bearer, null);
            assertError(read, 401, "AUTHENTICATION_REQUIRED");
        }
        for (String[] write : new String[][]{{"POST", CART}, {"PUT", CART}, {"DELETE", CART}, {"PATCH", CART},
                {"POST", CART + "/lines/" + a}, {"PATCH", CART + "/lines/" + a}, {"PUT", CART + "/merges"},
                {"POST", CART + "/seen-prices"}}) {
            assertError(api.application().send(write[0], write[1], bearer, "{}"), 403, "ACCESS_DENIED");
        }
    }

    // IT-11 (V4)
    @Test
    void aCartReadCostsTheSameStatementsForOneAndFiftyLines() throws Exception {
        var products = many();
        var one = api.actor("CUSTOMER");
        carts.seedLines(one, products.subList(0, 1));
        var fifty = api.actor("CUSTOMER");
        carts.seedLines(fifty, products.subList(0, MAX_LINES));
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        cart(carts.get(one));                                                                   // warm-up

        statistics.clear();
        assertThat(lines(cart(carts.get(one)))).hasSize(1);
        long single = statistics.getPrepareStatementCount();
        statistics.clear();
        assertThat(lines(cart(carts.get(fifty)))).hasSize(MAX_LINES);
        long all = statistics.getPrepareStatementCount();

        assertThat(all).as("fifty lines cost the same as one").isEqualTo(single);
        // Recorded 2026-12-06: 8 = the Bearer filter's own session and User reads (3) + the 5 cart read statements.
        assertThat(single).as("Bearer session check plus lines, Products, Discounts, images")
                .isBetween(EXPECTED_READ_STATEMENTS, EXPECTED_READ_STATEMENTS + 3);
    }

    // T7 sanity
    @Test
    @Tag("sanity")
    void sanityACustomerKeepsOneLineAtTheApiPriceAndNoTokenIsRefused() throws Exception {
        var customer = api.actor("CUSTOMER");
        String p = product("30.00");
        assertThat(lineIds(cart(carts.put(customer, p, 2)))).containsExactly(p);
        var line = lines(cart(carts.get(customer)));
        assertThat(line).hasSize(1);
        assertThat(line.getFirst()).containsEntry("quantity", 2).containsEntry("lineTotal", "60.00");
        assertThat(object(line.getFirst().get("price"))).isEqualTo(PublicCatalogIT.priceRoute(api, p));
        assertError(send("GET", CART, null, null), 401, "AUTHENTICATION_REQUIRED");
    }

    /** A JSON request with an optional raw Bearer token. */
    private HttpResponse<String> send(String method, String path, String token, String body) throws Exception {
        var headers = new java.util.HashMap<String, String>();
        if (token != null) headers.put("Authorization", "Bearer " + token);
        if (body != null) headers.put("Content-Type", "application/json");
        return api.application().send(method, path, headers, body);
    }

    private String product(String price) throws Exception {
        return (String) listed(api, admin, "MEDICINE", id(shelf), Map.of("name", word() + " cart"), price).get("id");
    }

    private List<String> many() throws Exception {
        if (many != null) return many;
        var category = category(api, admin, "Account cart many " + token());
        var ids = new ArrayList<String>();
        for (int i = 0; i < MAX_LINES + 2; i++) {
            ids.add((String) listed(api, admin, "EQUIPMENT", id(category), Map.of("name", word() + " many"), "3.00")
                    .get("id"));
        }
        many = List.copyOf(ids);
        return many;
    }
}
