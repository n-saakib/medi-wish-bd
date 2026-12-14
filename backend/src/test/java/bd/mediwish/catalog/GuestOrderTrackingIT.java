package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestDatabase;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.CheckoutApi.TRACKING;
import static bd.mediwish.catalog.CheckoutApi.accessCookie;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.OrderHistoryIT.page;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 30 IT-1 (I1): guest Order tracking on real PostgreSQL. The correct pair opens only its own Order with every
 * stored line, the totals and the snapshot (C1, C2); crossed, unknown, account-Order and wrong-password lookups answer
 * one identical {@code 401} without a cookie (C3); a version increment or a regeneration revokes derived access, and an
 * expired token is refused (C8, C9); access survives a restart and later catalog edits, and ending it clears the cookie
 * (C10, C11, C12); nothing creates or touches an account or session (C13). Runs on the shared app with
 * {@code TestDatabase}'s lookup limits of 1000; each case places its own Orders. Secrets are compared, never printed.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderTrackingIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private AccountCartApi carts;

    /** A placed guest Order: its Tracking Number, its shown password and the placement answer. */
    record Placed(String trackingNumber, String password, Map<String, Object> order, Map<String, Object> address) {
        @Override
        public String toString() {
            return "Placed[redacted]";
        }
    }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        carts = new AccountCartApi(api);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1: C1, C2, C3, C13
    @Test
    void eachPairOpensOnlyItsOwnOrderAndEveryOtherLookupFailsTheSame() throws Exception {
        String mobile = mobile();
        var a = placeGuest(checkout, List.of(line(checkout.product("19.00"), 1)), mobile);
        var b = placeGuest(checkout, List.of(line(checkout.product("7.50"), 2)), mobile);
        var customer = api.actor("CUSTOMER");
        var accountLines = List.of(line(checkout.product("11.00"), 1));
        checkout.fillCart(customer, accountLines);
        String account = trackingNumber(placed(checkout.placeAccount(customer,
                checkout.body(UUID.randomUUID(), accountLines)), 201, false));
        var counts = accountCounts();

        String aCookie = open(checkout, a.trackingNumber(), a.password());
        assertThat(trackedMatchesStored(tracked(checkout.trackedOrder(aCookie)), a)).isTrue();
        String bCookie = open(checkout, b.trackingNumber(), b.password());
        assertThat(trackedMatchesStored(tracked(checkout.trackedOrder(bCookie)), b)).isTrue();
        assertThat(tracked(checkout.trackedOrder(aCookie)).get("trackingNumber")).isEqualTo(a.trackingNumber());

        // Display forms: lower case, no hyphens, surrounding spaces.
        String typed = open(checkout, " " + a.trackingNumber().toLowerCase(Locale.ROOT) + " ",
                a.password().replace("-", "").toLowerCase(Locale.ROOT));
        assertThat(tracked(checkout.trackedOrder(typed)).get("trackingNumber")).isEqualTo(a.trackingNumber());

        var bodies = new ArrayList<String>();
        for (String[] pair : new String[][] {
                {a.trackingNumber(), b.password()},
                {b.trackingNumber(), a.password()},
                {unknownTrackingNumber(api.database()), a.password()},
                {account, a.password()},
                {a.trackingNumber(), wrongPassword(a.password())}}) {
            var refused = checkout.lookupGuest(pair[0], pair[1]);
            assertError(refused, 401, "AUTHENTICATION_FAILED");
            assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
            bodies.add(refused.body().replace(refused.headers().firstValue("X-Request-ID").orElseThrow(), ""));
        }
        assertThat(bodies).containsOnly(bodies.getFirst());
        assertThat(accountCounts()).as("no user, session or refresh row").isEqualTo(counts);
    }

    // IT-1: C8, C9
    @Test
    void aVersionIncrementOrRegenerationRevokesAccessAndAnExpiredTokenIsRefused() throws Exception {
        String product = checkout.product("13.00");
        var a = placeGuest(checkout, List.of(line(product, 1)), mobile());
        var donor = placeGuest(checkout, List.of(line(product, 1)), mobile());
        String before = open(checkout, a.trackingNumber(), a.password());
        tracked(checkout.trackedOrder(before));

        assertThat(api.database().update("UPDATE orders SET guest_credential_version = guest_credential_version + 1 "
                + "WHERE tracking_number = ?", a.trackingNumber())).isOne();
        assertError(checkout.trackedOrder(before), 401, "AUTHENTICATION_REQUIRED");
        String after = open(checkout, a.trackingNumber(), a.password());
        assertThat(trackedMatchesStored(tracked(checkout.trackedOrder(after)), a)).isTrue();
        assertError(checkout.trackedOrder(before), 401, "AUTHENTICATION_REQUIRED");

        // A simulated regeneration (Ticket 45): a new verifier (the donor's) and the version incremented together.
        assertThat(api.database().update("UPDATE orders SET guest_password_verifier = (SELECT guest_password_verifier "
                + "FROM orders WHERE tracking_number = ?), guest_credential_version = guest_credential_version + 1 "
                + "WHERE tracking_number = ?", donor.trackingNumber(), a.trackingNumber())).isOne();
        assertError(checkout.trackedOrder(after), 401, "AUTHENTICATION_REQUIRED");
        assertError(checkout.lookupGuest(a.trackingNumber(), a.password()), 401, "AUTHENTICATION_FAILED");
        String regenerated = open(checkout, a.trackingNumber(), donor.password());
        assertThat(tracked(checkout.trackedOrder(regenerated)).get("trackingNumber")).isEqualTo(a.trackingNumber());

        // Tokens forged with the test secret for the current version: a live one is accepted (the positive control),
        // and the same token with only iat and exp in the past is refused.
        var current = api.database().query("SELECT id, guest_credential_version FROM orders WHERE tracking_number = ?",
                row -> new Object[] {row.getObject(1, UUID.class), row.getInt(2)}, a.trackingNumber()).getFirst();
        Instant now = Instant.now();
        String live = forged(current, now.minusSeconds(60));
        assertThat(tracked(checkout.trackedOrder(live)).get("trackingNumber")).isEqualTo(a.trackingNumber());
        String expired = forged(current, now.minusSeconds(3600));
        assertError(checkout.trackedOrder(expired), 401, "AUTHENTICATION_REQUIRED");
        assertError(checkout.trackedOrder(regenerated + "x"), 401, "AUTHENTICATION_REQUIRED");
        assertError(checkout.trackedOrder(null), 401, "AUTHENTICATION_REQUIRED");
    }

    // IT-1: C10, C11, C12
    @Test
    void accessSurvivesARestartAndCatalogEditsAndEndingItClearsTheCookie() throws Exception {
        var admin = checkout.admin();
        var product = checkout.listed("EQUIPMENT", "21.00", null);
        var a = placeGuest(checkout, List.of(line(product.get("id"), 3)), mobile());
        String cookie = open(checkout, a.trackingNumber(), a.password());
        String shown = checkout.trackedOrder(cookie).body();
        tracked(checkout.trackedOrder(cookie));

        var current = api.price(admin, api.get(admin, UUID.fromString((String) product.get("id"))), "25.00");
        api.edit(admin, current, Map.of("name", "Renamed " + token()));
        assertThat(checkout.trackedOrder(cookie).body()).as("catalog edits leave the view unchanged").isEqualTo(shown);
        assertThat(checkout.trackedOrder(cookie).body()).as("a reload reads the same").isEqualTo(shown);

        api.restart(TODAY);
        assertThat(checkout.trackedOrder(cookie).body()).as("a stateless token survives a restart").isEqualTo(shown);

        var ended = checkout.endTracking(cookie);
        assertThat(ended.statusCode()).isEqualTo(204);
        assertThat(ended.body()).isEmpty();
        assertThat(accessCookie(ended)).as("the access cookie is cleared").isEmpty();
        assertThat(ended.headers().allValues("Set-Cookie")).singleElement().asString()
                .contains("Max-Age=0", "Path=/api/guest-orders", "HttpOnly", "SameSite=Strict");
        // D13: ending access only clears the browser's cookie; the token itself stays valid until its exp.
    }

    // Ticket 37 (cross-30-37): a rejected guest Order tracks as Cancelled, with no review data or reason.
    @Test
    void aRejectedGuestOrderTracksAsCancelled() throws Exception {
        var review = new ManualReviewTestApi(checkout);
        var order = review.flagged(null);
        assertThat(review.reject(api.actor("MODERATOR"), order.id(), 0, "Synthetic tracking reason").statusCode())
                .isEqualTo(200);

        var current = checkout.trackedOrder(open(checkout, order.tracking(), order.guestPassword()));
        assertThat(tracked(current)).containsEntry("status", "CANCELLED");
        assertThat(current.body()).doesNotContain("Synthetic tracking reason", "review", "reason");
    }

    // IT-1: C13
    @Test
    void trackingNeverTouchesAnAccountAndALaterRegistrationSeesNoHistory() throws Exception {
        String mobile = mobile();
        var a = placeGuest(checkout, List.of(line(checkout.product("9.00"), 1)), mobile);
        var registered = carts.register("CUSTOMER", mobile, "tracking." + token() + "@example.test");
        var signedIn = carts.signIn(registered);
        String history = checkout.history(signedIn, "").body();
        assertThat(page(checkout.history(signedIn, ""))).containsEntry("totalItems", 0);
        var counts = accountCounts();

        // A signed-in browser may track a guest Order: the Bearer token is neither read nor changed.
        var headers = CheckoutApi.trackingHeaders(checkout.csrf(), null, true);
        headers.put("Authorization", "Bearer " + signedIn.token());
        var lookup = api.application().send("POST", CheckoutApi.GUEST_LOOKUP, headers,
                CheckoutApi.lookupBody(a.trackingNumber(), a.password()));
        assertThat(lookup.statusCode()).isEqualTo(204);
        assertThat(lookup.headers().allValues("Set-Cookie")).singleElement().asString().startsWith("MW_GUEST_ORDER=");
        String cookie = accessCookie(lookup);
        tracked(checkout.trackedOrder(cookie));
        assertThat(checkout.history(signedIn, "").body()).as("the Order never joins the account").isEqualTo(history);

        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                registered.userId())).isOne();
        try {
            assertThat(tracked(checkout.trackedOrder(open(checkout, a.trackingNumber(), a.password())))
                    .get("trackingNumber")).isEqualTo(a.trackingNumber());
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", registered.userId());
        }
        assertThat(accountCounts()).isEqualTo(counts);
        assertThat(api.database().single("SELECT customer_user_id IS NULL FROM orders WHERE tracking_number = ?",
                Boolean.class, a.trackingNumber())).isTrue();
    }

    /** A guest Order access token for {@code current} (id, version), signed with the test secret, living 30 minutes. */
    private static String forged(Object[] current, Instant issued) {
        return Jwts.builder().issuer("medi-wish").audience().add("medi-wish-guest-order").and()
                .subject(current[0].toString()).claim("typ", "guest-order+jwt").claim("ver", current[1])
                .issuedAt(Date.from(issued)).expiration(Date.from(issued.plusSeconds(1800)))
                .signWith(Keys.hmacShaKeyFor(Decoders.BASE64.decode((String) TestDatabase.syntheticAuthProperties()
                        .get("app.auth.jwt-secret"))), Jwts.SIG.HS256).compact();
    }

    /** A new guest Order with these lines and mobile, through the real binding and placement routes. */
    static Placed placeGuest(CheckoutApi checkout, List<Map<String, Object>> lines, String mobile) throws Exception {
        var address = CheckoutApi.address();
        address.put("mobile", mobile);
        var body = placed(checkout.placeGuest(checkout.guest(), CheckoutApi.body(UUID.randomUUID(), lines, address,
                checkout.expectedTotal(lines))), 201, true);
        return new Placed(trackingNumber(body), (String) body.get("guestPassword"), object(body.get("order")), address);
    }

    /** A successful lookup: {@code 204}, no body, exactly one Set-Cookie, the access cookie; returns its value. */
    static String open(CheckoutApi checkout, String trackingNumber, String password) throws Exception {
        var response = checkout.lookupGuest(trackingNumber, password);
        assertThat(response.statusCode()).as("lookup status").isEqualTo(204);
        assertThat(response.body()).isEmpty();
        assertThat(response.headers().allValues("Set-Cookie")).singleElement().asString()
                .contains("Path=/api/guest-orders", "HttpOnly", "SameSite=Strict").doesNotContain("Max-Age", "Expires");
        String cookie = accessCookie(response);
        assertThat(cookie).isNotEmpty();
        return cookie;
    }

    /** A {@code 200} tracked Order: exactly the D11 keys at every level, no cookie set. */
    static Map<String, Object> tracked(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("tracked status").isEqualTo(200);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        // Ticket 38 adds the cancellation option after the status; Ticket 35 A6 (W21): payment follows delivery.
        assertThat(body.keySet()).containsExactly("trackingNumber", "status", "cancellation", "paymentMethod",
                "placedAt", "lines", "summary", "delivery", "payment");
        assertThat((String) body.get("trackingNumber")).matches(TRACKING);
        for (var line : items(body, "lines"))
            assertThat(line.keySet()).containsExactly("name", "saleUnit", "quantity", "originalQuantity", "unitPrice",
                    "lineTotal");
        assertThat(object(body.get("summary")).keySet()).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        assertThat(object(body.get("delivery")).keySet())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        OrderHistoryIT.customerPayment(body.get("payment"));
        return body;
    }

    /** True when the view is exactly the placement answer, the typed address and every stored line, in order. */
    private boolean trackedMatchesStored(Map<String, Object> tracked, Placed placed) throws Exception {
        var lines = api.database().query("SELECT l.name, l.sale_unit, l.quantity, l.unit_price::text, "
                + "l.line_total::text FROM order_lines l JOIN orders o ON o.id = l.order_id "
                + "WHERE o.tracking_number = ? ORDER BY l.line_number", row -> {
                    var stored = new LinkedHashMap<String, Object>();
                    stored.put("name", row.getString(1));
                    stored.put("saleUnit", row.getString(2));
                    stored.put("quantity", row.getInt(3));
                    stored.put("originalQuantity", row.getInt(3));
                    stored.put("unitPrice", row.getString(4));
                    stored.put("lineTotal", row.getString(5));
                    return stored;
                }, placed.trackingNumber());
        String placedAt = api.database().single("SELECT placed_at FROM orders WHERE tracking_number = ?",
                OffsetDateTime.class, placed.trackingNumber()).toInstant().toString();
        return tracked.get("trackingNumber").equals(placed.trackingNumber())
                && "PLACED".equals(tracked.get("status")) && "COD".equals(tracked.get("paymentMethod"))
                && placedAt.equals(tracked.get("placedAt")) && placed.order().get("placedAt").equals(placedAt)
                && tracked.get("summary").equals(withOriginalTotal(placed.order().get("summary")))
                && tracked.get("delivery").equals(placed.address())
                && !lines.isEmpty() && items(tracked, "lines").equals(lines);
    }

    /** Ticket 39: the placement answer's four-key summary; an unrevised Order's view adds its original total. */
    private static Map<String, Object> withOriginalTotal(Object placed) {
        var summary = new LinkedHashMap<>(object(placed));
        summary.put("originalTotal", summary.get("total"));
        return summary;
    }

    private List<Long> accountCounts() throws Exception {
        var counts = new ArrayList<Long>();
        for (String table : List.of("users", "user_sessions", "user_session_refresh_tokens"))
            counts.add(checkout.count(table));
        return counts;
    }

    static String mobile() {
        return "013" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
    }

    /** A well-formed Tracking Number that no Order in this schema holds. */
    static String unknownTrackingNumber(TestDatabase database) throws Exception {
        while (true) {
            String tracking = "MW-" + String.format("%04d", ThreadLocalRandom.current().nextInt(10_000)) + "-ZZZZ";
            if (database.single("SELECT count(*) FROM orders WHERE tracking_number = ?", Long.class, tracking) == 0)
                return tracking;
        }
    }

    /** The same shape with one symbol changed. */
    static String wrongPassword(String password) {
        char last = password.charAt(password.length() - 1);
        return password.substring(0, password.length() - 1) + (last == '0' ? '1' : '0');
    }
}
