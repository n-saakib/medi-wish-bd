package bd.mediwish.catalog;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 43 shared IT helper (e2e plan sections 4 and 5, implementation plan C17): the request and coordination-note
 * commands as an actor, the {@code outOrder} and {@code failedOrder} builders (their end states asserted), the
 * {@code requested} and {@code noted} builders that assert the stored row (positive control), the exact section 4.2
 * staff projection, SQL readers for {@code cancellation_requests} and {@code cancellation_request_notes}
 * ({@code cancelRequestRows}), the table-level and Order-level R1 fingerprints and an Order-row blocker on its own JDBC
 * connection. Everything goes through the real HTTP API and real PostgreSQL; no production type is used, so the ITs
 * compile before the Ticket 43 implementation exists. Notes are asserted by equality or length only and never printed.
 */
final class CancellationRequestTestApi {
    static final String CUSTOMER_REQUEST = "CUSTOMER_REQUEST";
    static final String STORE_CAUSED = "STORE_CAUSED";
    /** D2: the two accepted reason codes. */
    static final List<String> REASONS = List.of(CUSTOMER_REQUEST, STORE_CAUSED);
    /** D19, D14: at most this many coordination notes per request. */
    static final int MAX_NOTES = 20;
    /** D2: a request note is 1 to this many UTF-16 units after {@code strip()}. */
    static final int MAX_NOTE = 500;
    /** Section 4.2: the {@code cancellationRequest} keys, in contract order. */
    static final List<String> REQUEST_KEYS = List.of("reason", "note", "at", "actor", "outcome", "notes");
    /** Section 4.2: a coordination note entry. */
    static final List<String> NOTE_KEYS = List.of("note", "at", "actor");
    /** Section 4.2: the staff queue item, with {@code cancellationRequested} after {@code status} (D10). */
    static final List<String> QUEUE_KEYS = List.of("id", "trackingNumber", "placedAt", "orderType", "status",
            "cancellationRequested", "review", "paymentMethod", "total");
    /** Section 4.2: the staff detail's top-level keys; {@code cancellationRequest} sits after {@code assignments}. */
    static final List<String> STAFF_KEYS = List.of("id", "trackingNumber", "version", "revision", "orderType", "status",
            "review", "payment", "placedAt", "lines", "summary", "delivery", "history", "revisions", "reviews",
            "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
    /** Section 4.3: the customer option while a request is open. */
    static final String REQUESTED = CancellationTestApi.REQUESTED;
    /**
     * Keys a customer, guest or delivery answer never carries at any depth after a request, notes or an outcome (D16):
     * the staff request object, reason, notes and actor.
     */
    static final List<String> NON_STAFF_FORBIDDEN_KEYS = List.of("cancellationRequest", "reason", "note", "notes",
            "actor", "outcome", "requestId");

    private final CancellationTestApi cancels;
    private final DeliveryOutcomeTestApi outcomes;
    private final DispatchTestApi dispatch;
    private final ManualReviewTestApi review;
    private final CheckoutApi checkout;
    private final DiscountTestApi api;

    CancellationRequestTestApi(CancellationTestApi cancels) {
        this.cancels = cancels;
        this.outcomes = cancels.outcomes();
        this.dispatch = outcomes.dispatch();
        this.review = dispatch.review();
        this.checkout = review.checkout();
        this.api = checkout.api();
    }

    CancellationTestApi cancels() { return cancels; }

    // ---- Paths, bodies and synthetic text ----

    static String requestPath(Object orderId) { return STAFF_ORDERS + "/" + orderId + "/cancellation-request"; }

    static String notePath(Object orderId) { return requestPath(orderId) + "/notes"; }

    /** D2: exactly {@code version}, {@code reason} and {@code note}, in contract order. */
    static Map<String, Object> requestBody(Object version, Object reason, Object note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("reason", reason);
        body.put("note", note);
        return body;
    }

    /** D19: exactly {@code version} and {@code note}, in contract order. */
    static Map<String, Object> noteBody(Object version, Object note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("note", note);
        return body;
    }

    /** A distinct, bounded, control-free request note that names no one (D2). */
    static String syntheticRequestNote() { return "Synthetic request: customer asked to cancel " + token(); }

    /** A distinct, bounded, control-free coordination note (D19). */
    static String syntheticCoordinationNote() { return "Synthetic coordination: called the courier " + token(); }

    // ---- Commands ----

    HttpResponse<String> request(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", requestPath(orderId), actor, body);
    }

    HttpResponse<String> request(CatalogTestApi.Actor actor, Object orderId, long version, String reason, String note)
            throws Exception {
        return request(actor, orderId, requestBody(version, reason, note));
    }

    HttpResponse<String> note(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", notePath(orderId), actor, body);
    }

    HttpResponse<String> note(CatalogTestApi.Actor actor, Object orderId, long version, String note) throws Exception {
        return note(actor, orderId, noteBody(version, note));
    }

    /** A request with an explicit media type and raw body (415 and unparseable-body cases); no Bearer when null. */
    HttpResponse<String> raw(CatalogTestApi.Actor actor, String path, String contentType, String body)
            throws Exception {
        var headers = new HashMap<String, String>();
        if (actor != null) headers.put("Authorization", "Bearer " + actor.token());
        headers.put("Content-Type", contentType);
        return api.application().send("POST", path, headers, body);
    }

    // ---- Builders ----

    /** {@code outOrder()}: ready, then picked up by the assignee (a guest Order when {@code customer} is null). */
    ManualReviewTestApi.Placed outOrder(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff,
                                        DispatchTestApi.Person assignee) throws Exception {
        return outcomes.outOrder(PLAIN, customer, staff, assignee);
    }

    /** {@code failedOrder()}: an Out Order on which the assignee recorded a failed attempt. */
    ManualReviewTestApi.Placed failedOrder(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff,
                                           DispatchTestApi.Person assignee) throws Exception {
        return outcomes.failedOrder(PLAIN, customer, staff, assignee);
    }

    /** {@code requestedOrder}'s result: the Order's Tracking Number and id, and its version after the request. */
    record Requested(String trackingNumber, String orderId, long version) {}

    /**
     * {@code requestedOrder(staff, order, reason, note)}: records the request at the current version and asserts the
     * {@code 200}, the version bump, the stored row (reason, stripped note, actor, request id) and the staff detail's
     * open {@code cancellationRequest} (positive control).
     */
    Requested requestedOrder(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order, String reason, String note)
            throws Exception {
        long version = review.version(order.id());
        var response = request(staff, order.id(), version, reason, note);
        var shown = staffDetail(response);
        assertThat(shown).containsEntry("version", (int) version + 1);
        var rows = cancelRequestRows(order.id());
        assertThat(rows.request()).as("the stored request").isNotNull();
        assertThat(rows.request().reason()).isEqualTo(reason);
        assertThat(rows.request().note()).isEqualTo(note.strip());
        assertThat(rows.request().actor()).isEqualTo(staff.username());
        assertThat(rows.request().requestId()).isEqualTo(response.headers().firstValue("X-Request-ID").orElseThrow());
        assertThat(rows.request().orderVersion()).isEqualTo(version + 1);
        assertThat(cancellationRequest(shown)).containsEntry("reason", reason).containsEntry("actor", staff.username());
        return new Requested(order.tracking(), order.id(), version + 1);
    }

    /** {@link #requestedOrder} with a {@link #syntheticRequestNote()}. */
    Requested requestedOrder(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order, String reason)
            throws Exception {
        return requestedOrder(staff, order, reason, syntheticRequestNote());
    }

    /** One coordination note at the current version; asserts the {@code 200}, the version bump and the stored row. */
    Map<String, Object> noted(CatalogTestApi.Actor staff, String orderId, String note) throws Exception {
        long version = review.version(orderId);
        long before = noteRows(orderId).size();
        var response = note(staff, orderId, version, note);
        var shown = staffDetail(response);
        assertThat(shown).containsEntry("version", (int) version + 1);
        var rows = noteRows(orderId);
        assertThat(rows).hasSize((int) before + 1);
        assertThat(rows.getLast().note()).isEqualTo(note.strip());
        assertThat(rows.getLast().actor()).isEqualTo(staff.username());
        assertThat(rows.getLast().orderVersion()).isEqualTo(version + 1);
        assertThat(rows.getLast().requestId()).isEqualTo(response.headers().firstValue("X-Request-ID").orElseThrow());
        assertThat(items(cancellationRequest(shown), "notes")).hasSize((int) before + 1);
        return shown;
    }

    // ---- Refusal checks (positive controls stay with the caller) ----

    /**
     * The request route refuses {@code body} with {@code status}/{@code code}; the Order's version, request and note
     * rows and everything a Ticket 37 to 42 command may write are unchanged.
     */
    void refusedRequest(CatalogTestApi.Actor actor, String orderId, Object body, int status, String code)
            throws Exception {
        long version = review.version(orderId);
        var before = written(orderId);
        assertError(request(actor, orderId, body), status, code);
        assertThat(review.version(orderId)).as("version after a refusal").isEqualTo(version);
        assertThat(written(orderId)).as("nothing written").isEqualTo(before);
    }

    /** The note route refuses {@code body}; as {@link #refusedRequest}. */
    void refusedNote(CatalogTestApi.Actor actor, String orderId, Object body, int status, String code)
            throws Exception {
        long version = review.version(orderId);
        var before = written(orderId);
        assertError(note(actor, orderId, body), status, code);
        assertThat(review.version(orderId)).as("version after a refusal").isEqualTo(version);
        assertThat(written(orderId)).as("nothing written").isEqualTo(before);
    }

    // ---- Projections ----

    /**
     * A {@code 200} staff detail of a request, note or outcome answer: the exact top-level keys with
     * {@code cancellationRequest} after {@code assignments} (via {@link CancellationTestApi#staffDetail}) and the
     * section 4.2 object checked by {@link #expectRequest}.
     */
    static Map<String, Object> staffDetail(HttpResponse<String> response) {
        var body = CancellationTestApi.staffDetail(response);
        var order = new ArrayList<>(body.keySet());
        assertThat(order.indexOf("cancellationRequest")).as("cancellationRequest after assignments")
                .isGreaterThan(order.indexOf("assignments"));
        assertThat(order.indexOf("cancellationRequest")).as("cancellationRequest before guestAccess")
                .isLessThan(order.indexOf("guestAccess"));
        expectRequest(body);
        for (var entry : items(body, "history")) {
            assertThat(entry.keySet()).as("no history entry for a request or note").containsExactly("status", "at",
                    "actor", "note", "byCustomer");
        }
        return body;
    }

    /** The {@code cancellationRequest} object of a staff detail (asserts it is present). */
    static Map<String, Object> cancellationRequest(Map<String, Object> detail) {
        assertThat(detail.get("cancellationRequest")).as("cancellationRequest").isNotNull();
        return object(detail.get("cancellationRequest"));
    }

    /**
     * Section 4.2 and D5 on a staff detail: {@code cancellationRequest} is null or has exactly the six keys; the reason
     * is one of the two codes; the {@code outcome} is null while Out or Failed, {@code "DELIVERED"} at Delivered and
     * {@code "RETURNED"} at Returned; a request is only ever on one of those four statuses; at most 20 notes, oldest
     * first, each with exactly its three keys; {@code actor} is a username or null.
     */
    static void expectRequest(Map<String, Object> detail) {
        var value = detail.get("cancellationRequest");
        if (value == null) return;
        var request = object(value);
        assertThat(request.keySet()).containsExactlyElementsOf(REQUEST_KEYS);
        assertThat(request.get("reason")).isIn(REASONS.toArray());
        assertThat((String) request.get("note")).isNotBlank().hasSizeLessThanOrEqualTo(MAX_NOTE);
        Instant requestedAt = Instant.parse((String) request.get("at"));
        var status = detail.get("status");
        assertThat(status).as("a request exists only after dispatch").isIn(OUT, FAILED, DELIVERED, RETURNED);
        switch ((String) status) {
            case OUT, FAILED -> assertThat(request.get("outcome")).isNull();
            case DELIVERED -> assertThat(request.get("outcome")).isEqualTo(DELIVERED);
            default -> assertThat(request.get("outcome")).isEqualTo(RETURNED);
        }
        var notes = items(request, "notes");
        assertThat(notes).hasSizeLessThanOrEqualTo(MAX_NOTES);
        Instant previous = requestedAt;
        for (var entry : notes) {
            assertThat(entry.keySet()).containsExactlyElementsOf(NOTE_KEYS);
            assertThat((String) entry.get("note")).isNotBlank().hasSizeLessThanOrEqualTo(MAX_NOTE);
            Instant at = Instant.parse((String) entry.get("at"));
            assertThat(at).as("notes are oldest first").isAfterOrEqualTo(previous);
            previous = at;
        }
    }

    /** The staff detail, through the staff route, with {@link #staffDetail} applied. */
    Map<String, Object> staffView(CatalogTestApi.Actor staff, String orderId) throws Exception {
        return staffDetail(checkout.staffDetail(staff, orderId));
    }

    /** The staff queue item of the Order from {@code ?query} (empty for All); null when it is not listed. */
    Map<String, Object> queueItem(CatalogTestApi.Actor staff, String query, String orderId) throws Exception {
        var item = review.queueItem(staff, query, orderId);
        if (item != null) {
            assertThat(item.keySet()).containsExactlyElementsOf(QUEUE_KEYS);
            assertThat(item.get("cancellationRequested")).isInstanceOf(Boolean.class);
        }
        return item;
    }

    /** The customer or guest option of the placed Order ({@code REQUESTED} while a request is open). */
    String optionShown(ManualReviewTestApi.Placed order) throws Exception { return cancels.optionShown(order); }

    // ---- SQL by Order id ----

    /** The Order's one {@code cancellation_requests} row. */
    record RequestRow(String reason, String note, String actor, Instant requestedAt, String requestId,
                      long orderVersion) {}

    /** One {@code cancellation_request_notes} row. */
    record NoteRow(String note, String actor, Instant notedAt, String requestId, long orderVersion) {}

    /** {@code cancelRequestRows}: the single request row (null when none) and its notes, oldest first. */
    record CancelRows(RequestRow request, List<NoteRow> notes) {}

    /** {@code cancelRequestRows(order)} (e2e plan section 4). */
    CancelRows cancelRequestRows(String orderId) throws SQLException {
        var requests = api.database().query("SELECT r.reason, r.note, u.username, r.requested_at, r.request_id, "
                + "r.order_version FROM cancellation_requests r LEFT JOIN users u ON u.id = r.actor_user_id "
                + "WHERE r.order_id = ?::uuid",
                row -> new RequestRow(row.getString(1), row.getString(2), row.getString(3),
                        row.getObject(4, OffsetDateTime.class).toInstant(), row.getString(5), row.getLong(6)),
                orderId);
        assertThat(requests).as("at most one request per Order").hasSizeLessThanOrEqualTo(1);
        return new CancelRows(requests.isEmpty() ? null : requests.getFirst(), noteRows(orderId));
    }

    /** The request's notes, oldest first (by {@code order_version}). */
    List<NoteRow> noteRows(String orderId) throws SQLException {
        return api.database().query("SELECT n.note, u.username, n.noted_at, n.request_id, n.order_version "
                + "FROM cancellation_request_notes n LEFT JOIN users u ON u.id = n.actor_user_id "
                + "WHERE n.order_id = ?::uuid ORDER BY n.order_version",
                row -> new NoteRow(row.getString(1), row.getString(2), row.getObject(3, OffsetDateTime.class).toInstant(),
                        row.getString(4), row.getLong(5)), orderId);
    }

    long requestCount(String orderId) throws SQLException {
        return api.database().single("SELECT count(*) FROM cancellation_requests WHERE order_id = ?::uuid",
                Long.class, orderId);
    }

    /** Every request and note row of every Order, as text (a refusal on any Order changes none). */
    List<String> requestTables() throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("cancellation_requests", "cancellation_request_notes")) {
            rows.addAll(api.database().query("SELECT r::text FROM " + table + " r ORDER BY r::text",
                    row -> table + "|" + row.getString(1)));
        }
        return rows;
    }

    /**
     * Everything a Ticket 37 to 42 command or a Ticket 43 command may write for this Order, as text: equal values mean
     * nothing was written.
     */
    List<String> written(String orderId) throws SQLException {
        var rows = new ArrayList<>(cancels.written(orderId));
        rows.addAll(api.database().query("SELECT r::text FROM cancellation_requests r WHERE order_id = ?::uuid "
                + "ORDER BY r::text", row -> "cancellation_requests|" + row.getString(1), orderId));
        rows.addAll(api.database().query("SELECT r::text FROM cancellation_request_notes r WHERE order_id = ?::uuid "
                + "ORDER BY r::text", row -> "cancellation_request_notes|" + row.getString(1), orderId));
        return rows;
    }

    /**
     * C17 {@code tableFingerprint}: products, categories, discounts and the catalog version, every order line, both
     * revision tables, {@code cod_collections}, {@code refund_requests} (Ticket 35, always present) and the outbox rows per
     * Order and type (a count, because delivery workers move row state). Equal values across a request or note mean none
     * of these changed. The read is whole-table, so take both readings with no other actor writing: safe only because
     * the ITs of a class run sequentially on a per-run schema (never around a concurrent test's writes).
     */
    List<String> tableFingerprint() throws SQLException {
        var database = api.database();
        var rows = new ArrayList<String>();
        for (String table : List.of("products", "product_categories", "discounts", "catalog_version", "order_lines",
                "order_revisions", "order_revision_lines", "cod_collections", "refund_requests")) {
            rows.addAll(database.query("SELECT r::text FROM " + table + " r ORDER BY r::text",
                    row -> table + "|" + row.getString(1)));
        }
        rows.addAll(database.query("SELECT order_id::text || '|' || event_type || '|' || count(*) FROM outbox_events "
                + "GROUP BY order_id, event_type ORDER BY 1", row -> "outbox_events|" + row.getString(1)));
        return rows;
    }

    /**
     * The backend R1 fingerprint of one Order (e2e plan section 4): {@link #tableFingerprint}, the Order's money
     * ({@code ManualReviewTestApi.moneyFingerprint}, which leaves status and version out), its dispatched snapshot, its
     * status rows, its assignment rows and its review rows. Only {@code orders.version} and the request and note rows
     * may change across a request or note.
     */
    List<String> r1Fingerprint(String orderId) throws SQLException {
        var rows = new ArrayList<>(tableFingerprint());
        rows.addAll(review.moneyFingerprint(orderId));
        rows.addAll(outcomes.dispatchedSnapshot(orderId));
        outcomes.statusEvents(orderId).forEach(event -> rows.add("order_status_changes|" + event));
        dispatch.assignmentRows(orderId).forEach(row -> rows.add("order_assignments|" + row));
        review.reviewRows(orderId).forEach(row -> rows.add("order_reviews|" + row));
        return rows;
    }

    /** {@code orders.status} as stored. */
    String status(String orderId) throws SQLException { return cancels.storedStatus(orderId); }

    /** The Order's outbox rows of {@code eventType}. */
    long events(String orderId, String eventType) throws SQLException { return outcomes.events(orderId, eventType); }

    /** Every outbox row of the Order, event types sorted (a request or note writes none). */
    List<String> outbox(String orderId) throws SQLException { return review.outboxEvents(orderId); }

    // ---- Order-row blocker on its own JDBC connection ----

    /** A connection holding the Order row {@code FOR UPDATE}; commit or roll back, then close. */
    Connection holdOrder(String orderId) throws SQLException { return cancels.holdOrder(orderId); }

    /** The backend pid of a holder connection, for {@code ConcurrentDiscountIT.awaitBlocked}. */
    static int pid(Connection connection) throws SQLException { return CancellationTestApi.pid(connection); }
}
