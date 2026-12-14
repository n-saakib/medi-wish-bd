package bd.mediwish.catalog;

import bd.mediwish.order.ReviewState;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 shared IT helper (e2e plan section 5): flagged, mixed and plain Orders placed over HTTP, the approve and
 * reject commands as an actor, the dispatch gate as Tickets 39 and 40 will read it, and SQL readers scoped by Order id.
 * Synthetic data only; the contents-revision seed is a test-only stand-in for Ticket 39 (plan P2).
 */
final class ManualReviewTestApi {
    static final String REVIEW_QUEUE = "?review=PENDING";
    /** Money-bearing table names (refunds, collections, payments); none exist in release 1. */
    static final Pattern MONEY_TABLE = Pattern.compile(".*(refund|collection|payment).*");

    private final DiscountTestApi api;
    private final CheckoutApi checkout;
    private final String flagged;
    private final String plain;

    ManualReviewTestApi(CheckoutApi checkout) throws Exception {
        this.checkout = checkout;
        this.api = checkout.api();
        this.flagged = (String) flaggedProduct().get("id");
        this.plain = checkout.product("12.50");
    }

    CheckoutApi checkout() { return checkout; }

    /** A new active MEDICINE Product with {@code requireValidation} on; returns the staff view (for later edits). */
    Map<String, Object> flaggedProduct() throws Exception {
        var medicine = checkout.listed("MEDICINE", "45.00", "50.00");
        var edited = api.edit(checkout.admin(), medicine, Map.of("requireValidation", true));
        assertThat(edited).containsEntry("requireValidation", true);
        return edited;
    }

    /** A placed Order: its id, Tracking Number, guest password (guest only) and Customer (account only). */
    record Placed(String id, String tracking, String guestPassword, CatalogTestApi.Actor customer) {
        boolean guest() { return customer == null; }
    }

    /** One flagged line; a guest Order when {@code customer} is null. */
    Placed flagged(CatalogTestApi.Actor customer) throws Exception { return place(customer, line(flagged, 1)); }

    /** A flagged and a plain line. */
    Placed mixed(CatalogTestApi.Actor customer) throws Exception {
        return place(customer, line(flagged, 2), line(plain, 1));
    }

    /** One plain line. */
    Placed plain(CatalogTestApi.Actor customer) throws Exception { return place(customer, line(plain, 1)); }

    /** An Order of the given lines (see {@link PublicCartQuoteIT#line}); a guest Order when {@code customer} is null. */
    @SafeVarargs
    final Placed place(CatalogTestApi.Actor customer, Map<String, Object>... lines) throws Exception {
        var list = List.of(lines);
        var body = CheckoutApi.body(UUID.randomUUID(), list, CheckoutApi.address(), checkout.expectedTotal(list));
        Map<String, Object> answer;
        if (customer == null) answer = CheckoutApi.placed(checkout.placeGuest(checkout.guest(), body), 201, true);
        else {
            checkout.fillCart(customer, list);
            answer = CheckoutApi.placed(checkout.placeAccount(customer, body), 201, false);
        }
        String tracking = CheckoutApi.trackingNumber(answer);
        return new Placed(orderId(tracking), tracking, (String) answer.get("guestPassword"), customer);
    }

    // ---- Commands and reads ----

    HttpResponse<String> approve(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/approve", actor, body);
    }

    HttpResponse<String> approve(CatalogTestApi.Actor actor, Object orderId, long version) throws Exception {
        return approve(actor, orderId, approveBody(version));
    }

    HttpResponse<String> reject(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/reject", actor, body);
    }

    HttpResponse<String> reject(CatalogTestApi.Actor actor, Object orderId, long version, String reason)
            throws Exception {
        return reject(actor, orderId, rejectBody(version, reason));
    }

    static Map<String, Object> approveBody(long version) { return Map.of("version", version); }

    /** The reject body; a null reason is sent as JSON {@code null}. */
    static Map<String, Object> rejectBody(long version, String reason) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("reason", reason);
        return body;
    }

    /** The {@code 200} staff detail, with the exact Ticket 34/37 key sets checked. */
    Map<String, Object> detail(CatalogTestApi.Actor actor, String orderId) throws Exception {
        return StaffOrderIT.detail(checkout.staffDetail(actor, orderId));
    }

    /** P1: the review part of the dispatch gate, as Tickets 39 and 40 read it, from the staff detail. */
    boolean dispatchEligible(CatalogTestApi.Actor actor, String orderId) throws Exception {
        return ReviewState.valueOf((String) detail(actor, orderId).get("review")).permitsDispatch();
    }

    /** Where the Order is in a queue, paging until the end: {@code {page, index}}, or null when absent. */
    int[] findInQueue(CatalogTestApi.Actor actor, String query, String orderId) throws Exception {
        String separator = query.isEmpty() ? "?" : "&";
        for (int page = 0; ; page++) {
            var answer = StaffOrderIT.queue(checkout.staffQueue(actor, query + separator + "page=" + page));
            var found = items(answer, "items");
            for (int index = 0; index < found.size(); index++) {
                if (orderId.equals(found.get(index).get("id"))) return new int[]{page, index};
            }
            if ((page + 1) * 20 >= ((Number) answer.get("totalItems")).intValue()) return null;
        }
    }

    /** The queue item of the Order, read from the queue page that holds it (null when absent). */
    Map<String, Object> queueItem(CatalogTestApi.Actor actor, String query, String orderId) throws Exception {
        int[] at = findInQueue(actor, query, orderId);
        if (at == null) return null;
        String separator = query.isEmpty() ? "?" : "&";
        return items(StaffOrderIT.queue(checkout.staffQueue(actor, query + separator + "page=" + at[0])), "items")
                .get(at[1]);
    }

    /** The Customer's Ticket 33 detail, or the guest's Ticket 30 {@code current} read after a lookup. */
    HttpResponse<String> customerView(Placed order) throws Exception {
        if (!order.guest()) return checkout.detail(order.customer(), order.id());
        var lookup = checkout.lookupGuest(order.tracking(), order.guestPassword());
        assertThat(lookup.statusCode()).as("guest lookup").isEqualTo(204);
        return checkout.trackedOrder(CheckoutApi.accessCookie(lookup));
    }

    // ---- SQL by Order id ----

    String orderId(String tracking) throws SQLException {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    long version(String orderId) throws SQLException {
        return api.database().single("SELECT version FROM orders WHERE id = ?::uuid", Long.class, orderId);
    }

    int contentsRevision(String orderId) throws SQLException {
        return api.database().single("SELECT contents_revision FROM orders WHERE id = ?::uuid", Integer.class, orderId);
    }

    /** Test-only stand-in for Ticket 39's revision (P2): a new contents revision and version, no line changed. */
    void setContentsRevision(String orderId, int revision) throws SQLException {
        assertThat(api.database().update("UPDATE orders SET contents_revision = ?, version = version + 1 "
                + "WHERE id = ?::uuid", revision, orderId)).isOne();
    }

    /** One {@code order_reviews} row; the reason as stored (assert only its length or equality, never log it). */
    record ReviewRow(String decision, int contentsRevision, long orderVersion, String actor, Instant occurredAt,
                     String reason, String requestId) {}

    /** The Order's review rows, oldest first. */
    List<ReviewRow> reviewRows(String orderId) throws SQLException {
        return api.database().query("SELECT r.decision, r.contents_revision, r.order_version, u.username, "
                + "r.occurred_at, r.reason, r.request_id FROM order_reviews r LEFT JOIN users u "
                + "ON u.id = r.actor_user_id WHERE r.order_id = ?::uuid ORDER BY r.occurred_at, r.order_version",
                row -> new ReviewRow(row.getString(1), row.getInt(2), row.getLong(3), row.getString(4),
                        row.getObject(5, OffsetDateTime.class).toInstant(), row.getString(6), row.getString(7)),
                orderId);
    }

    /** The Order's status-change rows as {@code FROM>TO}, oldest first. */
    List<String> statusChanges(String orderId) throws SQLException {
        return api.database().query("SELECT from_status || '>' || to_status FROM order_status_changes "
                + "WHERE order_id = ?::uuid ORDER BY order_version", row -> row.getString(1), orderId);
    }

    /** The Order's outbox event types, sorted. */
    List<String> outboxEvents(String orderId) throws SQLException {
        return api.database().query("SELECT event_type FROM outbox_events WHERE order_id = ?::uuid ORDER BY 1",
                row -> row.getString(1), orderId);
    }

    /** Everything a Ticket 37 command may write for this Order, as text: equal values mean nothing was written. */
    List<String> written(String orderId) throws SQLException {
        var rows = new ArrayList<String>(api.database().query("SELECT r::text FROM orders r WHERE id = ?::uuid",
                row -> row.getString(1), orderId));
        for (String table : List.of("order_reviews", "order_status_changes", "outbox_events")) {
            rows.addAll(api.database().query("SELECT r::text FROM " + table + " r WHERE order_id = ?::uuid "
                    + "ORDER BY r::text", row -> table + "|" + row.getString(1), orderId));
        }
        return rows;
    }

    /**
     * R1 money fingerprint: the Order row without status, version, contents revision, Ticket 40's dispatch columns
     * (assignee and dispatched snapshot) and Ticket 39's {@code revision_number} (each revision changes it; the
     * accepted evidence, the original lines and money columns, does not), its lines, the payment columns, and the row count of every money-bearing
     * table (none in release 1; a later one is listed, so noticed).
     */
    List<String> moneyFingerprint(String orderId) throws SQLException {
        var database = api.database();
        var rows = new ArrayList<String>(database.query("SELECT (to_jsonb(r) - 'status' - 'version' "
                + "- 'contents_revision' - 'delivery_person_user_id' - 'dispatched_contents_revision' "
                + "- 'dispatched_at' - 'revision_number')::text FROM orders r WHERE id = ?::uuid",
                row -> row.getString(1), orderId));
        rows.addAll(database.query("SELECT r::text FROM order_lines r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> row.getString(1), orderId));
        for (String table : moneyTables()) {
            rows.add(table + "|" + database.single("SELECT count(*) FROM " + table, Long.class));
        }
        return rows;
    }

    /** The schema's money-bearing tables, sorted. */
    List<String> moneyTables() throws SQLException {
        return api.database().query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "ORDER BY 1", row -> row.getString(1), api.database().schema()).stream()
                .filter(ManualReviewTestApi::moneyTable).toList();
    }

    static boolean moneyTable(String name) { return MONEY_TABLE.matcher(name).matches(); }

    /** The latest entry of a detail's {@code reviews}. */
    static Map<String, Object> latestReview(Map<String, Object> detail) {
        var reviews = items(detail, "reviews");
        assertThat(reviews).isNotEmpty();
        return object(reviews.getLast());
    }
}
