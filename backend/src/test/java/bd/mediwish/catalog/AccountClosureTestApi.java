package bd.mediwish.catalog;

import bd.mediwish.closure.ClosureSweep;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 IT helper (T1), widened by Ticket 47 (T5): the closure routes, the synthetic Customer with a known password and a refresh token, the
 * closing fixture of the e2e plan section 5, the R1 fingerprint, and a {@code users}-row gate for the race rows. It
 * reaches the production code only over HTTP and SQL (the only new production type the Ticket 46 tests name is
 * {@code OpenOrderWork}, in {@code AccountClosureIT} and {@code AccountClosureCompletionConcurrencyIT}; the two
 * concurrency classes also call the public {@code ProfileService} and {@code AddressBookService}). Sign-in, refresh, recovery, profile and address calls are raw
 * HTTP because {@code AuthApi} is package-private to {@code bd.mediwish.auth}. The evidence and time guards
 * are asserted by {@code IntegrationHelperGuardTest}; everything that needs the database by the ITs that use it.
 *
 * <p>Ticket 47 adds the completion readers and fixtures of the e2e plan section 5, all keyed by the User id because a
 * completed account no longer has a readable username: {@link #closedState}, {@link #removedData} with
 * {@link #assertRemoved}, {@link #completionAudits}, {@link #sessionReasons}, {@link #retainedEvidence} (byte-for-byte
 * Order-side evidence, refusing an empty Order set), {@link #runClosurePass} (the sweep's explicit pass; the scheduled
 * sweep is off in tests), {@link #restart} (the in-process application with changed properties), the finishing and
 * history fixtures, and {@link #demotedCustomer} (a former staff account, which keeps its username).
 */
final class AccountClosureTestApi {
    static final String CLOSURE = "/api/user/me/closure";
    static final String ACTIVE = "ACTIVE";
    static final String CLOSING = "CLOSURE_REQUESTED";
    static final String CLOSED = "CLOSED";
    /** The unusable password marker a completed account holds ({@code User.CLOSED_PASSWORD}). */
    static final String CLOSED_PASSWORD = "!closed";
    /** The pseudonymised username of a completed Customer: {@code closed:} and the User id without dashes. */
    static final Pattern CLOSED_USERNAME = Pattern.compile("closed:[0-9a-f]{32}");
    static final List<String> VIEW_KEYS = List.of("state", "requestedAt", "openItems");
    static final String ORIGIN = "http://127.0.0.1:3000";
    private static final Pattern REFRESH_COOKIE = Pattern.compile("MW_REFRESH=([A-Za-z0-9_-]+);");
    private static final String JSON_TYPE = "application/json";

    final DiscountTestApi api;
    final CheckoutApi checkout;
    final AccountCartApi carts;
    final ManualReviewTestApi review;
    final DispatchTestApi dispatch;
    final DeliveryOutcomeTestApi outcomes;
    final CancellationTestApi cancels;
    final CodCollectionTestApi collections;
    final RefundTestApi refunds;
    final CancellationRequestTestApi requests;
    final CatalogTestApi.Actor moderator;
    final DispatchTestApi.Person d1;

    AccountClosureTestApi(CheckoutApi checkout) throws Exception {
        this.checkout = checkout;
        this.api = checkout.api();
        this.carts = new AccountCartApi(api);
        this.review = new ManualReviewTestApi(checkout);
        this.dispatch = new DispatchTestApi(review);
        this.outcomes = new DeliveryOutcomeTestApi(dispatch);
        this.cancels = new CancellationTestApi(outcomes);
        this.collections = new CodCollectionTestApi(outcomes);
        this.refunds = new RefundTestApi(collections, outcomes);
        this.requests = new CancellationRequestTestApi(cancels);
        this.moderator = api.actor("MODERATOR");
        this.d1 = dispatch.deliveryPerson();
    }

    // ---- Pure parts ----

    static Map<String, Object> body(Object currentPassword) {
        var body = new LinkedHashMap<String, Object>();
        body.put("currentPassword", currentPassword);
        return body;
    }

    /** A password of exactly {@code length} characters that no account has. */
    static String password(int length) { return "p".repeat(length); }

    /** The stored column's precision: PostgreSQL keeps microseconds. */
    static Instant micros(Instant instant) { return instant.truncatedTo(ChronoUnit.MICROS); }

    /**
     * The request time exactly as the view carries it, parsed and never truncated here: a production answer that keeps
     * nanoseconds must not compare equal to the stored microseconds.
     */
    static Instant requestedAt(Map<String, Object> view) {
        return view.get("requestedAt") == null ? null : Instant.parse((String) view.get("requestedAt"));
    }

    /** The raw {@code requestedAt} text of a view (null while there is no time), for byte-for-byte E1 to E2 checks. */
    static String rawRequestedAt(Map<String, Object> view) { return (String) view.get("requestedAt"); }

    /** A raw request time already has microsecond precision: parsing and truncating it changes nothing. */
    static void assertMicrosecondPrecision(String raw) {
        var parsed = Instant.parse(raw);
        assertThat(parsed).as("requestedAt %s is truncated to microseconds", raw).isEqualTo(micros(parsed));
    }

    /** A {@code 200} closure view: exactly the three keys, a known state and a non-negative integer count. */
    static Map<String, Object> view(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("closure view status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("X-Request-ID")).hasSize(1);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrderElementsOf(VIEW_KEYS);
        assertThat(body.get("state")).isIn(ACTIVE, CLOSING, CLOSED);
        assertThat(body.get("openItems")).isInstanceOf(Integer.class);
        assertThat((Integer) body.get("openItems")).isNotNegative();
        if (ACTIVE.equals(body.get("state"))) assertThat(body.get("requestedAt")).isNull();
        else if (CLOSED.equals(body.get("state"))) {
            // Ticket 47: a completed account always has its request time, and it was completed with nothing open.
            assertThat(body.get("requestedAt")).as("a CLOSED answer carries the request time").isNotNull();
            assertThat(body.get("openItems")).isEqualTo(0);
            assertMicrosecondPrecision((String) body.get("requestedAt"));
        } else if (body.get("requestedAt") != null) assertMicrosecondPrecision((String) body.get("requestedAt"));
        return body;
    }

    static Map<String, Object> view(HttpResponse<String> response, String state, int openItems) {
        var view = view(response);
        assertThat(view).containsEntry("state", state).containsEntry("openItems", openItems);
        return view;
    }

    // ---- Sessions ----

    /** A signed-in User: the account (with its password), the access token and the refresh token of the session. */
    record Session(AccountCartApi.Account account, CatalogTestApi.Actor actor, String refreshToken) {
        UUID id() { return account.userId(); }
        String username() { return account.username(); }
        String password() { return account.password(); }
    }

    /** A fresh Customer with a chosen mobile, signed in once. */
    Session customer(String mobile) throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        return signIn(carts.register("CUSTOMER", mobile, "k46." + suffix + "@example.test"));
    }

    Session customer() throws Exception { return customer(newMobile()); }

    /** A staff member ({@code ADMIN}, {@code MODERATOR} or {@code DELIVERY_PERSON}) with a known password, signed in once. */
    Session staff(String role) throws Exception { return signIn(carts.register(role)); }

    static String newMobile() { return "019" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000)); }

    /** A new session: raw login, capturing the refresh cookie as {@code AuthApi} cannot be used from this package. */
    Session signIn(AccountCartApi.Account account) throws Exception {
        var login = api.application().send("POST", "/api/auth/login", Map.of("Content-Type", JSON_TYPE),
                PublicCartQuoteIT.encode(Map.of("identifier", account.username(), "password", account.password())));
        return session(account, login);
    }

    private Session session(AccountCartApi.Account account, HttpResponse<String> response) {
        assertThat(response.statusCode()).as("sign-in or refresh status").isEqualTo(200);
        var body = json(response);
        String role = (String) object(body.get("user")).get("role");
        String refresh = null;
        for (String cookie : response.headers().allValues("Set-Cookie")) {
            var matcher = REFRESH_COOKIE.matcher(cookie);
            if (matcher.find()) refresh = matcher.group(1);
        }
        assertThat(refresh).as("refresh cookie").isNotNull();
        return new Session(account, new CatalogTestApi.Actor(account.userId(), account.username(),
                (String) body.get("accessToken"), role), refresh);
    }

    private Map<String, String> refreshHeaders(String refreshToken) throws Exception {
        String csrf = checkout.csrf();
        var headers = new HashMap<String, String>();
        headers.put("Cookie", "MW_REFRESH=" + refreshToken + "; XSRF-TOKEN=" + csrf);
        headers.put("X-XSRF-TOKEN", csrf);
        headers.put("Origin", ORIGIN);
        return headers;
    }

    HttpResponse<String> refresh(Session session) throws Exception {
        return api.application().send("POST", "/api/auth/refresh", refreshHeaders(session.refreshToken()), null);
    }

    /** The refreshed session (a new access token and a rotated refresh token). */
    Session refreshed(Session session) throws Exception { return session(session.account(), refresh(session)); }

    HttpResponse<String> logout(Session session) throws Exception {
        return api.application().send("POST", "/api/auth/logout", refreshHeaders(session.refreshToken()), null);
    }

    // ---- The closure routes ----

    /** {@code POST /api/user/me/closure} with {@code {"currentPassword": password}}; no Bearer when {@code actor} is null. */
    HttpResponse<String> request(CatalogTestApi.Actor actor, String password) throws Exception {
        return api.send("POST", CLOSURE, actor, body(password));
    }

    /** The request with a body as given (a Map, or a String sent byte for byte as JSON). */
    HttpResponse<String> send(CatalogTestApi.Actor actor, Object body) throws Exception {
        return api.send("POST", CLOSURE, actor, body);
    }

    /** The request with an explicit media type (none when null) and raw body. */
    HttpResponse<String> raw(CatalogTestApi.Actor actor, String contentType, String body) throws Exception {
        var headers = new HashMap<String, String>();
        if (actor != null) headers.put("Authorization", "Bearer " + actor.token());
        if (contentType != null) headers.put("Content-Type", contentType);
        return api.application().send("POST", CLOSURE, headers, body);
    }

    HttpResponse<String> progress(CatalogTestApi.Actor actor) throws Exception {
        return api.send("GET", CLOSURE, actor, null);
    }

    /** The accepted request: asserts {@code 200} and the view, returns it. */
    Map<String, Object> requested(Session session) throws Exception {
        var shown = view(request(session.actor(), session.password()));
        assertThat(shown).containsEntry("state", CLOSING);
        assertThat(shown.get("requestedAt")).isNotNull();
        return shown;
    }

    // ---- SQL ----

    record ClosureState(String accountState, Instant closureRequestedAt) {}

    ClosureState closureState(UUID userId) throws SQLException {
        return api.database().query("SELECT account_state, closure_requested_at FROM users WHERE id = ?", row -> {
            var at = row.getObject(2, OffsetDateTime.class);
            return new ClosureState(row.getString(1), at == null ? null : at.toInstant());
        }, userId).getFirst();
    }

    /** The stored request time exactly as PostgreSQL keeps it (microseconds, read back untruncated), or null. */
    Instant storedRequestTime(UUID userId) throws SQLException { return closureState(userId).closureRequestedAt(); }

    /** Test-only: the closing state set by SQL, with no request time (the Ticket 11 to 36 route precedent). */
    void closeBySql(UUID userId) throws SQLException {
        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?", userId))
                .isOne();
    }

    long audits(UUID userId, String type) throws SQLException {
        return api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                + "AND event_type = ?", Long.class, userId, type);
    }

    long auditTotal(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ?",
                Long.class, userId);
    }

    /** The current-password attempt counter of the User; zero when there is none. */
    int attempts(UUID userId) throws SQLException {
        var rows = api.database().query("SELECT attempts FROM current_password_attempt_limits WHERE user_id = ?",
                row -> row.getInt(1), userId);
        return rows.isEmpty() ? 0 : rows.getFirst();
    }

    long activeSessions(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL",
                Long.class, userId);
    }

    long outbox(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM outbox_events WHERE order_id IN "
                + "(SELECT id FROM orders WHERE customer_user_id = ?)", Long.class, userId);
    }

    long orderCount(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM orders WHERE customer_user_id = ?", Long.class, userId);
    }

    /** Tables that hang off an Order (by {@code order_id}) and may change when work moves. */
    static final List<String> ORDER_TABLES = List.of("order_lines", "refund_requests", "refunds", "cod_collections",
            "cancellation_requests", "cancellation_request_notes", "order_status_changes", "order_reviews",
            "order_assignments", "outbox_events", "order_revisions");

    /**
     * R1: the User's profile row (without {@code account_state} and {@code closure_requested_at}, the only two columns a
     * request may change, and {@code closed_at}, which Ticket 47 adds and which is null until completion), saved addresses, account cart, Orders with every Order-side table, and the audit count.
     * Equal fingerprints before and after a request mean nothing but those two columns moved.
     */
    List<String> fingerprint(UUID userId) throws Exception {
        var database = api.database();
        var rows = new ArrayList<String>(database.query("SELECT 'user|' || (to_jsonb(u) - 'account_state' "
                + "- 'closure_requested_at' - 'closed_at')::text FROM users u WHERE id = ?", row -> row.getString(1), userId));
        rows.addAll(database.query("SELECT 'address|' || r::text FROM saved_addresses r WHERE user_id = ? "
                + "ORDER BY r::text", row -> row.getString(1), userId));
        rows.addAll(carts.fingerprint(userId));
        rows.addAll(orderSide(userId));
        rows.add("audit|" + auditTotal(userId));
        return rows;
    }

    /** The fingerprint without its audit count (a wrong password writes one counted audit row and nothing else). */
    static List<String> withoutAudit(List<String> fingerprint) {
        return fingerprint.stream().filter(row -> !row.startsWith("audit|")).toList();
    }

    /** Only the profile row of the fingerprint (the "no users row touched" check, state and time excluded). */
    static List<String> userRow(List<String> fingerprint) {
        return fingerprint.stream().filter(row -> row.startsWith("user|")).toList();
    }

    /** The User's Orders and every Order-side row, as text. */
    List<String> orderSide(UUID userId) throws SQLException {
        var database = api.database();
        var rows = new ArrayList<String>(database.query("SELECT 'orders|' || r::text FROM orders r "
                + "WHERE customer_user_id = ? ORDER BY r::text", row -> row.getString(1), userId));
        for (String table : ORDER_TABLES) {
            rows.addAll(database.query("SELECT '" + table + "|' || r::text FROM " + table + " r WHERE order_id IN "
                    + "(SELECT id FROM orders WHERE customer_user_id = ?) ORDER BY r::text",
                    row -> row.getString(1), userId));
        }
        return rows;
    }

    /** The base tables of this run's schema that have a row whose text holds {@code value}. */
    List<String> tablesHolding(String value) throws SQLException {
        var database = api.database();
        var holding = new ArrayList<String>();
        for (String table : database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = "
                + "current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name", row -> row.getString(1))) {
            if (database.single("SELECT count(*) FROM \"" + table + "\" r WHERE strpos(r::text, ?) > 0", Long.class,
                    value) > 0) holding.add(table);
        }
        return holding;
    }

    // ---- The users-row gate ----

    /** A connection holding the User's row {@code FOR UPDATE} (uncommitted), as the Ticket 11 concurrency rows do. */
    Connection holdUser(UUID userId) throws SQLException {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var statement = connection.prepareStatement("SELECT id FROM users WHERE id = ? FOR UPDATE")) {
            statement.setObject(1, userId);
            assertThat(statement.executeQuery().next()).isTrue();
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return connection;
    }

    /** "Closure first": the gate writes the closing state and commits while the command waits behind it. */
    void closeAndRelease(Connection gate, UUID userId) throws SQLException {
        try (var statement = gate.prepareStatement("UPDATE users SET account_state = 'CLOSURE_REQUESTED', "
                + "closure_requested_at = now() WHERE id = ?")) {
            statement.setObject(1, userId);
            assertThat(statement.executeUpdate()).isOne();
        }
        gate.commit();
    }

    static int pid(Connection connection) throws SQLException { return CancellationTestApi.pid(connection); }

    // ---- Restricted commands (e2e plan section 7, IT-46-02 a to d) ----

    Map<String, Object> profile(CatalogTestApi.Actor actor) throws Exception {
        var response = api.send("GET", "/api/user/me/profile", actor, null);
        assertThat(response.statusCode()).isEqualTo(200);
        return json(response);
    }

    private HttpResponse<String> putProfile(CatalogTestApi.Actor actor, Map<String, Object> shown, Object fullName,
                                            Object mobile, Object password) throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("fullName", fullName);
        body.put("email", shown.get("email"));
        body.put("mobile", mobile);
        body.put("dateOfBirth", shown.get("dateOfBirth"));
        body.put("version", shown.get("version"));
        if (password != null) body.put("currentPassword", password);
        return api.send("PUT", "/api/user/me/profile", actor, body);
    }

    HttpResponse<String> editName(CatalogTestApi.Actor actor) throws Exception { return editName(actor, profile(actor)); }

    /**
     * A name-only save of an already read profile: one PUT and no read, so a race row can read first and send only the
     * command while a gate holds the {@code users} row (a GET inside the gated call would wait and then run alone).
     */
    HttpResponse<String> editName(CatalogTestApi.Actor actor, Map<String, Object> shown) throws Exception {
        return putProfile(actor, shown, "Synthetic Name " + UUID.randomUUID().toString().substring(0, 6),
                shown.get("mobile"), null);
    }

    HttpResponse<String> editMobile(Session session) throws Exception {
        var shown = profile(session.actor());
        return putProfile(session.actor(), shown, shown.get("fullName"), newMobile(), session.password());
    }

    /** A mobile change confirmed with the given current password (the Ticket 11 route that shares the attempt window). */
    HttpResponse<String> editMobileWith(CatalogTestApi.Actor actor, String currentPassword) throws Exception {
        var shown = profile(actor);
        return putProfile(actor, shown, shown.get("fullName"), newMobile(), currentPassword);
    }

    Map<String, Object> addressFields(String label, boolean isDefault) {
        var address = CheckoutApi.address();
        var fields = new LinkedHashMap<String, Object>();
        fields.put("label", label);
        fields.put("recipientName", address.get("recipientName"));
        fields.put("mobile", address.get("mobile"));
        fields.put("addressLine", address.get("addressLine"));
        fields.put("city", address.get("city"));
        fields.put("isDefault", isDefault);
        return fields;
    }

    HttpResponse<String> addressCreate(CatalogTestApi.Actor actor, UUID id, boolean isDefault) throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("id", id.toString());
        body.putAll(addressFields("Label " + id.toString().substring(0, 4), isDefault));
        return api.send("POST", "/api/user/me/addresses", actor, body);
    }

    List<Map<String, Object>> addresses(CatalogTestApi.Actor actor) throws Exception {
        var response = api.send("GET", "/api/user/me/addresses", actor, null);
        assertThat(response.statusCode()).isEqualTo(200);
        return items(json(response), "items");
    }

    HttpResponse<String> addressEdit(CatalogTestApi.Actor actor, Map<String, Object> item, boolean isDefault)
            throws Exception {
        var body = addressFields("Edited", isDefault);
        body.put("version", item.get("version"));
        return api.send("PUT", "/api/user/me/addresses/" + item.get("id"), actor, body);
    }

    HttpResponse<String> addressDelete(CatalogTestApi.Actor actor, Map<String, Object> item) throws Exception {
        return api.send("DELETE", "/api/user/me/addresses/" + item.get("id") + "?version=" + item.get("version"),
                actor, null);
    }

    HttpResponse<String> cartMerge(CatalogTestApi.Actor actor, Object productId) throws Exception {
        return carts.merge(actor, UUID.randomUUID(), List.of(PublicCartQuoteIT.line(productId, 1)));
    }

    /** A manual-address placement of the given lines under a new placement id. */
    HttpResponse<String> checkoutTyped(CatalogTestApi.Actor actor, List<Map<String, Object>> lines) throws Exception {
        return checkout.placeAccount(actor, checkout.body(UUID.randomUUID(), lines));
    }

    HttpResponse<String> checkoutSaved(CatalogTestApi.Actor actor, List<Map<String, Object>> lines, Object addressId)
            throws Exception {
        return checkout.placeAccount(actor, CheckoutApi.withSavedAddress(checkout.body(UUID.randomUUID(), lines),
                addressId));
    }

    // ---- The closing fixture (e2e plan section 5) ----

    /**
     * K and what K owns: Orders (built before any request), a saved cart of two lines, one saved address (two when
     * extended), and a guest Order {@code guest} placed signed out with K's mobile as the recipient mobile.
     */
    record Fixture(Session s1, Session s2, String mobile, ManualReviewTestApi.Placed placed,
                   ManualReviewTestApi.Placed refundable, ManualReviewTestApi.Placed cancelled,
                   ManualReviewTestApi.Placed settled, ManualReviewTestApi.Placed placed2,
                   ManualReviewTestApi.Placed out, ManualReviewTestApi.Placed guest, List<UUID> addressIds,
                   List<String> cartProducts) {
        UUID id() { return s1.id(); }
        CatalogTestApi.Actor k() { return s1.actor(); }

        /** K's own Orders of the fixture, none of them the guest Order. */
        List<ManualReviewTestApi.Placed> orders() {
            var all = new ArrayList<ManualReviewTestApi.Placed>(List.of(placed, refundable, cancelled, settled));
            if (placed2 != null) all.add(placed2);
            if (out != null) all.add(out);
            return all;
        }

        int expectedOpenItems() { return placed2 == null ? 2 : 4; }

        /** The saved cart's lines as a placement body takes them. */
        List<Map<String, Object>> cartLines() {
            return cartProducts.stream().map(id -> PublicCartQuoteIT.line(id, 1)).toList();
        }
    }

    Fixture closingFixture() throws Exception { return closingFixture(false); }

    /**
     * {@code closingFixture(extended)}: {@code placed} (inside the cutoff), {@code refundable} (Delivered, collected,
     * a {@code PENDING_REVIEW} customer request), {@code cancelled} (cancelled before collection) and {@code settled}
     * (Delivered and collected, no request): {@code openItems = 2}; extended adds {@code placed2} (Placed) and
     * {@code out} (Out For Delivery): {@code openItems = 4}. The cart is seeded after the Orders because placing an
     * Order empties it. {@code s2} is a second session signed in before any request.
     */
    Fixture closingFixture(boolean extended) throws Exception {
        String mobile = newMobile();
        var s1 = customer(mobile);
        var s2 = signIn(s1.account());
        var k = s1.actor();
        var placed = review.plain(k);
        var refundable = refunds.pendingRequest(k, moderator, d1).order();
        var cancelled = review.plain(k);
        assertThat(cancels.customerCancel(k, cancelled.id()).statusCode()).as("cancel before collection").isEqualTo(200);
        var settled = refunds.collected(k, moderator, d1);
        ManualReviewTestApi.Placed placed2 = null;
        ManualReviewTestApi.Placed out = null;
        if (extended) {
            placed2 = review.plain(k);
            out = outcomes.outOrder(DispatchTestApi.Kind.PLAIN, k, moderator, d1);
        }
        var addressIds = new ArrayList<UUID>();
        for (int i = 0; i < (extended ? 2 : 1); i++) {
            UUID id = UUID.randomUUID();
            assertThat(addressCreate(k, id, i == 0).statusCode()).as("saved address").isEqualTo(201);
            addressIds.add(id);
        }
        var products = List.of(checkout.product("21.00"), checkout.product("34.00"));
        seedCartWithMerge(k, products);
        var guest = guestOrder(mobile);
        return new Fixture(s1, s2, mobile, placed, refundable, cancelled, settled, placed2, out, guest, addressIds,
                products);
    }

    /** A guest Order placed signed out whose recipient mobile is {@code mobile}. */
    ManualReviewTestApi.Placed guestOrder(String mobile) throws Exception {
        var lines = List.of(PublicCartQuoteIT.line(checkout.product("12.50"), 1));
        var address = CheckoutApi.address();
        address.put("mobile", mobile);
        var body = CheckoutApi.body(UUID.randomUUID(), lines, address, checkout.expectedTotal(lines));
        var answer = CheckoutApi.placed(checkout.placeGuest(checkout.guest(), body), 201, true);
        String tracking = CheckoutApi.trackingNumber(answer);
        return new ManualReviewTestApi.Placed(review.orderId(tracking), tracking, (String) answer.get("guestPassword"),
                null);
    }

    /**
     * What no answer and no log line may hold of a closing fixture: the password, the tokens and refresh cookies of both
     * sessions, the mobile, the email, the Tracking Numbers and the address line.
     */
    List<String> secretsOf(Fixture f) throws Exception {
        var secrets = new ArrayList<String>(List.of(f.s1().password(), f.k().token(), f.s2().actor().token(),
                f.s1().refreshToken(), f.s2().refreshToken(), f.mobile()));
        for (var order : f.orders()) secrets.add(order.tracking());
        var email = profile(f.k()).get("email");
        if (email != null) secrets.add(String.valueOf(email));
        secrets.add(CheckoutApi.address().get("addressLine").toString());
        return secrets;
    }

    // ---- Recovery (Ticket 07 routes, raw HTTP) ----

    /** An Admin with a known password, for the recovery check (its own password is the command's confirmation). */
    record Admin(AccountCartApi.Account account, CatalogTestApi.Actor actor) {}

    Admin recoveryAdmin() throws Exception {
        var account = carts.register("ADMIN");
        return new Admin(account, carts.signIn(account));
    }

    /** The Admin records a VERIFIED check for the User and returns the displayed code. */
    String recoveryCode(Admin admin, UUID userId) throws Exception {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("commandId", UUID.randomUUID().toString());
        fields.put("method", "VIDEO_CALL");
        fields.put("outcome", "VERIFIED");
        fields.put("password", admin.account().password());
        var response = api.send("POST", "/api/admin/users/" + userId + "/account-recovery", admin.actor(), fields);
        assertThat(response.statusCode()).as("recovery check").isEqualTo(200);
        return (String) json(response).get("recoveryCode");
    }

    HttpResponse<String> completeRecovery(String username, String code, String newPassword) throws Exception {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("username", username);
        fields.put("recoveryCode", code);
        fields.put("newPassword", newPassword);
        return api.application().send("POST", "/api/auth/account-recovery/complete",
                Map.of("Content-Type", JSON_TYPE), PublicCartQuoteIT.encode(fields));
    }

    /** A fresh synthetic new password inside the 6 to 30 character rule. */
    static String newPassword() { return "recovered-" + UUID.randomUUID().toString().substring(0, 8); }

    // ======================================================================================================
    // Ticket 47: completion (readers keyed by the User id, the sweep pass, fixtures)
    // ======================================================================================================

    /** The expected username of a completed Customer without staff history: {@code closed:<32 hex of the id>}. */
    static String closedUsername(UUID userId) { return "closed:" + userId.toString().replace("-", ""); }

    /** The state, the request time and the completion time of the row (id-keyed: the username is gone after completion). */
    record ClosedState(String accountState, Instant closureRequestedAt, Instant closedAt) {}

    ClosedState closedState(UUID userId) throws SQLException {
        return api.database().query("SELECT account_state, closure_requested_at, closed_at FROM users WHERE id = ?",
                row -> {
                    var requested = row.getObject(2, OffsetDateTime.class);
                    var closed = row.getObject(3, OffsetDateTime.class);
                    return new ClosedState(row.getString(1), requested == null ? null : requested.toInstant(),
                            closed == null ? null : closed.toInstant());
                }, userId).getFirst();
    }

    /** The stored completion time exactly as PostgreSQL keeps it (microseconds), or null. */
    Instant storedClosedAt(UUID userId) throws SQLException { return closedState(userId).closedAt(); }

    /** Every place completion removes personal data from, as one read (all of it empty or null after completion). */
    record RemovedData(String mobile, String email, String fullName, LocalDate dateOfBirth, String username,
                       String passwordHash, long addresses, long addressChanges, long attemptRows, long cartLines,
                       long cartMerges, long activeSessions, long liveRecoveryCodes) {}

    RemovedData removedData(UUID userId) throws SQLException {
        var database = api.database();
        var profile = database.query("SELECT mobile, email, full_name, date_of_birth, username, password_hash "
                + "FROM users WHERE id = ?", row -> new String[] {row.getString(1), row.getString(2),
                row.getString(3), row.getString(4), row.getString(5), row.getString(6)}, userId).getFirst();
        return new RemovedData(profile[0], profile[1], profile[2], profile[3] == null ? null : LocalDate.parse(profile[3]),
                profile[4], profile[5],
                count("saved_addresses", "user_id", userId), count("saved_address_changes", "user_id", userId),
                count("current_password_attempt_limits", "user_id", userId), count("cart_lines", "user_id", userId),
                count("cart_merges", "user_id", userId), activeSessions(userId), liveRecoveryCodes(userId));
    }

    private long count(String table, String column, UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM " + NotificationTestApi.checkedTable(table) + " WHERE "
                + NotificationTestApi.checkedTable(column) + " = ?", Long.class, userId);
    }

    /** Recovery checks of the User whose code is still live (a hash is kept until the code ends). */
    long liveRecoveryCodes(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND code_hash IS NOT NULL", Long.class, userId);
    }

    /**
     * C4 for a completed Customer: no contact, name or birth date; username {@code closed:<hex>}; the password marker;
     * no address, address-change, attempt, cart or merge row; no active session; no live recovery code.
     */
    void assertRemoved(UUID userId) throws SQLException {
        var removed = removedData(userId);
        assertThat(removed.username()).as("pseudonymised username").matches(CLOSED_USERNAME)
                .isEqualTo(closedUsername(userId));
        assertRemovedData(removed);
    }

    /** C4 and C14: as {@link #assertRemoved(UUID)}, but the account keeps its username (a former staff account). */
    void assertRemovedKeepingUsername(UUID userId, String username) throws SQLException {
        var removed = removedData(userId);
        assertThat(removed.username()).as("a former staff account keeps its username").isEqualTo(username);
        assertRemovedData(removed);
    }

    private static void assertRemovedData(RemovedData removed) {
        assertThat(removed.mobile()).as("mobile").isNull();
        assertThat(removed.email()).as("email").isNull();
        assertThat(removed.fullName()).as("full name").isNull();
        assertThat(removed.dateOfBirth()).as("date of birth").isNull();
        assertThat(removed.passwordHash()).as("password marker").isEqualTo(CLOSED_PASSWORD);
        assertThat(removed.addresses()).as("saved addresses").isZero();
        assertThat(removed.addressChanges()).as("saved address changes").isZero();
        assertThat(removed.attemptRows()).as("current-password attempt row").isZero();
        assertThat(removed.cartLines()).as("cart lines").isZero();
        assertThat(removed.cartMerges()).as("cart merges").isZero();
        assertThat(removed.activeSessions()).as("active sessions").isZero();
        assertThat(removed.liveRecoveryCodes()).as("live recovery codes").isZero();
    }

    /** One {@code ACCOUNT_CLOSED} audit row per completion, with the subject and no session. */
    long completionAudits(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                + "AND event_type = 'ACCOUNT_CLOSED' AND session_id IS NULL", Long.class, userId);
    }

    /** The revocation reason of every session of the User (null for an active one), oldest first. */
    List<String> sessionReasons(UUID userId) throws SQLException {
        return api.database().query("SELECT revoked_reason FROM user_sessions WHERE user_id = ? "
                + "ORDER BY created_at, id", row -> row.getString(1), userId);
    }

    /** Asserts a {@code 200} immediate-completion answer and that its time is the stored request and completion time. */
    Map<String, Object> closedView(HttpResponse<String> response, UUID userId) throws SQLException {
        var shown = view(response, CLOSED, 0);
        var stored = closedState(userId);
        assertThat(stored.accountState()).isEqualTo(CLOSED);
        assertThat(requestedAt(shown)).as("requestedAt equals the stored request time")
                .isEqualTo(stored.closureRequestedAt());
        assertThat(stored.closedAt()).as("closed_at equals the request time on the immediate path")
                .isEqualTo(stored.closureRequestedAt());
        return shown;
    }

    // ---- Retained evidence (C5) ----

    /** Evidence of every Order of the User, deliveries included, none skipped, an empty Order set refused. */
    List<String> retainedEvidence(UUID userId) throws SQLException {
        return retainedEvidence(userId, Set.of(), true, false);
    }

    /**
     * C5 fingerprint: for each of the User's Orders (minus {@code skip}) the Order row, its lines, collections, refund
     * rows, cancellation rows, status changes, reviews, assignments, revisions and outbox rows, as text; with
     * {@code deliveries} also the notification delivery rows of those events (only where the notification worker is
     * off). Refuses an empty Order set unless {@code allowEmpty}, so two empty reads cannot pass as equal.
     */
    List<String> retainedEvidence(UUID userId, Set<UUID> skip, boolean deliveries, boolean allowEmpty)
            throws SQLException {
        var ids = new ArrayList<>(api.database().query("SELECT id FROM orders WHERE customer_user_id = ? ORDER BY id",
                row -> row.getObject(1, UUID.class), userId));
        ids.removeAll(skip);
        requireEvidenceOrders(ids, allowEmpty);
        var rows = new ArrayList<String>();
        if (ids.isEmpty()) return rows;
        String in = idList(ids);
        var database = api.database();
        rows.addAll(database.query("SELECT 'orders|' || r::text FROM orders r WHERE id IN (" + in
                + ") ORDER BY r::text", row -> row.getString(1)));
        for (String table : ORDER_TABLES) {
            rows.addAll(database.query("SELECT '" + table + "|' || r::text FROM " + table + " r WHERE order_id IN ("
                    + in + ") ORDER BY r::text", row -> row.getString(1)));
        }
        if (deliveries) {
            rows.addAll(database.query("SELECT 'notification_deliveries|' || d::text FROM notification_deliveries d "
                    + "WHERE d.outbox_event_id IN (SELECT id FROM outbox_events WHERE order_id IN (" + in
                    + ")) ORDER BY d::text", row -> row.getString(1)));
        }
        return rows;
    }

    /** The guard of {@link #retainedEvidence}: an empty Order set is refused unless the caller allows it. */
    static void requireEvidenceOrders(List<UUID> orders, boolean allowEmpty) {
        if (orders.isEmpty() && !allowEmpty) {
            throw new IllegalStateException("retainedEvidence read no Orders: an empty comparison proves nothing");
        }
    }

    /** UUIDs only, quoted: {@code UUID.toString()} cannot carry SQL. */
    static String idList(List<UUID> ids) {
        return ids.stream().map(id -> "'" + id + "'").collect(Collectors.joining(","));
    }

    // ---- The sweep and the application ----

    /** One explicit {@code ClosureSweep} pass (the scheduled sweep is off in tests); fetches the bean each time. */
    void runClosurePass() { api.application().bean(ClosureSweep.class).runOnce(); }

    /** Restarts the in-process application with changed properties; schema, Users and sessions are kept. */
    void restart(Map<String, Object> changes) {
        api.application().restart(changes);
        api.today(DiscountTestApi.TODAY); // The restart owns a new calendar bean.
    }

    /** Polls until the User is {@code CLOSED} (15 s), for the scheduled-sweep rows; fails with the last state. */
    void awaitClosed(UUID userId) throws Exception {
        MonitoringTestApi.awaitUntil(() -> CLOSED.equals(closedState(userId).accountState()), "completion of the account");
    }

    // ---- Fixtures (e2e plan section 5; all Orders are built before any request) ----

    /** The Admin actor of the checkout helper: records refunds. */
    CatalogTestApi.Actor admin() { return checkout.admin(); }

    /** Moderator approves the pending request at its full amount, Admin records the refund (Tickets 35, 36). */
    void resolveRefund(RefundTestApi.Pending pending) throws Exception {
        String amount = CodCollectionTestApi.text(pending.paid());
        refunds.approved(moderator, pending.id(), amount);
        refunds.recordedRefund(admin(), pending.id(), amount, null);
    }

    /** Moderator rejects the pending request (Ticket 35). */
    void rejectRefund(RefundTestApi.Pending pending) throws Exception {
        refunds.rejected(moderator, pending.id(), RefundTestApi.REJECTION);
    }

    /** Moderator records the full payable total on a Delivered Order (Ticket 42). */
    void collect(ManualReviewTestApi.Placed order) throws Exception {
        refunds.record(moderator, order.id(), null, null);
    }

    /**
     * K for the I1 rows: {@code refundable} (Delivered, collected, a {@code PENDING_REVIEW} request), {@code uncollected}
     * (Delivered, no collection) and {@code settled} (Delivered, collected, no request; open count 0): {@code
     * openItems = 2}. Three saved addresses with change rows, a two-line cart, two sessions, and a guest Order
     * {@code guest} carrying K's mobile.
     */
    record Finishing(Session s1, Session s2, String mobile, RefundTestApi.Pending refundable,
                     ManualReviewTestApi.Placed uncollected, ManualReviewTestApi.Placed settled,
                     ManualReviewTestApi.Placed guest, List<UUID> addressIds, List<String> cartProducts) {
        UUID id() { return s1.id(); }
        CatalogTestApi.Actor k() { return s1.actor(); }
        int expectedOpenItems() { return 2; }
        List<ManualReviewTestApi.Placed> orders() { return List.of(refundable.order(), uncollected, settled); }
    }

    Finishing finishingFixture() throws Exception {
        String mobile = newMobile();
        var s1 = customer(mobile);
        var s2 = signIn(s1.account());
        var k = s1.actor();
        var refundable = refunds.pendingRequest(k, moderator, d1);
        var uncollected = collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, k, moderator, d1);
        var settled = refunds.collected(k, moderator, d1);
        var addressIds = savedAddresses(k, 3);
        var products = seedCart(k);
        return new Finishing(s1, s2, mobile, refundable, uncollected, settled, guestOrder(mobile), addressIds, products);
    }

    /**
     * K for the immediate rows with history: {@code settled} (Delivered, collected), {@code cancelled} (cancelled
     * before collection) and {@code rejected} (Delivered, collected, a {@code REJECTED} request): count 0, so the
     * request completes at once. Addresses, cart, sessions and the guest Order as {@link Finishing}.
     */
    record History(Session s1, Session s2, String mobile, ManualReviewTestApi.Placed settled,
                   ManualReviewTestApi.Placed cancelled, ManualReviewTestApi.Placed rejected,
                   ManualReviewTestApi.Placed guest, List<UUID> addressIds, List<String> cartProducts) {
        UUID id() { return s1.id(); }
        CatalogTestApi.Actor k() { return s1.actor(); }
        List<ManualReviewTestApi.Placed> orders() { return List.of(settled, cancelled, rejected); }
    }

    History historyFixture() throws Exception {
        String mobile = newMobile();
        var s1 = customer(mobile);
        var s2 = signIn(s1.account());
        var k = s1.actor();
        var settled = refunds.collected(k, moderator, d1);
        var cancelled = review.plain(k);
        assertThat(cancels.customerCancel(k, cancelled.id()).statusCode()).as("cancel before collection").isEqualTo(200);
        var request = refunds.pendingRequest(k, moderator, d1);
        rejectRefund(request);
        var addressIds = savedAddresses(k, 3);
        var products = seedCart(k);
        return new History(s1, s2, mobile, settled, cancelled, request.order(), guestOrder(mobile), addressIds, products);
    }

    // ---- A waiting account and barrier races ----

    /** A waiting account's identity and what it held before any pass, for "nothing changed" comparisons. */
    record Waiting(Session s1, Session s2, RemovedData data, List<String> reasons) {
        UUID id() { return s1.id(); }
    }

    /** A Customer with nothing open, closing by SQL, with two addresses, a cart line and two sessions. */
    Waiting waiting() throws Exception {
        var s1 = customer();
        var s2 = signIn(s1.account());
        seedData(s1.actor());
        return closing(s1, s2);
    }

    /** Two saved addresses, a cart merge and a cart line: rows for a completion to remove. */
    void seedData(CatalogTestApi.Actor k) throws Exception {
        for (int i = 0; i < 2; i++) {
            assertThat(addressCreate(k, UUID.randomUUID(), i == 0).statusCode()).as("saved address").isEqualTo(201);
        }
        String product = checkout.product("21.00");
        assertThat(carts.merge(k, UUID.randomUUID(), List.of(PublicCartQuoteIT.line(product, 1))).statusCode())
                .as("cart merge (a cart_merges row to remove)").isEqualTo(200);
        carts.seedLines(k, List.of(product));
    }

    /** Sets the account of {@code s1} closing by SQL after checking the fixture holds what {@link #seedData} adds. */
    Waiting closing(Session s1, Session s2) throws Exception {
        closeBySql(s1.id());
        var data = removedData(s1.id());
        assertThat(data.addresses()).as("fixture: addresses").isEqualTo(2);
        assertThat(data.cartLines()).as("fixture: cart").isOne();
        assertThat(data.cartMerges()).as("fixture: cart merge").isOne();
        assertThat(data.activeSessions()).as("fixture: sessions").isEqualTo(2);
        return new Waiting(s1, s2, data, sessionReasons(s1.id()));
    }

    record Pair<A, B>(A first, B second) {}

    /** Two calls released together by a barrier; answers in argument order. */
    static <A, B> Pair<A, B> race(Callable<A> first, Callable<B> second) throws Exception {
        try (var executor = Executors.newFixedThreadPool(2)) {
            var gate = new CyclicBarrier(2);
            var one = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return first.call(); });
            var two = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return second.call(); });
            return new Pair<>(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
        }
    }

    private List<UUID> savedAddresses(CatalogTestApi.Actor k, int count) throws Exception {
        var ids = new ArrayList<UUID>();
        for (int i = 0; i < count; i++) {
            UUID id = UUID.randomUUID();
            assertThat(addressCreate(k, id, i == 0).statusCode()).as("saved address").isEqualTo(201);
            ids.add(id);
        }
        assertThat(count("saved_address_changes", "user_id", k.userId())).as("address change rows exist").isPositive();
        return ids;
    }

    private List<String> seedCart(CatalogTestApi.Actor k) throws Exception {
        var products = List.of(checkout.product("21.00"), checkout.product("34.00"));
        seedCartWithMerge(k, products);
        return products;
    }

    /**
     * The saved cart's lines, after one guest-cart merge of the first Product: the account has a {@code cart_merges}
     * row, so "no merge row after completion" can fail (the merged Product is one of the seeded lines).
     */
    private void seedCartWithMerge(CatalogTestApi.Actor k, List<String> products) throws Exception {
        assertThat(carts.merge(k, UUID.randomUUID(), List.of(PublicCartQuoteIT.line(products.getFirst(), 1)))
                .statusCode()).as("cart merge").isEqualTo(200);
        assertThat(carts.merges(k.userId())).as("fixture: one cart merge row").isOne();
        carts.seedLines(k, products);
    }

    /**
     * A Moderator or DeliveryPerson demoted to Customer by the Admin through the real role route (a
     * {@code user_role_changes} row targets it, so completion keeps its username, C14), signed in again as a Customer.
     */
    Session demotedCustomer(String fromRole) throws Exception { return demote(formerStaff(fromRole)); }

    /** A staff member of {@code role} with a known password, for a case that demotes it later. */
    DispatchTestApi.Person formerStaff(String role) throws Exception { return dispatch.person(role); }

    /** Demotes the person to Customer and signs it in again as a Customer. */
    Session demote(DispatchTestApi.Person person) throws Exception {
        dispatch.changeRole(admin(), person.id(), "CUSTOMER");
        return signIn(person.account());
    }
}
