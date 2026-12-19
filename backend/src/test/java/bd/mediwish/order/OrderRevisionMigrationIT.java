package bd.mediwish.order;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 39 IT-39-08 (AC7): changeset {@code 039-order-revisions} on an empty schema, applied once by id, with a
 * no-op rerun; as an upgrade from {@code 035-refund-requests} (Ticket 35, itself after {@code 038-cancel-policy}) over Orders in every status, flagged approved and rejected
 * Orders, assignments, Ticket 41 notes, Ticket 42 collections (active and voided), Ticket 38 cancellations and outbox
 * rows of every type: every row unchanged apart from the new {@code orders.revision_number}, every existing Order has
 * revision 1 and no revision record, and its payable equals {@code original_total}. Every new or replaced constraint
 * and index is probed by name with an accepted and a refused row (the DDL is the implementation plan's section 6).
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-39-08 order revisions migration")
class OrderRevisionMigrationIT {
    private static final String CHANGESET = "039-order-revisions";
    private static final List<String> PREVIOUS = List.of("035-refund-requests");
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");
    private static final List<String> REVISION_COLUMNS = List.of("id", "order_id", "revision_number", "order_version",
            "items_total", "saving_total", "delivery_fee", "total", "note", "actor_user_id", "occurred_at", "request_id");
    private static final List<String> LINE_COLUMNS = List.of("order_id", "revision_number", "line_number",
            "previous_quantity", "quantity", "line_total");

    // IT-39-08: empty schema, applied once by id, rerun
    @Test
    @DisplayName("IT-39-08 the changelog installs on an empty schema once and a rerun is a no-op")
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'order_revisions' ORDER BY ordinal_position", r -> r.getString(1), db.schema()))
                    .containsExactlyElementsOf(REVISION_COLUMNS);
            assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'order_revision_lines' ORDER BY ordinal_position", r -> r.getString(1),
                    db.schema())).containsExactlyElementsOf(LINE_COLUMNS);
            assertThat(db.single("SELECT column_default || '|' || is_nullable FROM information_schema.columns "
                    + "WHERE table_schema = ? AND table_name = 'orders' AND column_name = 'revision_number'",
                    String.class, db.schema())).isEqualTo("1|NO");
            assertThat(db.single("SELECT count(*) FROM order_revisions", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM order_revision_lines", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID customer = user(db, "01700000001", "CUSTOMER");
            String order = orderIn(db, customer, null, "PLACED");
            insertRevision(db, order, Map.of());
            insertRevisionLine(db, order, 2, 1, 2, 1, "50.00");
            var before = snapshot(db, true);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db, true)).isEqualTo(before);
        }
    }

    // IT-39-08: upgrade from the preceding changeset
    @Test
    @DisplayName("IT-39-08 an upgrade keeps every row; every Order is revision 1 and its payable is original_total")
    void upgradeKeepsEveryRowAndEveryOrderIsRevisionOne() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'orders' AND column_name = 'revision_number'", Long.class, db.schema())).isZero();
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name IN ('order_revisions', 'order_revision_lines')", Long.class, db.schema()))
                    .isZero();
            UUID customer = user(db, "01700000001", "CUSTOMER");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");
            UUID staff = user(db, "01700000003", "MODERATOR");
            var orders = new ArrayList<String>();
            for (String status : STATUSES) {
                String order = orderIn(db, customer, person, status);
                insertOutbox(db, order, "'ORDER_PLACED'");
                orders.add(order);
            }
            // A flagged Order approved by staff, and a Ticket 37 rejection (Cancelled with a review row).
            String flagged = insertOrder(db, customer, "PLACED");
            insertLine(db, flagged, true);
            db.update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, "
                    + "actor_user_id, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + flagged
                    + ", 'APPROVED', 1, 1, NULL, '" + staff + "', now(), 'synthetic-request')");
            String rejected = insertOrder(db, null, "PLACED");
            insertLine(db, rejected, true);
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + rejected);
            insertChange(db, rejected, 1, "PLACED", "CANCELLED", "NULL", staff);
            db.update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, "
                    + "actor_user_id, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + rejected
                    + ", 'REJECTED', 1, 1, 'Synthetic rejection reason.', '" + staff + "', now(), 'synthetic-request')");
            insertOutbox(db, rejected, "'ORDER_REJECTED'");
            // A Ticket 38 customer cancellation and a staff cancellation with a reason.
            String selfCancelled = insertOrder(db, customer, "PLACED");
            insertLine(db, selfCancelled, false);
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + selfCancelled);
            db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, "
                    + "actor_user_id, occurred_at, request_id, note, by_customer) VALUES ('" + UUID.randomUUID() + "', "
                    + selfCancelled + ", 'PLACED', 'CANCELLED', 1, NULL, now(), 'synthetic-request', NULL, TRUE)");
            insertOutbox(db, selfCancelled, "'ORDER_CANCELLED'");
            // Ticket 42 collections on Delivered Orders, one active and one voided.
            String collected = orderIn(db, customer, person, "DELIVERED");
            insertCollection(db, collected, Map.of("order_version", "4"));
            String voided = orderIn(db, customer, person, "DELIVERED");
            insertCollection(db, voided, Map.of("order_version", "6", "voided_at", "now()", "void_reason", "'Reason'",
                    "void_order_version", "7", "voided_by_user_id", "'" + person + "'"));

            var before = snapshot(db, false);
            migrate(db, false);
            assertThat(snapshot(db, false)).as("rows unchanged apart from the new column").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM orders WHERE revision_number <> 1", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isEqualTo((long) orders.size() + 5);
            assertThat(db.single("SELECT count(*) FROM order_revisions", Long.class)).as("no backfill").isZero();
            assertThat(db.single("SELECT count(*) FROM order_revision_lines", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM orders o LEFT JOIN order_revisions r ON r.order_id = o.id "
                    + "AND r.revision_number = o.revision_number WHERE COALESCE(r.total, o.original_total) "
                    + "<> o.original_total", Long.class)).as("every payable is original_total").isZero();
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE event_type = 'ORDER_REVISED'", Long.class))
                    .isZero();
            assertThat(db.single("SELECT count(DISTINCT event_type) FROM outbox_events", Long.class))
                    .as("every pre-039 outbox type survives the widened check").isEqualTo(8);
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE to_status = 'FAILED_DELIVERY' "
                    + "AND note IS NOT NULL", Long.class)).isEqualTo(2);
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE voided_at IS NULL", Long.class)).isOne();
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE voided_at IS NOT NULL", Long.class)).isOne();
            assertThat(db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? "
                    + "AND indexname = 'uk_outbox_events_order'", String.class, db.schema()))
                    .contains("ORDER_REVISED", "ORDER_OUT_FOR_DELIVERY", "ORDER_DELIVERY_FAILED");
        }
    }

    // IT-39-08: constraint probes by name, each with an accepted and a refused row
    @Test
    @DisplayName("IT-39-08 every new or replaced constraint is probed by name with an accepted and a refused row")
    void constraintsBoundTheRevisionRecordsTheLinesTheCounterAndTheNotices() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID staff = user(db, "01700000001", "MODERATOR");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");
            String order = insertOrder(db, null, "PLACED");
            insertLine(db, order, false);                                               // line 1, quantity 2, 50.00

            // orders.revision_number: 1 to 21.
            for (int value : List.of(1, 21, 2)) {
                db.update("UPDATE orders SET revision_number = " + value + " WHERE id = " + order);
            }
            for (int value : List.of(0, 22, -1)) {
                failure(() -> db.update("UPDATE orders SET revision_number = " + value + " WHERE id = " + order),
                        "23514", "ck_orders_revision_number");
            }
            db.update("UPDATE orders SET revision_number = 1 WHERE id = " + order);

            // order_revisions: number, version, money, total, note.
            for (String number : List.of("2", "21")) {
                insertRevision(db, order, Map.of("revision_number", number, "order_version", number));
            }
            db.update("DELETE FROM order_revisions WHERE order_id = " + order);
            for (String number : List.of("1", "22", "0")) {
                failure(() -> insertRevision(db, order, Map.of("revision_number", number)), "23514",
                        "ck_order_revisions_number");
            }
            insertRevision(db, order, Map.of("revision_number", "2", "order_version", "1"));
            failure(() -> insertRevision(db, order, Map.of("revision_number", "2", "order_version", "2")), "23505",
                    "uk_order_revisions_number");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "1")), "23505",
                    "uk_order_revisions_version");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "0")), "23514",
                    "ck_order_revisions_version");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "-1")), "23514",
                    "ck_order_revisions_version");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "2",
                    "items_total", "0.00", "total", "17.25")), "23514", "ck_order_revisions_money");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "2",
                    "saving_total", "-0.01")), "23514", "ck_order_revisions_money");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "2",
                    "delivery_fee", "-1.00", "total", "49.00")), "23514", "ck_order_revisions_money");
            failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "2",
                    "total", "67.26")), "23514", "ck_order_revisions_total");
            for (String note : List.of("''", "'   '")) {
                failure(() -> insertRevision(db, order, Map.of("revision_number", "3", "order_version", "2",
                        "note", note)), "23514", "ck_order_revisions_note");
            }
            insertRevision(db, order, Map.of("revision_number", "3", "order_version", "2", "saving_total", "0.00",
                    "delivery_fee", "0.00", "total", "50.00"));
            assertThat(db.single("SELECT count(*) FROM order_revisions WHERE order_id = " + order, Long.class))
                    .as("every refused probe wrote nothing").isEqualTo(2);

            // order_revision_lines: quantity and total checks; the two foreign keys; the key.
            insertRevisionLine(db, order, 2, 1, 2, 2, "100.00");                       // unchanged line snapshot (D4)
            failure(() -> insertRevisionLine(db, order, 2, 1, 2, 2, "100.00"), "23505", "pk_order_revision_lines");
            insertRevisionLine(db, order, 3, 1, 2, 1, "50.00");
            String second = insertOrder(db, null, "PLACED");
            insertLine(db, second, false);
            insertLine(db, second, false, 2);                                           // so line-2 probes have one fault
            insertRevision(db, second, Map.of("revision_number", "2", "order_version", "1"));
            insertRevisionLine(db, second, 2, 1, 2, 0, "0.00");                        // removal
            for (String[] row : new String[][]{{"2", "3"}, {"2", "-1"}, {"100", "100"}, {"100", "99"}}) {
                failure(() -> insertRevisionLine(db, second, 2, 2, Integer.parseInt(row[0]), Integer.parseInt(row[1]),
                        "10.00"), "23514", "ck_order_revision_lines_quantity");
            }
            for (String total : List.of("10.00", "0.01")) {
                failure(() -> insertRevisionLine(db, second, 2, 2, 2, 0, total), "23514",
                        "ck_order_revision_lines_total");
            }
            failure(() -> insertRevisionLine(db, second, 2, 2, 2, 1, "-1.00"), "23514", "ck_order_revision_lines_total");
            failure(() -> insertRevisionLine(db, second, 9, 1, 2, 1, "50.00"), "23503", "fk_order_revision_lines_revision");
            failure(() -> insertRevisionLine(db, second, 2, 7, 2, 1, "50.00"), "23503", "fk_order_revision_lines_line");
            assertThat(db.single("SELECT count(*) FROM order_revision_lines WHERE order_id = " + second, Long.class))
                    .isOne();

            // The actor foreign key keeps the record when the User is deleted.
            String third = insertOrder(db, null, "PLACED");
            insertLine(db, third, false);
            insertRevision(db, third, Map.of("revision_number", "2", "order_version", "1", "actor_user_id",
                    "'" + staff + "'"));
            db.update("DELETE FROM users WHERE id = '" + staff + "'");
            assertThat(db.single("SELECT actor_user_id::text FROM order_revisions WHERE order_id = " + third,
                    String.class)).as("ON DELETE SET NULL keeps the row").isNull();

            // Outbox: ORDER_REVISED is admitted any number of times; the other types stay once per Order.
            insertOutbox(db, order, "'ORDER_PLACED'");
            insertOutbox(db, order, "'ORDER_REVISED'");
            insertOutbox(db, order, "'ORDER_REVISED'");
            failure(() -> insertOutbox(db, order, "'ORDER_PLACED'"), "23505", "uk_outbox_events_order");
            insertOutbox(db, order, "'ORDER_CANCELLED'");
            failure(() -> insertOutbox(db, order, "'ORDER_CANCELLED'"), "23505", "uk_outbox_events_order");
            insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            for (String type : List.of("ORDER_PLACED", "ORDER_CONFIRMED", "ORDER_REJECTED", "ORDER_OUT_FOR_DELIVERY",
                    "ORDER_DELIVERED", "ORDER_DELIVERY_FAILED", "ORDER_RETURNED", "ORDER_CANCELLED", "ORDER_REVISED")) {
                insertOutbox(db, insertOrder(db, null, "PLACED"), "'" + type + "'");          // the widened list
            }
            failure(() -> insertOutbox(db, order, "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");
            // Ticket 35 merge: the widened check and the recreated index keep the three REFUND_* types (each needs a
            // refund request, probed by RefundMigrationIT), and the refund index is untouched.
            assertThat(db.single("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = "
                    + "'ck_outbox_events_type' AND connamespace = (SELECT oid FROM pg_namespace WHERE nspname = '"
                    + db.schema() + "')", String.class))
                    .contains("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED", "ORDER_REVISED");
            assertThat(db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? "
                    + "AND indexname = 'uk_outbox_events_order'", String.class, db.schema()))
                    .contains("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED");
            assertThat(db.single("SELECT count(*) FROM pg_indexes WHERE schemaname = ? "
                    + "AND indexname = 'uk_outbox_events_refund'", Long.class, db.schema())).isOne();
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE order_id = " + order
                    + " AND event_type = 'ORDER_REVISED'", Long.class)).isEqualTo(2);

            // Unchanged constraints still hold.
            String other = insertOrder(db, null, "PLACED");
            failure(() -> db.update("UPDATE orders SET original_total = 1.00 WHERE id = " + other), "23514",
                    "ck_orders_total");
            failure(() -> db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, "
                    + "generic_name, sale_unit, require_validation, quantity, selling_price, mrp, unit_price, "
                    + "unit_saving, line_total) VALUES (" + other + ", 1, 'PRODUCT', '" + UUID.randomUUID()
                    + "', 'Synthetic Product', NULL, '1 piece', false, 0, 50.00, NULL, 50.00, 0.00, 0.00)"), "23514",
                    "ck_order_lines_quantity");
            String out = dispatched(db, person, "OUT_FOR_DELIVERY");
            failure(() -> db.update("UPDATE orders SET dispatched_contents_revision = NULL, dispatched_at = NULL "
                    + "WHERE id = " + out), "23514", "ck_orders_dispatch");
            failure(() -> insertOrder(db, null, "SHIPPED"), "23514", "ck_orders_status");
        }
    }

    /** A row as text; {@code users} without Ticket 46's {@code closure_requested_at} (changeset 046 adds it as null). */
    private static String rowText(String table) {
        return table.equals("users") ? "(to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text" : "r::text";
    }

    /** Every row of the Order tables; {@code orders} without {@code revision_number}. */
    private static List<String> snapshot(TestDatabase db, boolean withNewObjects) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("order_lines", "order_reviews", "order_assignments", "order_status_changes",
                "outbox_events", "cod_collections", "store_settings", "users", "user_roles")) {
            rows.addAll(db.query("SELECT " + rowText(table) + " FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'revision_number')::text FROM orders r ORDER BY 1",
                r -> "orders|" + r.getString(1)));
        if (withNewObjects) {
            for (String table : List.of("order_revisions", "order_revision_lines")) {
                rows.addAll(db.query("SELECT r::text FROM " + table + " r ORDER BY 1", r -> table + "|" + r.getString(1)));
            }
        }
        return rows;
    }

    /** A revision row of {@code order}; {@code overrides} replace the defaults (SQL literals). */
    private static void insertRevision(TestDatabase db, String order, Map<String, String> overrides)
            throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("revision_number", "2");
        values.put("order_version", "1");
        values.put("items_total", "50.00");
        values.put("saving_total", "0.00");
        values.put("delivery_fee", "17.25");
        values.put("total", "67.25");
        values.put("note", "'Synthetic agreement'");
        values.put("occurred_at", "now()");
        values.put("request_id", "'synthetic-request'");
        values.putAll(overrides);
        db.update("INSERT INTO order_revisions (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
    }

    private static void insertRevisionLine(TestDatabase db, String order, int revision, int line, int previous,
                                           int quantity, String total) throws SQLException {
        db.update("INSERT INTO order_revision_lines (order_id, revision_number, line_number, previous_quantity, "
                + "quantity, line_total) VALUES (" + order + ", " + revision + ", " + line + ", " + previous + ", "
                + quantity + ", " + total + ")");
    }

    private static void insertCollection(TestDatabase db, String order, Map<String, String> overrides)
            throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("amount", "117.25");
        values.put("collected_at", "now() - interval '1 minute'");
        values.put("order_version", "3");
        values.put("recorded_at", "now()");
        values.putAll(overrides);
        db.update("INSERT INTO cod_collections (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
    }

    /** An account Order moved by SQL into {@code status} with the status rows earlier changesets would have written. */
    private static String orderIn(TestDatabase db, UUID customer, UUID person, String status) throws SQLException {
        String order = insertOrder(db, customer, "PLACED");
        insertLine(db, order, false);
        if (status.equals("PLACED")) return order;
        if (status.equals("CANCELLED")) {
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + order);
            insertChange(db, order, 1, "PLACED", "CANCELLED", "NULL", null);
            return order;
        }
        db.update("UPDATE orders SET status = 'CONFIRMED', version = 1 WHERE id = " + order);
        insertChange(db, order, 1, "PLACED", "CONFIRMED", "NULL", null);
        insertOutbox(db, order, "'ORDER_CONFIRMED'");
        if (status.equals("CONFIRMED")) return order;
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 WHERE id = "
                + order, person);
        insertChange(db, order, 2, "CONFIRMED", "READY_FOR_DELIVERY", "NULL", null);
        insertAssignment(db, order, person, 2);
        if (status.equals("READY_FOR_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', version = 3, dispatched_contents_revision = 1, "
                + "dispatched_at = now() WHERE id = " + order);
        insertChange(db, order, 3, "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "NULL", null);
        insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
        if (status.equals("OUT_FOR_DELIVERY")) return order;
        if (status.equals("DELIVERED")) {
            db.update("UPDATE orders SET status = 'DELIVERED', version = 4 WHERE id = " + order);
            insertChange(db, order, 4, "OUT_FOR_DELIVERY", "DELIVERED", "NULL", null);
            insertOutbox(db, order, "'ORDER_DELIVERED'");
            return order;
        }
        db.update("UPDATE orders SET status = 'FAILED_DELIVERY', version = 4 WHERE id = " + order);
        insertChange(db, order, 4, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'Synthetic note'", null);
        insertOutbox(db, order, "'ORDER_DELIVERY_FAILED'");
        if (status.equals("FAILED_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'RETURNED', version = 5 WHERE id = " + order);
        insertChange(db, order, 5, "FAILED_DELIVERY", "RETURNED", "NULL", null);
        insertOutbox(db, order, "'ORDER_RETURNED'");
        return order;
    }

    /** A guest Order with one line moved by SQL into {@code status} after pickup by {@code person}. */
    private static String dispatched(TestDatabase db, UUID person, String status) throws SQLException {
        String order = insertOrder(db, null, "CONFIRMED");
        insertLine(db, order, false);
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ? WHERE id = " + order,
                person);
        db.update("UPDATE orders SET status = '" + status + "', dispatched_contents_revision = 1, dispatched_at = now() "
                + "WHERE id = " + order);
        return order;
    }

    /** An account Order of {@code user}, or a guest Order when it is null; returns its quoted id. */
    private static String insertOrder(TestDatabase db, UUID user, String status) throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        String owner = user == null ? "NULL, '" + "a".repeat(64) + "', " + VERIFIER : "'" + user + "', NULL, NULL";
        db.update("INSERT INTO orders (id, tracking_number, status, payment_method, customer_user_id, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, city, "
                + "items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) VALUES (" + id + ", "
                + tracking() + ", '" + status + "', 'COD', " + owner + ", '" + UUID.randomUUID() + "', '"
                + "f".repeat(64) + "', 'Recipient', '01700000009', 'House 1', 'City', 100.00, 0.00, 17.25, 117.25, "
                + "DATE '2020-01-15', now())");
        return id;
    }

    private static void insertLine(TestDatabase db, String order, boolean flagged) throws SQLException {
        insertLine(db, order, flagged, 1);
    }

    /** Line {@code line} of the Order: quantity 2 at 50.00. */
    private static void insertLine(TestDatabase db, String order, boolean flagged, int line) throws SQLException {
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", " + line + ", 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, '1 piece', " + flagged
                + ", 2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertAssignment(TestDatabase db, String order, UUID person, long version)
            throws SQLException {
        db.update("INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + person + "', "
                + version + ", NULL, now(), 'synthetic-request')");
    }

    /** A status row without {@code by_customer} (as earlier changesets and staff write it). */
    private static void insertChange(TestDatabase db, String order, long version, String from, String to, String note,
                                     UUID actor) throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '"
                + to + "', " + version + ", " + (actor == null ? "NULL" : "'" + actor + "'")
                + ", now(), 'synthetic-request', " + note + ")");
    }

    private static void insertOutbox(TestDatabase db, String order, String type) throws SQLException {
        db.update("INSERT INTO outbox_events (id, event_type, order_id, created_at) VALUES ('" + UUID.randomUUID()
                + "', " + type + ", " + order + ", now())");
    }

    private interface Statement { void run() throws SQLException; }

    private static void failure(Statement statement, String state, String constraint) {
        assertThatThrownBy(statement::run).as(constraint).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }

    private static String tracking() {
        String alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        var symbols = new StringBuilder("'MW-");
        for (int i = 0; i < 8; i++) {
            if (i == 4) symbols.append('-');
            symbols.append(alphabet.charAt(ThreadLocalRandom.current().nextInt(alphabet.length())));
        }
        return symbols.append('\'').toString();
    }

    private static UUID user(TestDatabase db, String mobile, String role) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, ? FROM u", id, "migration_" + id, mobile, role);
        return id;
    }

    /** {@code beforeChangeset} stops just before 039 by its own id; the preceding changeset is Ticket 35's 035. */
    private static void migrate(TestDatabase db, boolean beforeChangeset) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                if (beforeChangeset) {
                    var changes = migrations.getDatabaseChangeLog().getChangeSets();
                    int index = 0;
                    while (index < changes.size() && !changes.get(index).getId().equals(CHANGESET)) index++;
                    assertThat(index).as("changeset %s exists", CHANGESET).isLessThan(changes.size());
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 039").isIn(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
