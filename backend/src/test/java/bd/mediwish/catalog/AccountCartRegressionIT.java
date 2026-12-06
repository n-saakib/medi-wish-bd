package bd.mediwish.catalog;

import bd.mediwish.cart.CheckoutCart;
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
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.AccountCartApi.CART;
import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.AccountCartApi.lineIds;
import static bd.mediwish.catalog.AccountCartApi.lines;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.FRONTEND_ORIGIN;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 24 T6 backend regression, security and recovery guards for the account cart over real HTTP and PostgreSQL:
 * R-1 (a repeated merge applies once), S-1 (ownership), S-2 (tampered bodies), S-3 (logs), S-4 (stale authority),
 * Rec-2 (API restart) and Rec-3 (database outage through a disconnectable proxy). C-1 to C-3 and Rec-1 live in
 * {@code ConcurrentAccountCartIT}. Every case registers its own Users and Products in one shared schema.
 */
@Tag("integration")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountCartRegressionIT {
    private static final Pattern REFRESH_COOKIE = Pattern.compile("MW_REFRESH=([A-Za-z0-9_-]+);");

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

    // R-1
    @Test
    void theSameMergeSentFiveTimesAppliesOnceAndReplaysTheStoredOutcome() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("10.00");
        String b = product("20.00");
        String gone = UUID.randomUUID().toString();
        cart(carts.put(customer, a, 1));
        UUID mergeId = UUID.randomUUID();
        var guest = List.of(line(a, 2), line(b, 3), line(gone, 1));

        Map<String, Object> first = null;
        for (int attempt = 0; attempt < 5; attempt++) {
            var response = cart(carts.merge(customer, mergeId, guest));
            assertThat(object(response.get("merge"))).as("attempt %d", attempt + 1)
                    .containsEntry("mergeId", mergeId.toString()).containsEntry("replayed", attempt > 0)
                    .containsEntry("merged", List.of(a, b)).containsEntry("capped", List.of())
                    .containsEntry("notMerged", List.of(Map.of("productId", gone, "reason", "UNAVAILABLE")));
            assertThat(quantities(response)).containsExactlyEntriesOf(ordered(a, 3, b, 3));
            if (first == null) first = response;
            else assertThat(response.get("cart")).isEqualTo(first.get("cart"));
        }
        assertThat(carts.merges(customer.userId())).isOne();
        assertThat(api.database().single("SELECT count(*) FROM cart_merges WHERE user_id = ? AND merge_id = ?",
                Long.class, customer.userId(), mergeId)).isOne();
        assertThat(quantities(cart(carts.get(customer)))).containsExactlyEntriesOf(ordered(a, 3, b, 3));
    }

    // S-1
    @Test
    @Tag("security")
    void twoCustomersInterleavingEveryCommandOnlyEverSeeTheirOwnLines() throws Exception {
        var k = api.actor("CUSTOMER");
        var l = api.actor("CUSTOMER");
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

        // Every cart route is one of the five owner routes or the guest quote; no path variable names a User.
        var mappings = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream()).collect(Collectors.toSet());
        Set<String> cartRoutes = mappings.stream().flatMap(mapping -> mapping.getPatternValues().stream()
                        .filter(path -> path.contains("cart"))
                        .flatMap(path -> mapping.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(cartRoutes).containsExactlyInAnyOrder("GET /api/user/me/cart",
                "PUT /api/user/me/cart/lines/{productId}", "DELETE /api/user/me/cart/lines/{productId}",
                "POST /api/user/me/cart/merges", "PUT /api/user/me/cart/seen-prices", "POST /api/cart/quote");
    }

    // S-2
    @Test
    @Tag("security")
    void tamperedMergeAndLineBodiesAreBoundedRefusalsThatChangeNothing() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("21.00");
        String b = product("22.00");
        cart(carts.put(customer, a, 2));
        cart(carts.merge(customer, UUID.randomUUID(), List.of(line(b, 1))));
        var before = carts.fingerprint(customer.userId());
        long merges = carts.merges(customer.userId());

        String m = word();
        String x = UUID.randomUUID().toString();
        String valid = "{\"mergeId\":\"" + x + "\",\"lines\":[{\"productId\":\"" + a + "\",\"quantity\":1}]}";
        var mergeBodies = new ArrayList<String>();
        for (String extra : List.of("price", "seenPrice", "name")) {
            mergeBodies.add(mergeWith(x, "{\"productId\":\"" + a + "\",\"quantity\":1,\"" + extra + "\":\"" + m + "\"}"));
        }
        mergeBodies.add(mergeWith(x, "{\"productId\":\"" + a + "\",\"quantity\":500}"));
        // Beyond Jackson's nesting depth and still under 16 KiB: unreadable JSON.
        String deep = "{\"mergeId\":\"" + x + "\",\"lines\":" + "[".repeat(2_000) + "\"" + m + "\""
                + "]".repeat(2_000) + "}";
        assertThat(deep.length()).isLessThan(16 * 1024);
        mergeBodies.add(deep);
        // Readable but nested where a value is expected.
        mergeBodies.add(mergeWith(x, "{\"productId\":" + ("{\"" + m + "\":").repeat(50) + "1" + "}".repeat(50)
                + ",\"quantity\":1}"));
        mergeBodies.add("{\"mergeId\":" + "[".repeat(50) + "\"" + x + "\"" + "]".repeat(50)
                + ",\"lines\":[{\"productId\":\"" + a + "\",\"quantity\":1}]}");
        // Over the 16 KiB body limit: a valid body padded with spaces, and one long string.
        mergeBodies.add(valid.substring(0, valid.length() - 1) + " ".repeat(17 * 1024) + "}");
        mergeBodies.add("{\"mergeId\":\"" + m.repeat(1_750) + "\",\"lines\":[{\"productId\":\"" + a
                + "\",\"quantity\":1}]}");
        for (String body : mergeBodies) {
            var response = api.send("POST", CART + "/merges", customer, body);
            assertError(response, 400, "INVALID_REQUEST");
            assertOmits(response, List.of(m, x, a));
            assertThat(carts.fingerprint(customer.userId())).isEqualTo(before);
        }

        String quantity = "{\"quantity\":1}";
        var lineBodies = List.of("{\"quantity\":500}", "{\"quantity\":1,\"price\":\"" + m + "\"}",
                "{\"quantity\":1,\"seenPrice\":\"" + m + "\"}", "{\"quantity\":1,\"name\":\"" + m + "\"}",
                "{\"quantity\":" + "[".repeat(2_000) + "1" + "]".repeat(2_000) + "}",
                quantity.substring(0, quantity.length() - 1) + " ".repeat(17 * 1024) + "}");
        for (String body : lineBodies) {
            for (String target : List.of(a, b)) {
                var response = api.send("PUT", CART + "/lines/" + target, customer, body);
                assertError(response, 400, "INVALID_REQUEST");
                assertOmits(response, List.of(m, a, b));
            }
        }
        assertThat(carts.fingerprint(customer.userId())).isEqualTo(before);
        assertThat(carts.merges(customer.userId())).isEqualTo(merges);
        // The tampered merge id was never recorded: its first valid use is a first application.
        assertThat(object(cart(api.send("POST", CART + "/merges", customer, valid)).get("merge")))
                .containsEntry("replayed", false);
    }

    // S-3
    @Test
    @Tag("security")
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

        // Positive control: request logging reached the captured output, so the omission check is meaningful.
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        var secrets = new ArrayList<String>(products);
        secrets.addAll(List.of(prefix, unknown, mergeId.toString(), mergeId.toString().toUpperCase(Locale.ROOT), w));
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    // S-4
    @Test
    @Tag("security")
    void tokensIssuedBeforeSignOutRoleChangeOrClosureCarryNoStaleAuthority() throws Exception {
        String a = product("31.00");

        // Signed out through the real logout route: the earlier access token is refused.
        var signedOutAccount = carts.register("CUSTOMER");
        var signedOut = signInWithRefresh(signedOutAccount);
        cart(carts.put(signedOut.actor(), a, 1));
        var signedOutRows = carts.fingerprint(signedOutAccount.userId());
        assertThat(logout(signedOut.refreshToken()).statusCode()).isEqualTo(204);
        assertRefused(signedOut.actor(), a);
        assertThat(carts.fingerprint(signedOutAccount.userId())).isEqualTo(signedOutRows);

        // A role change through the Admin route revokes the sessions: the earlier token is refused.
        var promotedAccount = carts.register("CUSTOMER");
        var promoted = carts.signIn(promotedAccount);
        cart(carts.put(promoted, a, 2));
        var promotedRows = carts.fingerprint(promotedAccount.userId());
        var roleChange = api.send("PUT", "/api/admin/users/" + promotedAccount.userId() + "/roles", admin,
                Map.of("role", "DELIVERY_PERSON", "rolesVersion", 0));
        assertThat(roleChange.statusCode()).isEqualTo(200);
        assertRefused(promoted, a);
        assertThat(carts.fingerprint(promotedAccount.userId())).isEqualTo(promotedRows);
        // Staff can shop: a new session of the new role reaches the same cart.
        var again = carts.signIn(promotedAccount);
        assertThat(again.role()).isEqualTo("DELIVERY_PERSON");
        assertThat(quantities(cart(carts.get(again)))).containsExactlyEntriesOf(ordered(a, 2));

        // Closure requested after the token was issued: reads still work, writes are refused from the row's state.
        var closing = api.actor("CUSTOMER");
        String b = product("32.00");
        cart(carts.put(closing, a, 1));
        var read = cart(carts.get(closing));
        var rows = carts.fingerprint(closing.userId());
        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                closing.userId())).isOne();
        try {
            String user = userRow(closing.userId());
            // The read carries the row's current state, not the token's: the same cart, now CLOSURE_REQUESTED.
            var closingRead = new java.util.LinkedHashMap<>(read);
            closingRead.put("accountState", "CLOSURE_REQUESTED");
            assertThat(cart(carts.get(closing))).isEqualTo(closingRead);
            for (var response : List.of(carts.put(closing, a, 4), carts.put(closing, b, 1), carts.delete(closing, a),
                    carts.merge(closing, UUID.randomUUID(), List.of(line(b, 1))), carts.seen(closing))) {
                assertError(response, 409, "ACCOUNT_CLOSING");
            }
            assertThat(carts.fingerprint(closing.userId())).isEqualTo(rows);
            assertThat(userRow(closing.userId())).isEqualTo(user);
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", closing.userId());
        }
        // The same token writes again once the row is ACTIVE: the token never carried the state.
        assertThat(quantities(cart(carts.put(closing, a, 4)))).containsExactlyEntriesOf(ordered(a, 4));
    }

    // Rec-2
    @Test
    @Tag("recovery")
    void aCartAndItsMergeSurviveAnApiRestart() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("41.00");
        String b = product("42.00");
        cart(carts.put(customer, a, 2));
        cart(carts.seen(customer));
        UUID mergeId = UUID.randomUUID();
        var guest = List.of(line(a, 1), line(b, 3), line(UUID.randomUUID().toString(), 1));
        var merged = cart(carts.merge(customer, mergeId, guest));
        var before = cart(carts.get(customer));

        api.restart(TODAY);

        assertThat(cart(carts.get(customer))).isEqualTo(before);
        var replay = cart(carts.merge(customer, mergeId, guest));
        var expected = new LinkedHashMap<>(object(merged.get("merge")));
        expected.put("replayed", true);
        assertThat(replay.get("merge")).isEqualTo(expected);
        assertThat(replay.get("cart")).isEqualTo(before.get("cart"));
        assertThat(carts.merges(customer.userId())).isOne();
    }

    // Rec-3
    @Test
    @Tag("recovery")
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

            proxy.disconnect();
            try {
                for (var failed : List.of(proxied.send("GET", CART, headers, null),
                        proxied.send("POST", CART + "/merges", headers, merge))) {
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
        }
    }

    // Ticket 25 (8.2): placement empties the cart and nothing else of the User.
    @Test
    void anAccountPlacementEmptiesTheCartAndKeepsMergesAddressesAndTheUserRow() throws Exception {
        var checkout = new CheckoutApi(api);
        var customer = api.actor("CUSTOMER");
        String a = product("61.00");
        String b = product("62.00");
        cart(carts.merge(customer, UUID.randomUUID(), List.of(line(a, 2))));
        cart(carts.put(customer, b, 1));
        var address = new LinkedHashMap<String, Object>(CheckoutApi.address());
        address.put("id", UUID.randomUUID());
        address.put("label", "Home");
        address.put("isDefault", true);
        assertThat(api.send("POST", "/api/user/me/addresses", customer, address).statusCode()).isEqualTo(201);
        var merges = api.database().query("SELECT merge_id, outcome::text, applied_at FROM cart_merges WHERE user_id = ?",
                row -> row.getString(1) + "|" + row.getString(2) + "|" + row.getString(3), customer.userId());
        String addresses = api.database().single("SELECT json_agg(s ORDER BY s.id)::text FROM saved_addresses s "
                + "WHERE user_id = ?", String.class, customer.userId());
        String user = userRow(customer.userId());

        var body = checkout.body(UUID.randomUUID(), List.of(line(a, 2), line(b, 1)));
        assertThat(checkout.placeAccount(customer, body).statusCode()).isEqualTo(201);

        assertThat(lines(cart(carts.get(customer)))).isEmpty();
        assertThat(api.database().query("SELECT merge_id, outcome::text, applied_at FROM cart_merges WHERE user_id = ?",
                row -> row.getString(1) + "|" + row.getString(2) + "|" + row.getString(3), customer.userId()))
                .isEqualTo(merges).hasSize(1);
        assertThat(api.database().single("SELECT json_agg(s ORDER BY s.id)::text FROM saved_addresses s "
                + "WHERE user_id = ?", String.class, customer.userId())).isEqualTo(addresses);
        assertThat(userRow(customer.userId())).isEqualTo(user);
    }

    // Ticket 25 (8.2): CheckoutCart.empty leaves another User's lines.
    @Test
    void checkoutCartEmptyRemovesOnlyTheGivenUsersLines() throws Exception {
        var owner = api.actor("CUSTOMER");
        var other = api.actor("CUSTOMER");
        String a = product("63.00");
        cart(carts.put(owner, a, 2));
        cart(carts.put(other, a, 3));
        var otherRows = carts.fingerprint(other.userId());
        var checkoutCart = api.application().bean(CheckoutCart.class);
        var transactions = new TransactionTemplate(api.application().bean(PlatformTransactionManager.class));

        var seen = transactions.execute(status -> checkoutCart.lines(owner.userId()));
        assertThat(seen).containsExactly(Map.entry(UUID.fromString(a), 2));
        transactions.executeWithoutResult(status -> checkoutCart.empty(owner.userId()));

        assertThat(lines(cart(carts.get(owner)))).isEmpty();
        assertThat(carts.fingerprint(other.userId())).isEqualTo(otherRows);
    }

    // Ticket 25 (8.2): CheckoutCart joins the caller's transaction and refuses to run without one.
    @Test
    void checkoutCartRefusesToRunWithoutATransaction() throws Exception {
        var owner = api.actor("CUSTOMER");
        cart(carts.put(owner, product("64.00"), 1));
        var rows = carts.fingerprint(owner.userId());
        var checkoutCart = api.application().bean(CheckoutCart.class);

        assertThatThrownBy(() -> checkoutCart.lines(owner.userId())).isInstanceOf(IllegalTransactionStateException.class);
        assertThatThrownBy(() -> checkoutCart.empty(owner.userId())).isInstanceOf(IllegalTransactionStateException.class);
        assertThat(carts.fingerprint(owner.userId())).isEqualTo(rows);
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

    /** {@code 401} on every route for a token whose session is no longer current. */
    private void assertRefused(CatalogTestApi.Actor actor, String productId) throws Exception {
        for (var response : List.of(carts.get(actor), carts.put(actor, productId, 3), carts.delete(actor, productId),
                carts.merge(actor, UUID.randomUUID(), List.of(line(productId, 1))), carts.seen(actor))) {
            assertError(response, 401, "AUTHENTICATION_REQUIRED");
            assertThat(response.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
        }
    }

    private record SignedIn(CatalogTestApi.Actor actor, String refreshToken) {}

    /** A password sign-in that also keeps the refresh cookie, so the session can be signed out for real. */
    private SignedIn signInWithRefresh(AccountCartApi.Account account) throws Exception {
        var login = api.send("POST", "/api/auth/login", (CatalogTestApi.Actor) null,
                Map.of("identifier", account.username(), "password", account.password()));
        assertThat(login.statusCode()).isEqualTo(200);
        String refresh = login.headers().allValues("Set-Cookie").stream().map(REFRESH_COOKIE::matcher)
                .filter(java.util.regex.Matcher::find).map(matcher -> matcher.group(1)).findFirst().orElseThrow();
        var session = json(login);
        var actor = new CatalogTestApi.Actor(account.userId(), account.username(), (String) session.get("accessToken"),
                (String) object(session.get("user")).get("role"));
        return new SignedIn(actor, refresh);
    }

    /** The storefront's sign-out: refresh cookie, CSRF pair and allowed Origin. */
    private HttpResponse<String> logout(String refreshToken) throws Exception {
        var bootstrap = api.application().send("GET", "/api/auth/csrf", Map.of(), null);
        assertThat(bootstrap.statusCode()).isEqualTo(200);
        String csrf = (String) json(bootstrap).get("csrfToken");
        var headers = new HashMap<String, String>();
        headers.put("Cookie", "MW_REFRESH=" + refreshToken + "; XSRF-TOKEN=" + csrf);
        headers.put("X-XSRF-TOKEN", csrf);
        headers.put("Origin", FRONTEND_ORIGIN);
        return api.application().send("POST", "/api/auth/logout", headers, null);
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

    private String product(String price) throws Exception {
        return (String) listed(api, admin, "MEDICINE", id(shelf), Map.of("name", word() + " regression"), price)
                .get("id");
    }
}
