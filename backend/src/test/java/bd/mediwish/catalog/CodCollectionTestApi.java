package bd.mediwish.catalog;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 shared IT helper (e2e plan section 5): the two collection commands and the Cash to record read as an actor,
 * the {@code deliveredOrder}, {@code deliveredOrderOfTotal}, {@code collectedOrder} and {@code ordersByStatus} builders
 * (their end states asserted), the exact widened staff detail {@code payment} check (implementation plan C4, with the
 * D12 consistency rules), and SQL readers for {@code cod_collections}: every row of an Order, the active total over the
 * table (R1 inflation checks) and the C8 read seam after {@code FOR UPDATE}. Everything goes through the real HTTP API
 * and real PostgreSQL; no production type is used. Amounts, notes and reasons are compared by equality only.
 */
final class CodCollectionTestApi {
    static final String DELIVERED = DeliveryOutcomeTestApi.DELIVERED;
    static final String NOT_COLLECTED = "NOT_COLLECTED";
    static final String COLLECTED = "COLLECTED";
    /** A short synthetic note and reason for accepted commands. */
    static final String NOTE = "Customer paid in full.";
    static final String REASON = "Typed the wrong amount.";
    /** C4: the exact {@code payment} keys, in contract order, widened by Ticket 35 A7 (W21). */
    static final List<String> PAYMENT_KEYS = List.of("method", "state", "payable", "collected", "excess", "collections",
            "refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds");
    /** C4: the exact collection entry keys, in contract order. */
    static final List<String> ENTRY_KEYS = List.of("amount", "collectedAt", "recordedAt", "actor", "note", "voidedAt",
            "voidedBy", "voidReason");
    /** The staff detail keys; Ticket 42 changes only the shape of {@code payment}. */
    private static final List<String> DETAIL_KEYS = List.of("id", "trackingNumber", "version", "revision",
            "orderType", "status", "review", "payment", "placedAt", "lines", "summary", "delivery", "history",
            "revisions", "reviews", "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
    private static final Pattern MONEY = Pattern.compile("[0-9]+\\.[0-9]{2}");
    /** Words no customer, guest, delivery or queue projection may carry after a collection (D13, OD8). */
    static final List<String> COLLECTION_WORDS = List.of("collections", "collected", "excess", "payable", "voided",
            "voidReason", "recordedAt");

    private final DeliveryOutcomeTestApi outcomes;
    private final DispatchTestApi dispatch;
    private final ManualReviewTestApi review;
    private final CheckoutApi checkout;
    private final DiscountTestApi api;

    CodCollectionTestApi(DeliveryOutcomeTestApi outcomes) {
        this.outcomes = outcomes;
        this.dispatch = outcomes.dispatch();
        this.review = dispatch.review();
        this.checkout = review.checkout();
        this.api = checkout.api();
    }

    // ---- Paths and bodies ----

    static String collectionPath(Object orderId) { return STAFF_ORDERS + "/" + orderId + "/collection"; }

    static String voidPath(Object orderId) { return collectionPath(orderId) + "/void"; }

    /** The record body: exactly {@code version}, {@code amount}, {@code collectedAt}, {@code note}, in contract order. */
    static Map<String, Object> recordBody(long version, Object amount, Object collectedAt, Object note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("amount", amount);
        body.put("collectedAt", collectedAt);
        body.put("note", note);
        return body;
    }

    /** The void body: exactly {@code version} and {@code reason}. */
    static Map<String, Object> voidBody(long version, Object reason) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("reason", reason);
        return body;
    }

    /** An amount as the API sends it: a string at scale 2. */
    static String text(BigDecimal amount) { return amount.setScale(2, java.math.RoundingMode.UNNECESSARY).toPlainString(); }

    /** A collection time as the client sends it: the instant floored to the minute, in UTC with seconds and {@code Z}. */
    static String minuteText(Instant at) { return at.truncatedTo(ChronoUnit.MINUTES).toString(); }

    // ---- Commands ----

    HttpResponse<String> recordCollection(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", collectionPath(orderId), actor, body);
    }

    HttpResponse<String> recordCollection(CatalogTestApi.Actor actor, Object orderId, long version, String amount,
                                          Instant collectedAt, String note) throws Exception {
        return recordCollection(actor, orderId, recordBody(version, amount, minuteText(collectedAt), note));
    }

    HttpResponse<String> recordCollection(CatalogTestApi.Actor actor, Object orderId, long version, BigDecimal amount,
                                          Instant collectedAt, String note) throws Exception {
        return recordCollection(actor, orderId, version, text(amount), collectedAt, note);
    }

    HttpResponse<String> voidCollection(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", voidPath(orderId), actor, body);
    }

    HttpResponse<String> voidCollection(CatalogTestApi.Actor actor, Object orderId, long version, String reason)
            throws Exception {
        return voidCollection(actor, orderId, voidBody(version, reason));
    }

    /** The Cash to record read; {@code query} is appended as given (for example {@code ?collection=DUE}). */
    HttpResponse<String> due(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", STAFF_ORDERS + query, actor, null);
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

    /** {@code deliveredOrder}: out for delivery, then Delivered by the assignee; asserts {@code DELIVERED}. */
    ManualReviewTestApi.Placed deliveredOrder(DispatchTestApi.Kind kind, CatalogTestApi.Actor customer,
                                              CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        var order = outcomes.outOrder(kind, customer, staff, assignee);
        delivered(order, assignee);
        return order;
    }

    /**
     * A plain Order whose payable total is exactly {@code total} (the item price is {@code total} minus the delivery
     * fee), confirmed, ready, picked up and Delivered; asserts {@code DELIVERED} and the total.
     */
    ManualReviewTestApi.Placed deliveredOrderOfTotal(String total, CatalogTestApi.Actor customer,
                                                     CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        BigDecimal item = new BigDecimal(total).subtract(new BigDecimal(checkout.deliveryFee()));
        assertThat(item).as("item price for the wanted total").isPositive();
        var order = review.place(customer, PublicCartQuoteIT.line(checkout.product(item.toPlainString()), 1));
        assertThat(checkout.staffConfirm(staff, order.id(), Map.of("version", review.version(order.id())))
                .statusCode()).as("confirm").isEqualTo(200);
        dispatch.markReady(order, staff, assignee);
        dispatch.pickedUp(assignee, order.id());
        delivered(order, assignee);
        assertThat(payable(order.id())).isEqualByComparingTo(total);
        return order;
    }

    private void delivered(ManualReviewTestApi.Placed order, DispatchTestApi.Person assignee) throws Exception {
        var item = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(assignee.session(), order.id(),
                review.version(order.id())));
        assertThat(item).containsEntry("status", DELIVERED);
        assertThat(status(order.id())).isEqualTo(DELIVERED);
    }

    /** {@code collectedOrder}: {@link #deliveredOrder} plus one record of the payable amount; asserts the end state. */
    ManualReviewTestApi.Placed collectedOrder(DispatchTestApi.Kind kind, CatalogTestApi.Actor customer,
                                              CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        var order = deliveredOrder(kind, customer, staff, assignee);
        recorded(staff, order.id(), payable(order.id()), null);
        return order;
    }

    /**
     * The staff member records {@code amount} (payable when null) at the current version with the Delivered minute;
     * asserts the {@code 200} detail is {@code COLLECTED} and returns it.
     */
    Map<String, Object> recorded(CatalogTestApi.Actor staff, String orderId, BigDecimal amount, String note)
            throws Exception {
        long version = review.version(orderId);
        BigDecimal sent = amount == null ? payable(orderId) : amount;
        var shown = detail(recordCollection(staff, orderId, version, sent, deliveredMinute(orderId), note));
        assertThat(shown).containsEntry("version", (int) version + 1);
        assertThat(expectPayment(shown)).containsEntry("state", COLLECTED).containsEntry("collected", text(sent));
        return shown;
    }

    /** One Order in each status other than Delivered, by status name; Cancelled is a rejected flagged Order. */
    Map<String, ManualReviewTestApi.Placed> ordersByStatus(CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        var orders = new LinkedHashMap<String, ManualReviewTestApi.Placed>();
        orders.put("PLACED", review.plain(null));
        orders.put("CONFIRMED", dispatch.confirmed(DispatchTestApi.Kind.PLAIN, null, staff));
        orders.put(DispatchTestApi.READY, dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, null, staff, assignee).order());
        orders.put(DispatchTestApi.OUT, outcomes.outOrder(DispatchTestApi.Kind.PLAIN, null, staff, assignee));
        orders.put(DeliveryOutcomeTestApi.FAILED, outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, staff, assignee));
        var returned = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, staff, assignee);
        assertThat(outcomes.returned(staff, returned.id(), review.version(returned.id())).statusCode())
                .as("returned").isEqualTo(200);
        orders.put(DeliveryOutcomeTestApi.RETURNED, returned);
        var cancelled = review.flagged(null);
        assertThat(review.reject(staff, cancelled.id(), review.version(cancelled.id()), "Synthetic reason")
                .statusCode()).as("reject").isEqualTo(200);
        orders.put("CANCELLED", cancelled);
        orders.forEach((status, order) -> {
            try {
                assertThat(status(order.id())).as("status of the %s Order", status).isEqualTo(status);
            } catch (SQLException e) {
                throw new IllegalStateException(e);
            }
        });
        return orders;
    }

    // ---- Reads ----

    /** The {@code 200} staff detail of the Order with the widened {@code payment} checked (C4). */
    Map<String, Object> detail(CatalogTestApi.Actor actor, Object orderId) throws Exception {
        return detail(checkout.staffDetail(actor, orderId));
    }

    /** A {@code 200} staff detail: the Ticket 34 to 41 keys and a C4 {@code payment}. */
    static Map<String, Object> detail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("detail status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrderElementsOf(DETAIL_KEYS);
        expectPayment(body);
        return body;
    }

    /**
     * C4 and D12 on a staff detail's {@code payment}: exact keys and order, {@code payable} equals {@code summary.total},
     * money strings at scale 2, entries with their exact keys oldest first, at most one active entry, and {@code state},
     * {@code collected} and {@code excess} derived from that entry. Returns the {@code payment} object.
     */
    static Map<String, Object> expectPayment(Map<String, Object> detail) {
        var payment = object(detail.get("payment"));
        assertThat(payment.keySet()).containsExactlyElementsOf(PAYMENT_KEYS);
        assertThat(payment.get("method")).isEqualTo("COD");
        assertThat((String) payment.get("payable")).matches(MONEY).isEqualTo(object(detail.get("summary")).get("total"));
        assertThat((String) payment.get("collected")).matches(MONEY);
        assertThat((String) payment.get("excess")).matches(MONEY);
        var entries = items(payment, "collections");
        var active = new ArrayList<Map<String, Object>>();
        Instant previous = null;
        for (var entry : entries) {
            assertThat(entry.keySet()).containsExactlyElementsOf(ENTRY_KEYS);
            assertThat((String) entry.get("amount")).matches(MONEY);
            assertThat(new BigDecimal((String) entry.get("amount"))).isPositive();
            Instant.parse((String) entry.get("collectedAt"));
            Instant recorded = Instant.parse((String) entry.get("recordedAt"));
            // C4 orders entries by order_version, which the wire omits. Each record commits under the Order row lock
            // at a higher version than the previous one, so recordedAt never decreases along that order: a
            // non-decreasing recordedAt is the observable proxy here; collectionRows (ORDER BY order_version) is the
            // exact order for tests that compare entries with rows.
            assertThat(recorded).as("entries are oldest first").isAfterOrEqualTo(previous == null ? recorded : previous);
            previous = recorded;
            if (entry.get("note") != null) assertThat((String) entry.get("note")).isNotBlank().hasSizeLessThanOrEqualTo(500);
            if (entry.get("voidedAt") == null) {
                active.add(entry);
                assertThat(entry.get("voidedBy")).isNull();
                assertThat(entry.get("voidReason")).isNull();
            } else {
                Instant.parse((String) entry.get("voidedAt"));
                assertThat((String) entry.get("voidReason")).isNotBlank().hasSizeLessThanOrEqualTo(500);
            }
        }
        assertThat(active).as("at most one active entry").hasSizeLessThanOrEqualTo(1);
        var payable = new BigDecimal((String) payment.get("payable"));
        if (active.isEmpty()) {
            assertThat(payment).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00")
                    .containsEntry("excess", "0.00");
        } else {
            var collected = new BigDecimal((String) active.getFirst().get("amount"));
            assertThat(payment).containsEntry("state", COLLECTED).containsEntry("collected", text(collected))
                    .containsEntry("excess", text(collected.subtract(payable).max(BigDecimal.ZERO)));
        }
        return payment;
    }

    /** The collected figure of a detail's {@code payment}, as text. */
    static String collectedText(Map<String, Object> detail) { return (String) object(detail.get("payment")).get("collected"); }

    /** The entries of a detail's {@code payment.collections}. */
    static List<Map<String, Object>> entries(Map<String, Object> detail) {
        return items(object(detail.get("payment")), "collections");
    }

    /** {@code orders.status}. */
    String status(String orderId) throws SQLException {
        return api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, orderId);
    }

    /**
     * The Order's current payable total (D11 as revised by Ticket 39): the latest revision's total, else
     * {@code original_total}.
     */
    BigDecimal payable(String orderId) throws SQLException {
        return new BigDecimal(api.database().single("SELECT COALESCE(rev.total, o.original_total)::text FROM orders o "
                + "LEFT JOIN order_revisions rev ON rev.order_id = o.id AND rev.revision_number = o.revision_number "
                + "WHERE o.id = ?::uuid", String.class, orderId));
    }

    /** The time the Order became Delivered, from its one status row. */
    Instant deliveredAt(String orderId) throws SQLException {
        return outcomes.statusEvents(orderId).stream().filter(event -> event.to().equals(DELIVERED)).findFirst()
                .orElseThrow().at();
    }

    /** The Delivered minute: inside the accepted window by construction (not before pickup, not in the future). */
    Instant deliveredMinute(String orderId) throws SQLException {
        return deliveredAt(orderId).truncatedTo(ChronoUnit.MINUTES);
    }

    /** {@code minute_floor(dispatched_at)}: the earliest accepted collection time. */
    Instant pickupMinute(String orderId) throws SQLException {
        return dispatch.dispatchedAt(orderId).truncatedTo(ChronoUnit.MINUTES);
    }

    // ---- SQL by Order id ----

    /** One {@code cod_collections} row as stored; {@code amount} is the {@code NUMERIC(13,2)} text. */
    record CollectionRow(String amount, Instant collectedAt, Instant recordedAt, String note, String actor,
                         boolean hasRequestId, long orderVersion, Instant voidedAt, String voidedBy, String voidReason,
                         Long voidOrderVersion) {
        boolean voided() { return voidedAt != null; }
    }

    /** Every row of the Order, voided ones included, oldest first. */
    List<CollectionRow> collectionRows(String orderId) throws SQLException {
        return api.database().query("SELECT c.amount::text, c.collected_at, c.recorded_at, c.note, a.username, "
                + "c.request_id IS NOT NULL, c.order_version, c.voided_at, v.username, c.void_reason, "
                + "c.void_order_version FROM cod_collections c LEFT JOIN users a ON a.id = c.actor_user_id "
                + "LEFT JOIN users v ON v.id = c.voided_by_user_id WHERE c.order_id = ?::uuid "
                + "ORDER BY c.order_version",
                row -> new CollectionRow(row.getString(1), row.getObject(2, OffsetDateTime.class).toInstant(),
                        row.getObject(3, OffsetDateTime.class).toInstant(), row.getString(4), row.getString(5),
                        row.getBoolean(6), row.getLong(7), instant(row.getObject(8, OffsetDateTime.class)),
                        row.getString(9), row.getString(10), row.getObject(11, Long.class)), orderId);
    }

    /** The Order's active (not voided) rows. */
    List<CollectionRow> activeRows(String orderId) throws SQLException {
        return collectionRows(orderId).stream().filter(row -> !row.voided()).toList();
    }

    /** The sum and number of active rows over the whole table (R1: duplicates cannot inflate). */
    record Total(BigDecimal amount, long count) {}

    Total collectionTotal() throws SQLException {
        return api.database().query("SELECT COALESCE(sum(amount), 0), count(*) FROM cod_collections "
                + "WHERE voided_at IS NULL", row -> new Total(row.getBigDecimal(1), row.getLong(2))).getFirst();
    }

    /** Every {@code cod_collections} row of the Order as text, for equality checks. */
    List<String> collectionText(String orderId) throws SQLException {
        return api.database().query("SELECT r::text FROM cod_collections r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> "cod_collections|" + row.getString(1), orderId);
    }

    /**
     * Everything a Ticket 37, 40, 41, 42 or 35 command may write for this Order, as text: equal means nothing written.
     * Ticket 35: the Order's {@code refund_requests} rows (a record above the total opens one, a void withdraws it).
     */
    List<String> written(String orderId) throws SQLException {
        var rows = new ArrayList<>(outcomes.written(orderId));
        rows.addAll(collectionText(orderId));
        rows.addAll(api.database().query("SELECT r::text FROM refund_requests r WHERE order_id = ?::uuid "
                + "ORDER BY r::text", row -> "refund_requests|" + row.getString(1), orderId));
        return rows;
    }

    /**
     * The Order's total columns and lines without status, version, contents revision and dispatch columns: what a
     * collection must never change. Unlike {@code moneyFingerprint} it carries no table counts, which a record raises.
     */
    List<String> totals(String orderId) throws SQLException {
        var rows = new ArrayList<>(api.database().query("SELECT (to_jsonb(r) - 'status' - 'version' "
                + "- 'contents_revision' - 'delivery_person_user_id' - 'dispatched_contents_revision' "
                + "- 'dispatched_at')::text FROM orders r WHERE id = ?::uuid", row -> row.getString(1), orderId));
        rows.addAll(dispatch.lineRows(orderId));
        return rows;
    }

    /**
     * C8: the Order's collected amount read in the caller's transaction after taking the Order row lock
     * ({@code FOR UPDATE}); zero when no active collection exists. Ticket 35 reads it this way.
     */
    BigDecimal collectedForUpdate(String orderId) throws SQLException {
        try (Connection connection = api.database().connect()) {
            connection.setAutoCommit(false);
            lockOrder(connection, orderId);
            BigDecimal collected;
            try (var read = connection.prepareStatement("SELECT COALESCE((SELECT amount FROM cod_collections "
                    + "WHERE order_id = ?::uuid AND voided_at IS NULL), 0)")) {
                read.setString(1, orderId);
                try (var result = read.executeQuery()) {
                    result.next();
                    collected = result.getBigDecimal(1);
                }
            }
            connection.commit();
            return collected;
        }
    }

    // ---- Order row blockers (IT-42-06) ----

    /** Takes the Order row lock ({@code FOR UPDATE}) in {@code blocker}'s open transaction. */
    static void lockOrder(Connection blocker, String orderId) throws SQLException {
        try (var statement = blocker.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
            statement.setString(1, orderId);
            statement.execute();
        }
    }

    /** The backend pid of {@code connection}, for {@code ConcurrentDiscountIT.awaitBlocked}. */
    static int pid(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }

    private static Instant instant(OffsetDateTime time) { return time == null ? null : time.toInstant(); }
}
