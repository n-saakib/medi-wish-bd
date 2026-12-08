package bd.mediwish.catalog;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 real-HTTP checkout helper: listed Products, a browser guest session (CSRF pair and binding cookie), the two
 * placement routes, the Ticket 33 history reads, the Ticket 30 guest Order tracking routes, the Ticket 34 staff Order
 * routes, the Ticket 27 payment-method choice and initiation routes, the Ticket 45 guest-password regeneration route, the
 * Ticket 32 checkout options, guest-password email and Admin option routes, and a row fingerprint of {@code orders},
 * {@code order_lines} and {@code outbox_events}. No checkout logic of its own: expected totals come from the public
 * price route plus the served Delivery Fee.
 */
final class CheckoutApi {
    static final String FEE = "/api/checkout/delivery-fee";
    static final String BINDING = "/api/checkout/guest-binding";
    static final String GUEST_ORDERS = "/api/checkout/guest-orders";
    static final String ACCOUNT_ORDERS = "/api/user/me/orders";
    static final String STAFF_ORDERS = "/api/staff/orders";
    static final String STAFF_GUEST_SEARCH = "/api/staff/guest-orders/search";
    static final String TRACKING = "MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}";
    static final String GUEST_PASSWORD = "[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}";
    static final String GUEST_LOOKUP = "/api/guest-orders/lookup";
    static final String GUEST_CURRENT = "/api/guest-orders/current";
    static final String OPTIONS = "/api/checkout/options";
    static final String PASSWORD_EMAIL = GUEST_ORDERS + "/password-email";
    static final String STORE_SETTINGS = "/api/admin/settings/guest-password-email";
    /** Ticket 27 initiation routes (D5): guest under the binding cookie and CSRF, account under the Bearer. */
    static final String GUEST_PAYMENT_ATTEMPTS = "/api/checkout/guest-orders/payment-attempts";
    static final String ACCOUNT_PAYMENT_ATTEMPTS = "/api/user/me/orders/payment-attempts";
    private static final Pattern BINDING_COOKIE = Pattern.compile("MW_GUEST_CHECKOUT=([A-Za-z0-9_-]+);");
    private static final Pattern ACCESS_COOKIE = Pattern.compile("MW_GUEST_ORDER=([A-Za-z0-9_.-]+);");

    private final DiscountTestApi api;
    private final CatalogTestApi.Actor admin;
    private final UUID shelf;

    CheckoutApi(DiscountTestApi api) throws Exception {
        this.api = api;
        this.admin = api.actor("ADMIN");
        this.shelf = id(category(api, admin, "Checkout shelf " + token()));
    }

    DiscountTestApi api() { return api; }
    CatalogTestApi.Actor admin() { return admin; }

    /** An active EQUIPMENT Product: no generic name, no MRP, no Discount (the typed-null line). Returns its id. */
    String product(String sellingPrice) throws Exception {
        return (String) listed("EQUIPMENT", sellingPrice, null).get("id");
    }

    /** An active Product priced through the staff route, optionally with an MRP; returns the staff view. */
    Map<String, Object> listed(String kind, String sellingPrice, String mrp) throws Exception {
        var product = draft(api, admin, kind, shelf, Map.of("name", "Checkout " + token()));
        var pricing = new LinkedHashMap<String, Object>();
        pricing.put("sellingPrice", sellingPrice);
        pricing.put("mrp", mrp);
        pricing.put("version", product.get("version"));
        var priced = api.send("PUT", "/api/staff/products/" + product.get("id") + "/pricing", admin, pricing);
        assertThat(priced.statusCode()).isEqualTo(200);
        return api.edit(admin, json(priced), Map.of("active", true));
    }

    /** A browser session: the CSRF pair from the bootstrap route and the binding cookie from the binding route. */
    record Guest(String csrf, String binding) {}

    Guest guest() throws Exception {
        var bootstrap = api.application().send("GET", "/api/auth/csrf", Map.of(), null);
        assertThat(bootstrap.statusCode()).isEqualTo(200);
        String csrf = (String) json(bootstrap).get("csrfToken");
        var bound = api.application().send("POST", BINDING, csrfHeaders(csrf, null), null);
        assertThat(bound.statusCode()).isEqualTo(204);
        assertThat(bound.body()).isEmpty();
        var cookies = bound.headers().allValues("Set-Cookie").stream().filter(c -> c.startsWith("MW_GUEST_CHECKOUT=")).toList();
        assertThat(cookies).singleElement().asString().contains("HttpOnly", "SameSite=Lax", "Path=/api/checkout")
                .doesNotContain("Max-Age", "Expires");
        var matcher = BINDING_COOKIE.matcher(cookies.getFirst());
        assertThat(matcher.find()).isTrue();
        return new Guest(csrf, matcher.group(1));
    }

    HttpResponse<String> placeGuest(Guest guest, Object body) throws Exception {
        var headers = csrfHeaders(guest.csrf(), guest.binding());
        headers.put("Content-Type", "application/json");
        return api.application().send("POST", GUEST_ORDERS, headers, encode(body));
    }

    /** Ticket 32: the raw send answer for a body (a Map, or a String sent as given) in the guest's checkout context. */
    HttpResponse<String> sendPasswordEmail(Guest guest, Object body) throws Exception {
        var headers = csrfHeaders(guest.csrf(), guest.binding());
        headers.put("Content-Type", "application/json");
        return api.application().send("POST", PASSWORD_EMAIL, headers,
                body instanceof String text ? text : encode(body));
    }

    /** Ticket 32: the exact three-key send body, in contract order. */
    static Map<String, Object> passwordEmail(UUID commandId, String trackingNumber, String password) {
        var body = new LinkedHashMap<String, Object>();
        body.put("commandId", commandId);
        body.put("trackingNumber", trackingNumber);
        body.put("password", password);
        return body;
    }

    /** Ticket 32: the public checkout options read; exactly {@code passwordEmail}. */
    boolean passwordEmailOffered() throws Exception {
        var response = api.send("GET", OPTIONS, (CatalogTestApi.Actor) null, null);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        var body = json(response);
        assertThat(body.keySet()).containsExactly("passwordEmail");
        return (Boolean) body.get("passwordEmail");
    }

    /** Ticket 32: the Admin turns the guest-password email option on or off; answers the stored value. */
    void setPasswordEmail(boolean enabled) throws Exception {
        var response = api.send("PUT", STORE_SETTINGS, admin, Map.of("enabled", enabled));
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(json(response)).isEqualTo(Map.of("enabled", enabled));
    }

    /** Ticket 27: a guest initiation with the binding cookie and CSRF pair; a String body is sent exactly as written. */
    HttpResponse<String> initiateGuest(Guest guest, Object body) throws Exception {
        var headers = csrfHeaders(guest.csrf(), guest.binding());
        headers.put("Content-Type", "application/json");
        return api.application().send("POST", GUEST_PAYMENT_ATTEMPTS, headers, encode(body));
    }

    /** Ticket 27: an account initiation with the actor's Bearer and no CSRF token (the route is exempt). */
    HttpResponse<String> initiateAccount(CatalogTestApi.Actor actor, Object body) throws Exception {
        return api.send("POST", ACCOUNT_PAYMENT_ATTEMPTS, actor, body);
    }

    /** Ticket 27 (4.3): exactly {@code trackingNumber}, {@code attemptKey} and {@code expectedAmount}, in that order. */
    static Map<String, Object> attemptBody(String trackingNumber, UUID attemptKey, String expectedAmount) {
        var body = new LinkedHashMap<String, Object>();
        body.put("trackingNumber", trackingNumber);
        body.put("attemptKey", attemptKey.toString());
        body.put("expectedAmount", expectedAmount);
        return body;
    }

    /** Puts each line into the account cart, in order, through the real cart route. */
    void fillCart(CatalogTestApi.Actor actor, List<Map<String, Object>> lines) throws Exception {
        var carts = new AccountCartApi(api);
        for (var line : lines) {
            assertThat(carts.put(actor, line.get("productId"), (Integer) line.get("quantity")).statusCode())
                    .as("cart line").isEqualTo(200);
        }
    }

    HttpResponse<String> placeAccount(CatalogTestApi.Actor actor, Object body) throws Exception {
        return api.send("POST", ACCOUNT_ORDERS, actor, body);
    }

    /** Ticket 33: the raw history answer; {@code query} is appended as given (empty for none). */
    HttpResponse<String> history(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", ACCOUNT_ORDERS + query, actor, null);
    }

    /** Ticket 33: the raw detail answer for a path segment, sent as given. */
    HttpResponse<String> detail(CatalogTestApi.Actor actor, Object id) throws Exception {
        return api.send("GET", ACCOUNT_ORDERS + "/" + id, actor, null);
    }

    /** Ticket 34: the raw staff queue answer; {@code query} is appended as given (empty for none). */
    HttpResponse<String> staffQueue(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", STAFF_ORDERS + query, actor, null);
    }

    /** Ticket 34: the raw staff detail answer for a path segment, sent as given. */
    HttpResponse<String> staffDetail(CatalogTestApi.Actor actor, Object id) throws Exception {
        return api.send("GET", STAFF_ORDERS + "/" + id, actor, null);
    }

    /** Ticket 34: the raw confirm answer for a path segment and a JSON body, sent as given. */
    HttpResponse<String> staffConfirm(CatalogTestApi.Actor actor, Object id, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + id + "/confirm", actor, body);
    }

    /** Ticket 45: the raw guest-password regeneration answer for a path segment and a JSON body, sent as given. */
    HttpResponse<String> regenerateGuestPassword(CatalogTestApi.Actor actor, Object orderId, Object body)
            throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/guest-password", actor, body);
    }

    /** Ticket 44: the raw staff guest-Order search answer for a JSON body (a Map, or a String sent as given). */
    HttpResponse<String> staffGuestSearch(CatalogTestApi.Actor actor, Object body) throws Exception {
        return api.send("POST", STAFF_GUEST_SEARCH, actor, body);
    }

    /** Ticket 30: a lookup with a fresh CSRF pair and exactly the two contract keys, sent as given. */
    HttpResponse<String> lookupGuest(String trackingNumber, String password) throws Exception {
        return api.application().send("POST", GUEST_LOOKUP, trackingHeaders(csrf(), null, true),
                lookupBody(trackingNumber, password));
    }

    /** Ticket 30: the current tracked Order, carrying the access cookie by hand (none when {@code cookie} is null). */
    HttpResponse<String> trackedOrder(String cookie) throws Exception {
        return api.application().send("GET", GUEST_CURRENT, trackingHeaders(null, cookie, false), null);
    }

    /** Ticket 30: ends access with a fresh CSRF pair, carrying the access cookie by hand. */
    HttpResponse<String> endTracking(String cookie) throws Exception {
        return api.application().send("DELETE", GUEST_CURRENT, trackingHeaders(csrf(), cookie, false), null);
    }

    /** A CSRF token from the bootstrap route. */
    String csrf() throws Exception {
        var bootstrap = api.application().send("GET", "/api/auth/csrf", Map.of(), null);
        assertThat(bootstrap.statusCode()).isEqualTo(200);
        return (String) json(bootstrap).get("csrfToken");
    }

    /** The Cookie, CSRF and Content-Type headers of a tracking request; each part only when given. */
    static Map<String, String> trackingHeaders(String csrf, String accessCookie, boolean jsonBody) {
        var cookies = new ArrayList<String>();
        if (csrf != null) cookies.add("XSRF-TOKEN=" + csrf);
        if (accessCookie != null) cookies.add("MW_GUEST_ORDER=" + accessCookie);
        var headers = new HashMap<String, String>();
        if (!cookies.isEmpty()) headers.put("Cookie", String.join("; ", cookies));
        if (csrf != null) headers.put("X-XSRF-TOKEN", csrf);
        if (jsonBody) headers.put("Content-Type", "application/json");
        return headers;
    }

    static String lookupBody(String trackingNumber, String password) {
        var body = new LinkedHashMap<String, Object>();
        body.put("trackingNumber", trackingNumber);
        body.put("password", password);
        return encode(body);
    }

    /** The {@code MW_GUEST_ORDER} value a response sets, or null when it sets none; never two. */
    static String accessCookie(HttpResponse<String> response) {
        return accessCookie(response.headers().allValues("Set-Cookie"));
    }

    static String accessCookie(List<String> setCookies) {
        var values = setCookies.stream().filter(cookie -> cookie.startsWith("MW_GUEST_ORDER=")).toList();
        assertThat(values).as("access cookies set").hasSizeLessThanOrEqualTo(1);
        if (values.isEmpty()) return null;
        var matcher = ACCESS_COOKIE.matcher(values.getFirst());
        return matcher.lookingAt() ? matcher.group(1) : "";
    }

    static Map<String, String> csrfHeaders(String csrf, String binding) {
        var headers = new HashMap<String, String>();
        headers.put("Cookie", "XSRF-TOKEN=" + csrf + (binding == null ? "" : "; MW_GUEST_CHECKOUT=" + binding));
        headers.put("X-XSRF-TOKEN", csrf);
        return headers;
    }

    String deliveryFee() throws Exception {
        var response = api.send("GET", FEE, (CatalogTestApi.Actor) null, null);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactly("deliveryFee");
        return (String) body.get("deliveryFee");
    }

    /** The total the storefront shows: each line at its public effective price, plus the served Delivery Fee. */
    String expectedTotal(List<Map<String, Object>> lines) throws Exception {
        BigDecimal total = new BigDecimal(deliveryFee());
        for (var line : lines) {
            var price = new BigDecimal((String) priceRoute(api, line.get("productId")).get("price"));
            total = total.add(price.multiply(BigDecimal.valueOf((Integer) line.get("quantity"))));
        }
        return total.toPlainString();
    }

    /** A manual-address placement body whose expected total is read from the public routes now. */
    Map<String, Object> body(UUID placementId, List<Map<String, Object>> lines) throws Exception {
        return body(placementId, lines, "COD");
    }

    /** Ticket 27: the same with {@code paymentMethod} {@code COD} or {@code ONLINE}. */
    Map<String, Object> body(UUID placementId, List<Map<String, Object>> lines, String paymentMethod) throws Exception {
        return body(placementId, lines, address(), expectedTotal(lines), paymentMethod);
    }

    static Map<String, Object> body(UUID placementId, List<Map<String, Object>> lines, Map<String, Object> address,
                                    String expectedTotal) {
        return body(placementId, lines, address, expectedTotal, "COD");
    }

    static Map<String, Object> body(UUID placementId, List<Map<String, Object>> lines, Map<String, Object> address,
                                    String expectedTotal, String paymentMethod) {
        var body = new LinkedHashMap<String, Object>();
        body.put("placementId", placementId);
        body.put("paymentMethod", paymentMethod);
        body.put("lines", lines);
        body.put("address", address);
        body.put("expectedTotal", expectedTotal);
        return body;
    }

    /** The same body with the saved address id in place of the manual address. */
    static Map<String, Object> withSavedAddress(Map<String, Object> body, Object savedAddressId) {
        var saved = new LinkedHashMap<>(body);
        saved.remove("address");
        saved.put("savedAddressId", savedAddressId);
        return saved;
    }

    static Map<String, Object> address() {
        var address = new LinkedHashMap<String, Object>();
        address.put("recipientName", "Recipient " + token());
        address.put("mobile", "017" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000)));
        address.put("addressLine", "House " + token());
        address.put("city", "City " + token());
        return address;
    }

    /**
     * A successful placement: the status, no cookie, and exactly {@code order}, {@code replayed} and, for a new guest
     * Order only, {@code guestPassword} and the boolean {@code passwordEmail} (Ticket 32).
     */
    static Map<String, Object> placed(HttpResponse<String> response, int status, boolean guestPassword) {
        return placed(response, status, guestPassword, "COD", "PLACED");
    }

    /** Ticket 27 (D4): the same, expecting the stored {@code paymentMethod} and Order {@code status}. */
    static Map<String, Object> placed(HttpResponse<String> response, int status, boolean guestPassword,
                                      String paymentMethod, String orderStatus) {
        assertThat(response.statusCode()).as("placement status").isEqualTo(status);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        if (guestPassword) {
            assertThat(body.keySet()).containsExactly("order", "replayed", "guestPassword", "passwordEmail");
            assertThat((String) body.get("guestPassword")).matches(GUEST_PASSWORD);
            assertThat(body.get("passwordEmail")).isInstanceOf(Boolean.class);
        } else assertThat(body.keySet()).containsExactly("order", "replayed");
        assertThat(body.get("replayed")).isEqualTo(status == 200);
        var order = object(body.get("order"));
        assertThat(order.keySet()).containsExactly("trackingNumber", "status", "paymentMethod", "placedAt", "summary");
        assertThat((String) order.get("trackingNumber")).matches(TRACKING);
        assertThat(order).containsEntry("status", orderStatus).containsEntry("paymentMethod", paymentMethod);
        assertThat(object(order.get("summary")).keySet()).containsExactly("items", "saving", "deliveryFee", "total");
        return body;
    }

    static String trackingNumber(Map<String, Object> placed) {
        return (String) object(placed.get("order")).get("trackingNumber");
    }

    /** Every row of the three Ticket 25 tables as text: equal fingerprints mean nothing was written. */
    List<String> fingerprint() throws Exception {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "outbox_events")) {
            rows.addAll(api.database().query("SELECT '" + table + "|' || r::text FROM " + table + " r ORDER BY r::text",
                    row -> row.getString(1)));
        }
        return rows;
    }

    /** The {@code orders} row of a Tracking Number, and its lines, as text. */
    List<String> orderRows(String trackingNumber) throws Exception {
        var rows = new ArrayList<String>(api.database().query("SELECT r::text FROM orders r WHERE tracking_number = ?",
                row -> row.getString(1), trackingNumber));
        rows.addAll(api.database().query("SELECT l::text FROM order_lines l JOIN orders o ON o.id = l.order_id "
                + "WHERE o.tracking_number = ? ORDER BY l.line_number", row -> row.getString(1), trackingNumber));
        return rows;
    }

    long count(String table) throws Exception {
        return api.database().single("SELECT count(*) FROM " + table, Long.class);
    }
}
