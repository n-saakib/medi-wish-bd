package bd.mediwish.testsupport;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Order rows written by SQL for the migration tests. A row is a map from column to SQL literal. Each builder names only
 * the columns of the change set that created its table, so it also works on a schema that stops at that change set.
 */
public final class OrderRows {
    /** A syntactically valid, unusable Argon2id verifier, as an SQL literal. */
    public static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    private static final String SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    private static final AtomicInteger MOBILES = new AtomicInteger();

    private OrderRows() {
    }

    /** A User with one role and a mobile of its own. */
    public static UUID user(TestDatabase db, String role) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, ? FROM u", id, "migration_" + id,
                "019%08d".formatted(MOBILES.incrementAndGet()), role);
        return id;
    }

    public static String literal(UUID id) {
        return id == null ? "NULL" : "'" + id + "'";
    }

    /** An account Order of {@code user}: Placed, 100.00 of items and a 17.25 fee. */
    public static Map<String, String> account(UUID user) {
        var row = row("id", newId(), "tracking_number", tracking(), "status", "'PLACED'", "payment_method", "'COD'",
                "customer_user_id", literal(user), "guest_binding_hash", "NULL", "guest_password_verifier", "NULL",
                "placement_id", newId(), "request_fingerprint", "'" + "f".repeat(64) + "'");
        row.putAll(row("recipient_name", "'Recipient'", "mobile", "'01700000009'", "address_line", "'House 1'",
                "city", "'City'", "items_total", "100.00", "saving_total", "0.00", "delivery_fee", "17.25",
                "original_total", "117.25", "priced_on", "DATE '2020-01-15'", "placed_at", "now()"));
        return row;
    }

    public static Map<String, String> guest() {
        var row = account(null);
        row.put("guest_binding_hash", "'" + "a".repeat(64) + "'");
        row.put("guest_password_verifier", VERIFIER);
        return row;
    }

    /** A discounted Product line: two packs at 9.00 instead of 10.00. */
    public static Map<String, String> line(String order, Object number) {
        var row = row("order_id", order, "line_number", number.toString(), "item_type", "'PRODUCT'", "item_id", newId(),
                "name", "'Synthetic Product'", "generic_name", "'Synthetic generic'", "sale_unit", "'1 piece'",
                "require_validation", "false", "quantity", "2");
        row.putAll(row("selling_price", "10.00", "mrp", "12.00", "unit_price", "9.00", "unit_saving", "1.00",
                "discount_id", newId(), "discount_target_type", "'PRODUCT'", "discount_kind", "'PERCENTAGE'",
                "discount_value", "10.00", "line_total", "18.00"));
        return row;
    }

    public static Map<String, String> outbox(String order, String type) {
        return row("id", newId(), "event_type", "'" + type + "'", "order_id", order, "created_at", "now()");
    }

    public static Map<String, String> delivery(String event) {
        return row("id", newId(), "outbox_event_id", event, "channel", "'SMS'", "dedupe_key", dedupeKey(),
                "state", "'PENDING'", "attempts", "0", "next_attempt_at", "now()", "created_at", "now()",
                "updated_at", "now()");
    }

    public static Map<String, String> statusChange(String order, String from, String to, long version) {
        return row("id", newId(), "order_id", order, "from_status", "'" + from + "'", "to_status", "'" + to + "'",
                "order_version", String.valueOf(version), "occurred_at", "now()", "request_id", "'synthetic-request'");
    }

    /** An assignment of {@code person}, who may be null. */
    public static Map<String, String> assignment(String order, UUID person, long version) {
        return row("id", newId(), "order_id", order, "delivery_person_user_id", literal(person),
                "order_version", String.valueOf(version), "occurred_at", "now()", "request_id", "'synthetic-request'");
    }

    /** An active COD collection of the whole total. */
    public static Map<String, String> collection(String order) {
        return row("id", newId(), "order_id", order, "amount", "117.25", "collected_at", "now() - interval '1 minute'",
                "order_version", "4", "recorded_at", "now()");
    }

    /** A pending Customer refund request. */
    public static Map<String, String> refundRequest(String order) {
        return row("id", newId(), "order_id", order, "source", "'CUSTOMER'", "state", "'PENDING_REVIEW'",
                "requested_amount", "117.25", "customer_reason", "'Synthetic reason'", "requested_at", "now()",
                "order_version", "5");
    }

    public static Map<String, String> refund(String order, String request) {
        return row("id", newId(), "order_id", order, "refund_request_id", request, "amount", "100.00",
                "refunded_on", "CURRENT_DATE", "reference", "'Synthetic reference'", "recorded_at", "now()",
                "order_version", "7");
    }

    /** Revision 2: one of the two packs of line 1 remains. */
    public static Map<String, String> revision(String order) {
        var row = row("id", newId(), "order_id", order, "revision_number", "2", "order_version", "1",
                "items_total", "50.00", "saving_total", "0.00", "delivery_fee", "17.25", "total", "67.25");
        row.putAll(row("note", "'Synthetic agreement'", "occurred_at", "now()", "request_id", "'synthetic-request'"));
        return row;
    }

    public static Map<String, String> cancellationRequest(String order) {
        return row("id", newId(), "order_id", order, "reason", "'CUSTOMER_REQUEST'", "note",
                "'Synthetic request note'", "order_version", "5", "requested_at", "now()",
                "request_id", "'synthetic-request'");
    }

    /**
     * A copy with the changes and, where the row has them, a fresh id, Tracking Number, placement id and dedupe key,
     * so only the changed values can fail.
     */
    public static Map<String, String> with(Map<String, String> base, Map<String, String> changes) {
        var row = new LinkedHashMap<>(base);
        row.computeIfPresent("id", (column, value) -> newId());
        row.computeIfPresent("tracking_number", (column, value) -> tracking());
        row.computeIfPresent("placement_id", (column, value) -> newId());
        row.computeIfPresent("dedupe_key", (column, value) -> dedupeKey());
        row.putAll(changes);
        return row;
    }

    public static int insert(TestDatabase db, String table, Map<String, String> row) throws SQLException {
        return db.update("INSERT INTO " + table + "(" + String.join(",", row.keySet()) + ") VALUES("
                + String.join(",", row.values()) + ")");
    }

    /**
     * An Order with one line of 100.00, moved by SQL into {@code status} with the status changes and the assignment a
     * real Order would have. {@code owner} null makes a guest Order; {@code person} is the Delivery person of an Order
     * that is Ready or later. Returns the Order id as an SQL literal.
     */
    public static String orderIn(TestDatabase db, UUID owner, UUID person, String status) throws SQLException {
        var row = owner == null ? guest() : account(owner);
        String order = row.get("id");
        insert(db, "orders", row);
        insert(db, "order_lines", with(line(order, 1), Map.of("selling_price", "50.00", "mrp", "NULL",
                "unit_price", "50.00", "unit_saving", "0.00", "discount_id", "NULL", "discount_target_type", "NULL",
                "discount_kind", "NULL", "discount_value", "NULL", "line_total", "100.00")));
        var path = switch (status) {
            case "PLACED" -> List.<String>of();
            case "CANCELLED" -> List.of("CANCELLED");
            case "CONFIRMED" -> List.of("CONFIRMED");
            case "READY_FOR_DELIVERY" -> List.of("CONFIRMED", "READY_FOR_DELIVERY");
            case "OUT_FOR_DELIVERY" -> List.of("CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY");
            case "DELIVERED" -> List.of("CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED");
            case "FAILED_DELIVERY" ->
                    List.of("CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY");
            case "RETURNED" -> List.of("CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY",
                    "RETURNED");
            default -> throw new IllegalArgumentException("No path to " + status);
        };
        String from = "PLACED";
        long version = 0;
        for (String to : path) {
            version++;
            String also = switch (to) {
                case "READY_FOR_DELIVERY" -> ", delivery_person_user_id = " + literal(person);
                case "OUT_FOR_DELIVERY" -> ", dispatched_contents_revision = 1, dispatched_at = now()";
                default -> "";
            };
            db.update("UPDATE orders SET status = '" + to + "', version = " + version + also + " WHERE id = " + order);
            var change = statusChange(order, from, to, version);
            if (to.equals("FAILED_DELIVERY")) change.put("note", "'Synthetic note'");
            insert(db, "order_status_changes", change);
            if (to.equals("READY_FOR_DELIVERY")) insert(db, "order_assignments", assignment(order, person, version));
            from = to;
        }
        return order;
    }

    /** Columns and literals in turn, keeping their order. */
    private static Map<String, String> row(String... pairs) {
        var row = new LinkedHashMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) row.put(pairs[i], pairs[i + 1]);
        return row;
    }

    private static String newId() {
        return literal(UUID.randomUUID());
    }

    private static String tracking() {
        return "'MW-" + symbols(4) + "-" + symbols(4) + "'";
    }

    private static String dedupeKey() {
        return "'" + symbols(20) + "'";
    }

    private static String symbols(int count) {
        var symbols = new StringBuilder();
        for (int i = 0; i < count; i++) {
            symbols.append(SYMBOLS.charAt(ThreadLocalRandom.current().nextInt(SYMBOLS.length())));
        }
        return symbols.toString();
    }
}
