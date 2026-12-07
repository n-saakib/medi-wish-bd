package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;

import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 24 real-HTTP helper for the signed-in account cart {@code /api/user/me/cart}: the five routes, a re-signable
 * synthetic account, and a row fingerprint of {@code cart_lines} and {@code cart_merges}. No cart logic of its own.
 */
final class AccountCartApi {
    static final String CART = "/api/user/me/cart";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final DiscountTestApi api;

    AccountCartApi(DiscountTestApi api) {
        this.api = api;
    }

    /** A synthetic User whose password the test keeps, so it can sign in again. */
    record Account(UUID userId, String username, String password) {}

    Account register(String role) throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        return register(role, "018" + String.format("%08d", RANDOM.nextInt(100_000_000)),
                "cart." + suffix + "@example.test");
    }

    /** Ticket 33: a synthetic User with a chosen mobile and email (to share a guest Order's or another User's contact). */
    Account register(String role, String mobile, String email) throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String username = "cart_" + suffix;
        String password = "Synthetic-" + suffix + "-1";
        var registration = api.send("POST", "/api/auth/register", null, Map.of("username", username,
                "mobile", mobile, "email", email, "password", password));
        assertThat(registration.statusCode()).isEqualTo(201);
        UUID userId = api.database().single("SELECT id FROM users WHERE username = ?", UUID.class, username);
        if (!"CUSTOMER".equals(role)) {
            assertThat(api.database().update("UPDATE user_roles SET role = ? WHERE user_id = ?", role, userId)).isOne();
        }
        return new Account(userId, username, password);
    }

    /** A new session (and access token) for the account. */
    CatalogTestApi.Actor signIn(Account account) throws Exception {
        var login = api.send("POST", "/api/auth/login", null,
                Map.of("identifier", account.username(), "password", account.password()));
        assertThat(login.statusCode()).isEqualTo(200);
        var session = json(login);
        @SuppressWarnings("unchecked")
        var user = (Map<String, Object>) session.get("user");
        return new CatalogTestApi.Actor(account.userId(), account.username(), (String) session.get("accessToken"),
                (String) user.get("role"));
    }

    HttpResponse<String> get(CatalogTestApi.Actor actor) throws Exception {
        return api.send("GET", CART, actor, null);
    }

    HttpResponse<String> put(CatalogTestApi.Actor actor, Object productId, int quantity) throws Exception {
        return api.send("PUT", CART + "/lines/" + productId, actor, Map.of("quantity", quantity));
    }

    HttpResponse<String> delete(CatalogTestApi.Actor actor, Object productId) throws Exception {
        return api.send("DELETE", CART + "/lines/" + productId, actor, null);
    }

    HttpResponse<String> merge(CatalogTestApi.Actor actor, Object mergeId, List<Map<String, Object>> lines)
            throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("mergeId", mergeId);
        body.put("lines", lines);
        return api.send("POST", CART + "/merges", actor, body);
    }

    HttpResponse<String> seen(CatalogTestApi.Actor actor) throws Exception {
        return api.send("PUT", CART + "/seen-prices", actor, null);
    }

    /** Adds each Product as a new line of quantity 1, in order. */
    void seedLines(CatalogTestApi.Actor actor, List<?> productIds) throws Exception {
        for (Object id : productIds) assertThat(put(actor, id, 1).statusCode()).as("seed line").isEqualTo(200);
    }

    /**
     * A {@code 200} account cart: no-store, a request id, no cookie, exactly {@code cart}, {@code seenPrices},
     * {@code accountState} ({@code ACTIVE} or {@code CLOSURE_REQUESTED}) and {@code merge}, and a {@code cart} with the
     * Ticket 23 quote shape.
     */
    static Map<String, Object> cart(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("account cart status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("X-Request-ID")).singleElement().asString()
                .matches(TestApplication.UUID_PATTERN);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrder("cart", "seenPrices", "accountState", "merge");
        assertThat(body.get("accountState")).isIn("ACTIVE", "CLOSURE_REQUESTED");
        PublicCartQuoteIT.assertQuoteShape(DiscountTestApi.object(body.get("cart")));
        return body;
    }

    static List<Map<String, Object>> lines(Map<String, Object> response) {
        return DiscountTestApi.items(DiscountTestApi.object(response.get("cart")), "lines");
    }

    static List<Object> lineIds(Map<String, Object> response) {
        return lines(response).stream().map(line -> line.get("productId")).toList();
    }

    /** Every cart row of the User, both tables, as text: equal fingerprints mean nothing changed. */
    List<String> fingerprint(UUID userId) throws Exception {
        var rows = new ArrayList<String>();
        rows.addAll(api.database().query("SELECT product_id, quantity, position, seen_price, created_at, updated_at "
                + "FROM cart_lines WHERE user_id = ? ORDER BY position", row -> row.getString(1) + "|" + row.getInt(2)
                + "|" + row.getInt(3) + "|" + row.getString(4) + "|" + row.getString(5) + "|" + row.getString(6), userId));
        rows.addAll(api.database().query("SELECT merge_id, outcome::text, applied_at FROM cart_merges WHERE user_id = ? "
                + "ORDER BY merge_id", row -> row.getString(1) + "|" + row.getString(2) + "|" + row.getString(3), userId));
        return rows;
    }

    long merges(UUID userId) throws Exception {
        return api.database().single("SELECT count(*) FROM cart_merges WHERE user_id = ?", Long.class, userId);
    }
}
