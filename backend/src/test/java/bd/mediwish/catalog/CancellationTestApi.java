package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestDatabase;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.GUEST_CURRENT;
import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.TRACKING;
import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 shared IT helper (e2e plan section 5): the customer, guest and staff cancel commands as an actor, the
 * cutoff read and write, the exact section 4.2–4.4 projections, a builder for an Order in each of the eight statuses,
 * the section 5 matrix as expected values, and SQL readers for the {@code CANCELLED} status row, the cutoff audit and
 * a settings-row blocker on its own JDBC connection. Everything goes through the real HTTP API and real PostgreSQL;
 * no production type is used, so the ITs compile before the Ticket 38 implementation exists. Reasons are asserted by
 * equality or length only and are never printed.
 */
final class CancellationTestApi {
    static final String CUTOFF_ROUTE = "/api/admin/settings/cancellation-cutoff";
    static final String GUEST_CANCEL = GUEST_CURRENT + "/cancel";
    static final String PLACED = "PLACED";
    static final String CONFIRMED = "CONFIRMED";
    static final String CANCELLED = "CANCELLED";
    static final String DEFAULT_CUTOFF = READY;
    /** D1: the three allowed cutoff values, in progress order. */
    static final List<String> CUTOFFS = List.of(CONFIRMED, READY, OUT);
    /** The eight Order statuses, in progress order (terminal last). */
    static final List<String> STATUSES = List.of(PLACED, CONFIRMED, READY, OUT, FAILED, DELIVERED, RETURNED, CANCELLED);
    static final String SELF_SERVICE = "SELF_SERVICE";
    static final String SUPPORT = "SUPPORT";
    /** Ticket 43 D9: an open Cancellation Request (Out or Failed with a request) replaces {@code SUPPORT}. */
    static final String REQUESTED = "REQUESTED";
    static final String NONE = "NONE";
    static final String REASON = "Customer called; duplicate order.";
    /**
     * Section 4.3: the account {@code OrderDetail} keys in contract order, with Ticket 35's {@code payment} last; the
     * guest view drops {@code id}.
     */
    static final List<String> ACCOUNT_KEYS = List.of("id", "trackingNumber", "status", "cancellation",
            "paymentMethod", "placedAt", "lines", "summary", "delivery", "payment");
    static final List<String> TRACKED_KEYS = ACCOUNT_KEYS.subList(1, ACCOUNT_KEYS.size());
    /** Section 4.4: a staff history entry. */
    static final List<String> HISTORY_KEYS = List.of("status", "at", "actor", "note", "byCustomer");
    /** Section 4.2. */
    static final List<String> SETTING_KEYS = List.of("cutoff", "changes");
    static final List<String> CHANGE_KEYS = List.of("at", "oldCutoff", "newCutoff", "actor");
    /**
     * Keys a customer or guest answer never carries at any depth (D5, D9, K20). Holds only for Orders without a
     * refund request: Ticket 35 adds the customer's own {@code payment.refund.reason}.
     */
    static final List<String> CUSTOMER_FORBIDDEN_KEYS = List.of("version", "reason", "note", "actor", "cutoff",
            "byCustomer", "history", "reviews", "deliveryPerson", "assignments");

    private final DeliveryOutcomeTestApi outcomes;
    private final DispatchTestApi dispatch;
    private final ManualReviewTestApi review;
    private final CheckoutApi checkout;
    private final DiscountTestApi api;

    CancellationTestApi(DeliveryOutcomeTestApi outcomes) {
        this.outcomes = outcomes;
        this.dispatch = outcomes.dispatch();
        this.review = dispatch.review();
        this.checkout = review.checkout();
        this.api = checkout.api();
    }

    DeliveryOutcomeTestApi outcomes() { return outcomes; }

    // ---- Section 5 matrix ----

    /** The exact section 5 cell for a customer or guest view. */
    static String option(String status, String cutoff) {
        if (List.of(DELIVERED, RETURNED, CANCELLED).contains(status)) return NONE;
        int rank = List.of(PLACED, CONFIRMED, READY).indexOf(status);
        return rank >= 0 && rank < CUTOFFS.indexOf(cutoff) + 1 ? SELF_SERVICE : SUPPORT;
    }

    /** D4: a staff support cancellation is allowed from these statuses whatever the cutoff. */
    static boolean staffAllowed(String status) { return List.of(PLACED, CONFIRMED, READY).contains(status); }

    // ---- Commands ----

    /** {@code POST /api/user/me/orders/{orderId}/cancel} with exactly {@code {}} (D5). */
    HttpResponse<String> customerCancel(CatalogTestApi.Actor actor, Object orderId) throws Exception {
        return customerCancel(actor, orderId, "{}");
    }

    /** The account cancel with a body as given (a Map, or a String sent byte for byte). */
    HttpResponse<String> customerCancel(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", ACCOUNT_ORDERS + "/" + orderId + "/cancel", actor, body);
    }

    /** {@code POST /api/guest-orders/current/cancel} with a fresh CSRF pair, the access cookie and {@code {}}. */
    HttpResponse<String> guestCancel(String cookie) throws Exception { return guestCancel(cookie, "{}"); }

    HttpResponse<String> guestCancel(String cookie, String body) throws Exception {
        return api.application().send("POST", GUEST_CANCEL, trackingHeaders(checkout.csrf(), cookie, true), body);
    }

    /** The staff cancel body: exactly {@code version} and {@code reason}, in contract order. */
    static Map<String, Object> staffBody(long version, Object reason) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("reason", reason);
        return body;
    }

    HttpResponse<String> staffCancel(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/cancel", actor, body);
    }

    HttpResponse<String> staffCancel(CatalogTestApi.Actor actor, Object orderId, long version, String reason)
            throws Exception {
        return staffCancel(actor, orderId, staffBody(version, reason));
    }

    /** The staff cancel at the current version with {@link #REASON}; asserts the {@code 200} staff detail. */
    Map<String, Object> staffCancelled(CatalogTestApi.Actor actor, String orderId) throws Exception {
        long version = review.version(orderId);
        var shown = staffDetail(staffCancel(actor, orderId, version, REASON));
        assertThat(shown).containsEntry("status", CANCELLED).containsEntry("version", (int) version + 1);
        return shown;
    }

    /** The owner's or the guest's cancel for a placed Order (a fresh lookup for a guest). */
    HttpResponse<String> selfCancel(ManualReviewTestApi.Placed order) throws Exception {
        return order.guest() ? guestCancel(open(order)) : customerCancel(order.customer(), order.id());
    }

    /** {@code cancelledOrder(actor, order)}: a self-service (actor null) or staff cancellation; asserts the end state. */
    void cancelledOrder(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order) throws Exception {
        if (staff != null) staffCancelled(staff, order.id());
        else {
            var response = selfCancel(order);
            var shown = order.guest() ? tracked(response) : accountDetail(response);
            assertThat(shown).containsEntry("status", CANCELLED).containsEntry("cancellation", NONE);
        }
        assertThat(cancellationRow(order.id()).byCustomer()).isEqualTo(staff == null);
    }

    // ---- The cutoff setting ----

    HttpResponse<String> cutoffRead(CatalogTestApi.Actor actor) throws Exception {
        return api.send("GET", CUTOFF_ROUTE, actor, null);
    }

    /** The raw {@code PUT}, body as given (a Map, or a String sent byte for byte). */
    HttpResponse<String> cutoffWrite(CatalogTestApi.Actor actor, Object body) throws Exception {
        return api.send("PUT", CUTOFF_ROUTE, actor, body);
    }

    /** The Admin sets {@code value}; asserts the {@code 200} setting echoes it and returns it. */
    Map<String, Object> setCutoff(CatalogTestApi.Actor admin, String value) throws Exception {
        var shown = setting(cutoffWrite(admin, Map.of("cutoff", value)));
        assertThat(shown).containsEntry("cutoff", value);
        return shown;
    }

    /** The {@code 200} setting read. */
    Map<String, Object> cutoff(CatalogTestApi.Actor admin) throws Exception { return setting(cutoffRead(admin)); }

    /** A {@code 200} setting: exactly section 4.2's keys, newest-first changes, at most 20. */
    static Map<String, Object> setting(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("cutoff setting status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyElementsOf(SETTING_KEYS);
        assertThat(body.get("cutoff")).isIn(CUTOFFS.toArray());
        var changes = items(body, "changes");
        assertThat(changes).hasSizeLessThanOrEqualTo(20);
        Instant previous = null;
        for (var change : changes) {
            assertThat(change.keySet()).containsExactlyElementsOf(CHANGE_KEYS);
            assertThat(change.get("oldCutoff")).isIn(CUTOFFS.toArray());
            assertThat(change.get("newCutoff")).isIn(CUTOFFS.toArray()).isNotEqualTo(change.get("oldCutoff"));
            Instant at = Instant.parse((String) change.get("at"));
            if (previous != null) assertThat(at).as("newest first").isBeforeOrEqualTo(previous);
            previous = at;
        }
        return body;
    }

    /** Restores the default and empties the audit by SQL (only for {@code CancellationIT}'s {@code @BeforeEach}). */
    void resetCutoff() throws SQLException {
        api.database().update("UPDATE store_settings SET cancellation_cutoff = 'READY_FOR_DELIVERY' WHERE id = 1");
        api.database().update("DELETE FROM cancellation_cutoff_changes");
    }

    /** Sets the default through the API when the stored value differs (restore in {@code finally}). */
    void restoreDefault(CatalogTestApi.Actor admin) throws Exception {
        if (!DEFAULT_CUTOFF.equals(storedCutoff())) setCutoff(admin, DEFAULT_CUTOFF);
    }

    // ---- Projections ----

    /** A {@code 200} account detail: exactly section 4.3's keys, no forbidden key at any depth. */
    static Map<String, Object> accountDetail(HttpResponse<String> response) {
        var body = customerAnswer(response, "account detail");
        assertThat(body.keySet()).containsExactlyElementsOf(ACCOUNT_KEYS);
        assertThat((String) body.get("id")).isEqualTo(UUID.fromString((String) body.get("id")).toString());
        return customerShape(body);
    }

    /** A {@code 200} guest {@code TrackedOrder}: section 4.3's keys without {@code id}. */
    static Map<String, Object> tracked(HttpResponse<String> response) {
        var body = customerAnswer(response, "tracked order");
        assertThat(body.keySet()).containsExactlyElementsOf(TRACKED_KEYS);
        return customerShape(body);
    }

    private static Map<String, Object> customerAnswer(HttpResponse<String> response, String what) {
        assertThat(response.statusCode()).as(what + " status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return json(response);
    }

    private static Map<String, Object> customerShape(Map<String, Object> body) {
        assertThat((String) body.get("trackingNumber")).matches(TRACKING);
        assertThat(body.get("status")).isIn(STATUSES.toArray());
        assertThat(body.get("cancellation")).isIn(SELF_SERVICE, SUPPORT, REQUESTED, NONE);
        if (REQUESTED.equals(body.get("cancellation"))) assertThat(body.get("status")).isIn(OUT, FAILED);
        if (List.of(DELIVERED, RETURNED, CANCELLED).contains(body.get("status"))) {
            assertThat(body.get("cancellation")).isEqualTo(NONE);
        }
        if (CANCELLED.equals(body.get("status"))) {
            // Ticket 35: nothing is collected before dispatch, so a cancelled Order is unpaid with no refund request.
            assertThat(object(body.get("payment"))).containsEntry("paid", null)
                    .containsEntry("canRequestRefund", false).containsEntry("refund", null);
        }
        for (var line : items(body, "lines")) {
            assertThat(line.keySet()).containsExactly("name", "saleUnit", "quantity", "originalQuantity", "unitPrice",
                    "lineTotal");
        }
        assertThat(object(body.get("summary")).keySet()).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        assertThat(object(body.get("delivery")).keySet())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        assertThat(DispatchTestApi.keys(body)).as("customer-forbidden keys")
                .doesNotContainAnyElementsOf(CUSTOMER_FORBIDDEN_KEYS);
        return body;
    }

    /**
     * A {@code 200} staff detail with section 4.4's history entries: {@code byCustomer} boolean; a customer entry has
     * null actor and note; a note only on {@code FAILED_DELIVERY} and a staff {@code CANCELLED}; no cancel-availability
     * key (the other keys stay those of {@code StaffOrderIT.detail}).
     */
    static Map<String, Object> staffDetail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("staff detail status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrder("id", "trackingNumber", "version", "revision",
                "orderType", "status", "review", "payment", "placedAt", "lines", "summary", "delivery", "history",
                "revisions", "reviews", "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
        for (var entry : items(body, "history")) {
            assertThat(entry.keySet()).containsExactlyElementsOf(HISTORY_KEYS);
            assertThat(entry.get("byCustomer")).isInstanceOf(Boolean.class);
            if (Boolean.TRUE.equals(entry.get("byCustomer"))) {
                assertThat(entry).containsEntry("status", CANCELLED).containsEntry("actor", null)
                        .containsEntry("note", null);
            }
            if (entry.get("note") != null) assertThat(entry.get("status")).isIn(FAILED, CANCELLED);
            if (FAILED.equals(entry.get("status"))) assertThat(entry.get("note")).isNotNull();
        }
        return body;
    }

    /** The latest history entry of a staff detail. */
    static Map<String, Object> lastHistory(Map<String, Object> detail) { return items(detail, "history").getLast(); }

    // ---- Views as the Order's own customer ----

    /** A fresh guest access cookie for the placed guest Order. */
    String open(ManualReviewTestApi.Placed order) throws Exception {
        return GuestOrderTrackingIT.open(checkout, order.tracking(), order.guestPassword());
    }

    /** The owner's account detail, or the guest's tracked Order after a fresh lookup. */
    Map<String, Object> customerView(ManualReviewTestApi.Placed order) throws Exception {
        return order.guest() ? tracked(checkout.trackedOrder(open(order)))
                : accountDetail(checkout.detail(order.customer(), order.id()));
    }

    String optionShown(ManualReviewTestApi.Placed order) throws Exception {
        return (String) customerView(order).get("cancellation");
    }

    Map<String, Object> staffView(CatalogTestApi.Actor staff, String orderId) throws Exception {
        return staffDetail(checkout.staffDetail(staff, orderId));
    }

    // ---- Builders ----

    /**
     * An Order in {@code status} (a guest Order when {@code customer} is null) through the real routes; {@code assignee}
     * picks it up when the status needs dispatch. A {@code CANCELLED} Order is a Ticket 37 rejection (no Ticket 38
     * route), so the builder works before the implementation. Asserts the end state.
     */
    ManualReviewTestApi.Placed orderIn(String status, CatalogTestApi.Actor customer, CatalogTestApi.Actor staff,
                                       DispatchTestApi.Person assignee) throws Exception {
        ManualReviewTestApi.Placed order = switch (status) {
            case PLACED -> review.plain(customer);
            case CONFIRMED -> dispatch.confirmed(PLAIN, customer, staff);
            case READY -> dispatch.readyOrder(PLAIN, customer, staff, assignee).order();
            case OUT -> outcomes.outOrder(PLAIN, customer, staff, assignee);
            case FAILED -> outcomes.failedOrder(PLAIN, customer, staff, assignee);
            case DELIVERED -> {
                var out = outcomes.outOrder(PLAIN, customer, staff, assignee);
                assertThat(outcomes.delivered(assignee.session(), out.id(), review.version(out.id())).statusCode())
                        .as("delivered").isEqualTo(200);
                yield out;
            }
            case RETURNED -> {
                var failed = outcomes.failedOrder(PLAIN, customer, staff, assignee);
                assertThat(outcomes.returned(staff, failed.id(), review.version(failed.id())).statusCode())
                        .as("returned").isEqualTo(200);
                yield failed;
            }
            case CANCELLED -> rejected(customer, staff);
            default -> throw new IllegalArgumentException("Unknown status");
        };
        assertThat(storedStatus(order.id())).as("built status").isEqualTo(status);
        return order;
    }

    /** A flagged Order rejected through Ticket 37 ({@code CANCELLED} with a review row, no status note). */
    ManualReviewTestApi.Placed rejected(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff) throws Exception {
        var order = review.flagged(customer);
        assertThat(review.reject(staff, order.id(), review.version(order.id()), "Synthetic rejection reason.")
                .statusCode()).as("reject").isEqualTo(200);
        return order;
    }

    // ---- SQL by Order id ----

    String storedStatus(String orderId) throws SQLException {
        return api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, orderId);
    }

    /** The {@code CANCELLED} status row (implementation plan section 6 columns). */
    record CancellationRow(String from, String actor, boolean byCustomer, String note, boolean hasRequestId,
                           long orderVersion, Instant at) {}

    /** {@code cancellationRow(order)}: the Order's one {@code CANCELLED} status row. */
    CancellationRow cancellationRow(String orderId) throws SQLException {
        var rows = api.database().query("SELECT c.from_status, u.username, c.by_customer, c.note, "
                + "c.request_id IS NOT NULL, c.order_version, c.occurred_at FROM order_status_changes c "
                + "LEFT JOIN users u ON u.id = c.actor_user_id WHERE c.order_id = ?::uuid AND c.to_status = 'CANCELLED'",
                row -> new CancellationRow(row.getString(1), row.getString(2), row.getBoolean(3), row.getString(4),
                        row.getBoolean(5), row.getLong(6), row.getObject(7, OffsetDateTime.class).toInstant()),
                orderId);
        assertThat(rows).as("CANCELLED status rows").hasSize(1);
        return rows.getFirst();
    }

    /** The actor id of the {@code CANCELLED} row as stored (null for a customer). */
    UUID cancellationActorId(String orderId) throws SQLException {
        return api.database().single("SELECT actor_user_id FROM order_status_changes WHERE order_id = ?::uuid "
                + "AND to_status = 'CANCELLED'", UUID.class, orderId);
    }

    /** The {@code ORDER_CANCELLED} outbox rows of the Order. */
    long cancelEvents(String orderId) throws SQLException { return outcomes.events(orderId, "ORDER_CANCELLED"); }

    /** The stored cutoff. */
    String storedCutoff() throws SQLException {
        return api.database().single("SELECT cancellation_cutoff FROM store_settings WHERE id = 1", String.class);
    }

    /** Ticket 32's columns of the settings row as text (the cutoff change never touches them). */
    String guestEmailColumns() throws SQLException {
        return api.database().single("SELECT guest_password_email_enabled || '|' || coalesce(updated_at::text, '-') "
                + "|| '|' || coalesce(updated_by::text, '-') FROM store_settings WHERE id = 1", String.class);
    }

    /** One {@code cancellation_cutoff_changes} row: old, new, actor username, time, request id. */
    record CutoffChange(String oldCutoff, String newCutoff, String actor, Instant at, String requestId) {}

    /** {@code cutoffAudit()}: every audit row, newest first ({@code occurred_at DESC, id DESC}). */
    List<CutoffChange> cutoffAudit() throws SQLException {
        return api.database().query("SELECT c.old_cutoff, c.new_cutoff, u.username, c.occurred_at, c.request_id "
                + "FROM cancellation_cutoff_changes c LEFT JOIN users u ON u.id = c.actor_user_id "
                + "ORDER BY c.occurred_at DESC, c.id DESC",
                row -> new CutoffChange(row.getString(1), row.getString(2), row.getString(3),
                        row.getObject(4, OffsetDateTime.class).toInstant(), row.getString(5)));
    }

    /** Every Order-side row of the schema as text (orders, status rows, outbox): equal values mean no Order write. */
    List<String> orderSide() throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_status_changes", "outbox_events", "order_assignments",
                "order_reviews")) {
            rows.addAll(api.database().query("SELECT r::text FROM " + table + " r ORDER BY r::text",
                    row -> table + "|" + row.getString(1)));
        }
        return rows;
    }

    /** Everything a cancel may write for this Order, as text (Ticket 37, 40 and 41's {@code written}). */
    List<String> written(String orderId) throws SQLException { return outcomes.written(orderId); }

    // ---- Lock holders on their own JDBC connection ----

    /** A connection holding the settings row {@code FOR UPDATE} after setting the cutoff to {@code value} (uncommitted). */
    Connection holdSettings(String value) throws SQLException {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var statement = connection.prepareStatement(
                "UPDATE store_settings SET cancellation_cutoff = coalesce(?, cancellation_cutoff) WHERE id = 1")) {
            statement.setString(1, value);
            assertThat(statement.executeUpdate()).isOne();
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return connection;
    }

    /** A connection holding the Order row {@code FOR UPDATE}. */
    Connection holdOrder(String orderId) throws SQLException {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var statement = connection.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
            statement.setString(1, orderId);
            assertThat(statement.executeQuery().next()).isTrue();
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return connection;
    }

    /** The backend pid of a holder connection, for {@code ConcurrentDiscountIT.awaitBlocked}. */
    static int pid(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
             var row = statement.executeQuery("SELECT pg_backend_pid()")) {
            assertThat(row.next()).isTrue();
            return row.getInt(1);
        }
    }

    /**
     * IT-38-06a commit gate, as {@code ConcurrentProfileIT.holdProfileCommit}: a deferred constraint trigger on
     * {@code order_status_changes} for this Order runs {@code pg_advisory_xact_lock(lockKey)} at COMMIT, so a cancel
     * that holds the Order lock and the settings {@code FOR SHARE} waits there while a gate connection holds the key.
     */
    AutoCloseable holdCancelCommit(String orderId, long lockKey) throws SQLException {
        UUID id = UUID.fromString(orderId);
        var database = api.database();
        database.update("CREATE FUNCTION mw_hold_cancel_commit() RETURNS trigger LANGUAGE plpgsql AS $$ "
                + "BEGIN IF NEW.order_id = '" + id + "'::uuid AND NEW.to_status = 'CANCELLED' THEN "
                + "PERFORM pg_advisory_xact_lock(" + lockKey + "); END IF; RETURN NEW; END $$");
        try {
            database.update("CREATE CONSTRAINT TRIGGER mw_hold_cancel_commit AFTER INSERT ON order_status_changes "
                    + "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION mw_hold_cancel_commit()");
        } catch (SQLException failure) {
            database.update("DROP FUNCTION mw_hold_cancel_commit()");
            throw failure;
        }
        return () -> {
            database.update("DROP TRIGGER mw_hold_cancel_commit ON order_status_changes");
            database.update("DROP FUNCTION mw_hold_cancel_commit()");
        };
    }

    /** A gate connection holding the advisory key in an open transaction. */
    Connection advisoryGate(long lockKey) throws SQLException {
        var gate = api.database().connect();
        gate.setAutoCommit(false);
        try (var statement = gate.prepareStatement("SELECT pg_advisory_xact_lock(?)")) {
            statement.setLong(1, lockKey);
            statement.execute();
        } catch (SQLException failure) {
            gate.close();
            throw failure;
        }
        return gate;
    }

    // ---- Guest tokens ----

    /** A guest access token for the Order signed with the synthetic test secret, issued at {@code issued}. */
    static String forgedGuestToken(TestDatabase database, String orderId, Instant issued) throws SQLException {
        int version = database.single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid",
                Integer.class, orderId);
        return Jwts.builder().issuer("medi-wish").audience().add("medi-wish-guest-order").and()
                .subject(orderId).claim("typ", "guest-order+jwt").claim("ver", version)
                .issuedAt(Date.from(issued)).expiration(Date.from(issued.plusSeconds(1800)))
                .signWith(Keys.hmacShaKeyFor(Decoders.BASE64.decode((String) TestDatabase.syntheticAuthProperties()
                        .get("app.auth.jwt-secret"))), Jwts.SIG.HS256).compact();
    }

    /** The exact text of a body sent byte for byte. */
    static String text(Object body) { return body instanceof String raw ? raw : encode(body); }
}
