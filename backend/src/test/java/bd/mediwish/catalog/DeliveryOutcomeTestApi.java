package bd.mediwish.catalog;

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
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_ORDERS;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 shared IT helper (e2e plan section 5): the outcome commands as an actor ({@code delivered} and
 * {@code failed} by the assignee; {@code retry}, {@code returned} and the staff {@code failed}), the {@code outOrder}
 * and {@code failedOrder} builders (their end states asserted), the outcome-aware delivery item check and SQL readers
 * for status rows with notes, the dispatched snapshot, outbox rows per type and the catalog. Everything goes through the
 * real HTTP API and real PostgreSQL; no production type is used. Notes are asserted by equality or length only.
 */
final class DeliveryOutcomeTestApi {
    static final String FAILED = "FAILED_DELIVERY";
    static final String DELIVERED = "DELIVERED";
    static final String RETURNED = "RETURNED";
    static final String NOTE = "Nobody home, phone off.";
    /** Tables that would hold stock; release 1 has none, so a later one is noticed. */
    private static final Pattern STOCK_TABLE = Pattern.compile(".*(stock|inventory|reservation).*");

    private final DispatchTestApi dispatch;
    private final ManualReviewTestApi review;
    private final DiscountTestApi api;

    DeliveryOutcomeTestApi(DispatchTestApi dispatch) {
        this.dispatch = dispatch;
        this.review = dispatch.review();
        this.api = review.checkout().api();
    }

    DispatchTestApi dispatch() { return dispatch; }

    // ---- Bodies ----

    /** The delivered / returned body: exactly {@code version}. */
    static Map<String, Object> versionBody(long version) { return Map.of("version", version); }

    /** The failed body: exactly {@code version} and {@code note}, in contract order. */
    static Map<String, Object> failedBody(long version, Object note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("note", note);
        return body;
    }

    // ---- Commands ----

    HttpResponse<String> delivered(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", DELIVERY_ORDERS + "/" + orderId + "/delivered", actor, body);
    }

    HttpResponse<String> delivered(CatalogTestApi.Actor actor, Object orderId, long version) throws Exception {
        return delivered(actor, orderId, versionBody(version));
    }

    HttpResponse<String> failed(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", DELIVERY_ORDERS + "/" + orderId + "/failed", actor, body);
    }

    HttpResponse<String> failed(CatalogTestApi.Actor actor, Object orderId, long version, String note)
            throws Exception {
        return failed(actor, orderId, failedBody(version, note));
    }

    HttpResponse<String> staffFailed(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/failed", actor, body);
    }

    HttpResponse<String> staffFailed(CatalogTestApi.Actor actor, Object orderId, long version, String note)
            throws Exception {
        return staffFailed(actor, orderId, failedBody(version, note));
    }

    HttpResponse<String> retry(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/retry", actor, body);
    }

    HttpResponse<String> retry(CatalogTestApi.Actor actor, Object orderId, long version, UUID deliveryPerson)
            throws Exception {
        return retry(actor, orderId, DispatchTestApi.readyBody(version, deliveryPerson));
    }

    HttpResponse<String> returned(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/returned", actor, body);
    }

    HttpResponse<String> returned(CatalogTestApi.Actor actor, Object orderId, long version) throws Exception {
        return returned(actor, orderId, versionBody(version));
    }

    // ---- Builders ----

    /** {@code outOrder(kind, assignee)}: ready, then picked up by the assignee; asserts {@code OUT_FOR_DELIVERY}. */
    ManualReviewTestApi.Placed outOrder(DispatchTestApi.Kind kind, CatalogTestApi.Actor customer,
                                        CatalogTestApi.Actor staff, DispatchTestApi.Person assignee) throws Exception {
        var ready = dispatch.readyOrder(kind, customer, staff, assignee);
        dispatch.pickedUp(assignee, ready.id());
        assertThat(dispatch.assignee(ready.id())).isEqualTo(assignee.username());
        return ready.order();
    }

    /** {@code failedOrder}: an Out Order on which the assignee records {@link #NOTE}; asserts the item. */
    ManualReviewTestApi.Placed failedOrder(DispatchTestApi.Kind kind, CatalogTestApi.Actor customer,
                                           CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        var order = outOrder(kind, customer, staff, assignee);
        markFailed(assignee, order.id(), NOTE);
        return order;
    }

    /** The assignee records a failed attempt at the current version; asserts the {@code 200} item. */
    Map<String, Object> markFailed(DispatchTestApi.Person assignee, String orderId, String note) throws Exception {
        long version = review.version(orderId);
        var item = outcomeItem(failed(assignee.session(), orderId, version, note));
        assertThat(item).containsEntry("status", FAILED).containsEntry("version", (int) version + 1);
        return item;
    }

    /** Staff retry to {@code person} at the current version; asserts the {@code 200} detail. */
    Map<String, Object> retried(CatalogTestApi.Actor staff, String orderId, DispatchTestApi.Person person)
            throws Exception {
        long version = review.version(orderId);
        var shown = StaffOrderIT.detail(retry(staff, orderId, version, person.id()));
        assertThat(shown).containsEntry("status", OUT).containsEntry("version", (int) version + 1);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", person.username());
        return shown;
    }

    // ---- Reads ----

    /** A {@code 200} outcome answer: one delivery item in any status. */
    static Map<String, Object> outcomeItem(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("outcome status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return expectOutcomeItem(json(response));
    }

    /**
     * Ticket 40 D14 with Ticket 41's statuses and {@code previousAttempt} (D13): null, or exactly {@code at} and a
     * non-blank {@code note}; {@code pickupAllowed} only while Ready.
     */
    static Map<String, Object> expectOutcomeItem(Map<String, Object> item) {
        var status = item.get("status");
        assertThat(status).isIn(READY, OUT, FAILED, DELIVERED, RETURNED);
        var asListed = new LinkedHashMap<>(item);
        asListed.put("status", READY.equals(status) ? READY : OUT);
        if (!READY.equals(status)) assertThat(item.get("pickupAllowed")).isEqualTo(false);
        // Ticket 43 D11: the flag is true only while Out with a request, so every other answer (Ready, Failed,
        // Delivered, Returned) carries false.
        if (!OUT.equals(status)) assertThat(item.get("cancellationRequested")).isEqualTo(false);
        DispatchTestApi.expectDeliveryItem(asListed);
        var attempt = item.get("previousAttempt");
        if (attempt != null) {
            var map = object(attempt);
            assertThat(map.keySet()).containsExactly("at", "note");
            Instant.parse((String) map.get("at"));
            assertThat((String) map.get("note")).isNotBlank().hasSizeLessThanOrEqualTo(500);
        }
        return item;
    }

    // ---- SQL by Order id ----

    /** One {@code order_status_changes} row: transition, actor username, note as stored, version, request id. */
    record StatusEvent(String from, String to, String actor, String note, long orderVersion, boolean hasRequestId,
                       Instant at) {
        String transition() { return from + ">" + to; }
    }

    /** The Order's status rows, oldest first. */
    List<StatusEvent> statusEvents(String orderId) throws SQLException {
        return api.database().query("SELECT c.from_status, c.to_status, u.username, c.note, c.order_version, "
                + "c.request_id IS NOT NULL, c.occurred_at FROM order_status_changes c LEFT JOIN users u "
                + "ON u.id = c.actor_user_id WHERE c.order_id = ?::uuid ORDER BY c.order_version",
                row -> new StatusEvent(row.getString(1), row.getString(2), row.getString(3), row.getString(4),
                        row.getLong(5), row.getBoolean(6),
                        row.getObject(7, OffsetDateTime.class).toInstant()), orderId);
    }

    /** The notes of the Order's failed attempts, oldest first. */
    List<String> statusNotes(String orderId) throws SQLException {
        return statusEvents(orderId).stream().filter(event -> event.note() != null).map(StatusEvent::note).toList();
    }

    /** The dispatched snapshot: revision, time, contents revision, lines and totals as text (D9). */
    List<String> dispatchedSnapshot(String orderId) throws SQLException {
        var rows = new ArrayList<>(api.database().query("SELECT dispatched_contents_revision || '|' || dispatched_at "
                + "|| '|' || contents_revision || '|' || items_total || '|' || original_total FROM orders WHERE id = ?::uuid",
                row -> row.getString(1), orderId));
        rows.addAll(dispatch.lineRows(orderId));
        return rows;
    }

    /** The Order's outbox rows of {@code eventType}. */
    long events(String orderId, String eventType) throws SQLException {
        return api.database().single("SELECT count(*) FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", Long.class, orderId, eventType);
    }

    /** Products, discounts and the catalog version as text, plus the row count of any stock-bearing table. */
    List<String> catalogFingerprint() throws SQLException {
        var database = api.database();
        var rows = new ArrayList<String>();
        for (String table : List.of("products", "discounts", "catalog_version")) {
            rows.addAll(database.query("SELECT r::text FROM " + table + " r ORDER BY r::text",
                    row -> table + "|" + row.getString(1)));
        }
        for (String table : database.query("SELECT table_name FROM information_schema.tables "
                + "WHERE table_schema = ? ORDER BY 1", row -> row.getString(1), database.schema())) {
            if (STOCK_TABLE.matcher(table).matches()) {
                rows.add(table + "|" + database.single("SELECT count(*) FROM " + table, Long.class));
            }
        }
        return rows;
    }

    /** Everything a Ticket 37, 40 or 41 command may write for this Order, as text. */
    List<String> written(String orderId) throws SQLException { return dispatch.written(orderId); }
}
