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
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 36 IT-36-07 (AC6, C22; implementation plan section 6): changeset {@code 036-refund-records} installs
 * directly after Ticket 39's {@code 039-order-revisions} (itself after {@code 035-refund-requests}; dev databases may
 * already hold 039), followed only by Ticket 43's {@code 043-cancellation-requests}, Ticket 46's {@code 046-account-closure-requested-at}, Ticket 47's {@code 047-account-closed} and Ticket 49's {@code 049-most-sold}, on an empty schema with a no-op
 * rerun; as an upgrade over a populated 035 and 039 database (pending, approved, rejected and withdrawn requests of both sources, collections, an outbox row of every type) it
 * keeps every earlier row, adds no Refund and no backfill (R = 0); every CHECK, index and foreign key of the new table
 * and of the rebuilt state, decision, type, refund and Order-index constraints is probed by name with one violating
 * statement and one accepted control; the money-table list is pinned exactly here. Written test-first: red until the
 * changeset exists.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-36-07 refund record migration")
class RefundRecordMigrationIT {
    private static final String CHANGESET = "036-refund-records";
    /** Ticket 39's changeset, which dev databases may already hold, runs between 035 and 036. */
    private static final String PREVIOUS = "039-order-revisions";
    private static final String REFUND_REQUESTS = "035-refund-requests";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final Pattern MONEY_TABLE = Pattern.compile(".*(refund|collection|payment).*");
    private static final Map<String, String> DECIDED = Map.of("decided_at", "now()", "decided_order_version", "6");

    // IT-36-07: empty schema, rerun
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.query("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 7",
                    r -> r.getString(1))).as("036 is applied directly after 039, which follows 035; then Ticket 43's 043, Ticket 46's 046, Ticket 47's 047 and Ticket 49's 049")
                    .containsExactly("049-most-sold", "047-account-closed", "046-account-closure-requested-at", "043-cancellation-requests", CHANGESET, PREVIOUS, REFUND_REQUESTS);
            assertThat(db.single("SELECT count(*) FROM refunds", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");
            insertCollection(db, order, "117.25", 4, null);
            String request = approvedRequest(db, order, Map.of());
            insertRefund(db, order, request, Map.of());
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).as("a rerun changes nothing").isEqualTo(before);
            assertThat(moneyTables(db)).as("the exact money-table list")
                    .containsExactly("cod_collections", "refund_requests", "refunds");
        }
    }

    // IT-36-07: upgrade from a populated 035 (and 039) database
    @Test
    void upgradeKeepsEveryRowAndAddsNoRefund() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name = 'refunds'", Long.class, db.schema())).isZero();
            UUID customer = user(db, "01700000001");
            UUID person = user(db, "01700000002");
            for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
                String order = insertOrder(db, customer, status);
                insertLine(db, order);
                insertOutbox(db, order, "'ORDER_PLACED'");
            }
            insertOutbox(db, dispatched(db, person, "OUT_FOR_DELIVERY"), "'ORDER_OUT_FOR_DELIVERY'");
            insertOutbox(db, dispatched(db, person, "FAILED_DELIVERY"), "'ORDER_DELIVERY_FAILED'");
            insertOutbox(db, dispatched(db, person, "RETURNED"), "'ORDER_RETURNED'");
            insertOutbox(db, insertOrder(db, customer, "CONFIRMED"), "'ORDER_CONFIRMED'");
            insertOutbox(db, insertOrder(db, customer, "CANCELLED"), "'ORDER_REJECTED'");
            insertOutbox(db, insertOrder(db, customer, "CANCELLED"), "'ORDER_CANCELLED'");

            String pending = dispatched(db, person, "DELIVERED");                       // a pending customer request
            insertCollection(db, pending, "117.25", 4, null);
            String pendingRequest = insert(db, pending, Map.of());
            insertRefundOutbox(db, pending, "REFUND_REQUESTED", pendingRequest);
            insertOutbox(db, pending, "'ORDER_DELIVERED'");
            String approved = dispatched(db, person, "DELIVERED");                      // an approved excess request
            insertCollection(db, approved, "121.25", 4, null);
            String approvedRequest = approvedRequest(db, approved, Map.of("source", "'COLLECTION_EXCESS'",
                    "customer_reason", "NULL", "requested_amount", "4.00", "approved_amount", "4.00"));
            insertRefundOutbox(db, approved, "REFUND_REQUESTED", approvedRequest);
            insertRefundOutbox(db, approved, "REFUND_APPROVED", approvedRequest);
            String rejected = dispatched(db, person, "DELIVERED");                      // rejected, then a second request
            insertCollection(db, rejected, "117.25", 4, null);
            String rejectedRequest = insert(db, rejected, Map.of());
            insertRefundOutbox(db, rejected, "REFUND_REQUESTED", rejectedRequest);
            db.update("UPDATE refund_requests SET state = 'REJECTED', decision_reason = 'R', decided_at = now(), "
                    + "decided_order_version = 6 WHERE id = " + rejectedRequest);
            insertRefundOutbox(db, rejected, "REFUND_REJECTED", rejectedRequest);
            insert(db, rejected, Map.of("order_version", "7"));
            String withdrawn = dispatched(db, person, "DELIVERED");                     // a withdrawn excess request
            insertCollection(db, withdrawn, "121.25", 4, null);
            insert(db, withdrawn, merge(DECIDED, Map.of("state", "'WITHDRAWN'", "source", "'COLLECTION_EXCESS'",
                    "customer_reason", "NULL", "requested_amount", "4.00")));

            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("every earlier row is unchanged").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM refunds", Long.class)).as("no Refund, no backfill").isZero();
            assertThat(db.single("SELECT COALESCE(SUM(amount), 0)::text FROM refunds", String.class)).isEqualTo("0");
            assertThat(db.single("SELECT count(*) FROM refund_requests WHERE state = 'COMPLETED'", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE event_type = 'REFUND_COMPLETED'", Long.class))
                    .isZero();
            // The upgraded database takes the first record at once.
            insertRefund(db, approved, approvedRequest, Map.of("amount", "4.00"));
            db.update("UPDATE refund_requests SET state = 'COMPLETED' WHERE id = " + approvedRequest);
            insertRefundOutbox(db, approved, "REFUND_COMPLETED", approvedRequest);
        }
    }

    // IT-36-07: columns, types and lengths
    @Test
    void theTableHasTheContractColumns() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(columns(db, "refunds")).containsExactlyInAnyOrder("id|uuid|NO|||", "order_id|uuid|NO|||",
                    "refund_request_id|uuid|NO|||", "amount|numeric|NO||13|2", "refunded_on|date|NO|||",
                    "reference|character varying|NO|100||", "note|character varying|YES|500||",
                    "recorded_by_user_id|uuid|YES|||", "recorded_at|timestamp with time zone|NO|||",
                    "order_version|bigint|NO||64|0", "request_id|character varying|YES|64||");
            assertThat(columns(db, "refund_requests")).as("no new request column").hasSize(14);
            assertThat(columns(db, "outbox_events")).contains("refund_request_id|uuid|YES|||");
        }
    }

    // IT-36-07: the refunds constraints by name
    @Test
    void everyRefundConstraintRefusesItsViolation() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            UUID recorder = user(db, "01700000002");
            String order = dispatched(db, person, "DELIVERED");
            String request = approvedRequest(db, order, Map.of());
            for (String amount : List.of("0", "0.00", "-0.01")) {
                failure(() -> insertRefund(db, order, request, Map.of("amount", amount)), "23514", "ck_refunds_amount");
            }
            for (String reference : List.of("''", "'   '")) {
                failure(() -> insertRefund(db, order, request, Map.of("reference", reference)), "23514",
                        "ck_refunds_reference");
            }
            for (String note : List.of("''", "'   '")) {
                failure(() -> insertRefund(db, order, request, Map.of("note", note)), "23514", "ck_refunds_note");
            }
            for (String version : List.of("0", "-1")) {
                failure(() -> insertRefund(db, order, request, Map.of("order_version", version)), "23514",
                        "ck_refunds_version");
            }
            for (var row : List.of(Map.of("reference", "'" + "r".repeat(101) + "'"),
                    Map.of("note", "'" + "n".repeat(501) + "'"))) {
                assertThatThrownBy(() -> insertRefund(db, order, request, row)).isInstanceOf(SQLException.class)
                        .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));
            }
            failure(() -> insertRefund(db, "'" + UUID.randomUUID() + "'", request, Map.of()), "23503", "refunds_order_id");
            failure(() -> insertRefund(db, order, "'" + UUID.randomUUID() + "'", Map.of()), "23503",
                    "refunds_refund_request_id");
            failure(() -> insertRefund(db, order, request, Map.of("recorded_by_user_id", "'" + UUID.randomUUID() + "'")),
                    "23503", "refunds_recorded_by_user_id");
            assertThat(db.single("SELECT count(*) FROM refunds", Long.class)).as("every probe refused").isZero();

            // Positive controls, then the one-Refund-per-request backstop.
            insertRefund(db, order, request, Map.of("amount", "0.01", "reference", "'" + "r".repeat(100) + "'",
                    "note", "'" + "n".repeat(500) + "'", "recorded_by_user_id", "'" + recorder + "'", "request_id",
                    "'synthetic-request'"));
            failure(() -> insertRefund(db, order, request, Map.of()), "23505", "uk_refunds_request");
            assertThat(db.single("SELECT count(*) FROM refunds", Long.class)).isOne();

            assertThat(indexDef(db, "uk_refunds_request")).contains("UNIQUE", "(refund_request_id)");
            assertThat(indexDef(db, "ix_refunds_order")).contains("(order_id)");
            var keys = foreignKeys(db, "refunds");
            assertThat(keys).hasSize(3);
            assertThat(keys).filteredOn(key -> key.contains("(order_id)")).singleElement()
                    .satisfies(key -> assertThat(key).contains("REFERENCES orders(id)").doesNotContain("ON DELETE"));
            assertThat(keys).filteredOn(key -> key.contains("(refund_request_id)")).singleElement()
                    .satisfies(key -> assertThat(key).contains("REFERENCES refund_requests(id)")
                            .doesNotContain("ON DELETE"));
            assertThat(keys).filteredOn(key -> key.contains("(recorded_by_user_id)")).singleElement()
                    .satisfies(key -> assertThat(key).contains("REFERENCES users(id)").contains("ON DELETE SET NULL"));
            assertThat(db.update("DELETE FROM users WHERE id = ?", recorder)).isOne();
            assertThat(db.single("SELECT recorded_by_user_id IS NULL FROM refunds", Boolean.class))
                    .as("the Refund is kept without its recorder").isTrue();
        }
    }

    // IT-36-07: the rebuilt request state and decision constraints
    @Test
    void theRebuiltRequestConstraintsAcceptCompletedOnlyWithItsApproval() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");
            failure(() -> insert(db, order, merge(DECIDED, Map.of("state", "'OPEN'"))), "23514",
                    "ck_refund_requests_state");
            for (var row : List.<Map<String, String>>of(
                    merge(DECIDED, Map.of("state", "'COMPLETED'")),
                    merge(DECIDED, Map.of("state", "'COMPLETED'", "approved_amount", "100.00")),
                    merge(DECIDED, Map.of("state", "'COMPLETED'", "decision_reason", "'R'")),
                    merge(DECIDED, Map.of("state", "'COMPLETED'", "approved_amount", "0", "decision_reason", "'R'")),
                    merge(DECIDED, Map.of("state", "'COMPLETED'", "approved_amount", "100.00",
                            "decision_reason", "'  '")),
                    Map.of("state", "'COMPLETED'", "approved_amount", "100.00", "decision_reason", "'R'"),
                    merge(DECIDED, Map.of("state", "'REJECTED'", "decision_reason", "'R'", "approved_amount", "1.00")),
                    merge(DECIDED, Map.of("state", "'APPROVED'", "decision_reason", "'R'")))) {
                failure(() -> insert(db, order, row), "23514", "ck_refund_requests_decision");
            }
            assertThat(db.single("SELECT count(*) FROM refund_requests", Long.class)).as("every probe refused").isZero();

            // A completed request is not open: a new request of the Order is allowed beside it.
            String completed = approvedRequest(db, order, Map.of("state", "'COMPLETED'"));
            insert(db, order, Map.of("order_version", "7"));
            assertThat(db.single("SELECT count(*) FROM refund_requests WHERE order_id = " + order, Long.class))
                    .isEqualTo(2);
            failure(() -> insert(db, order, Map.of("order_version", "8")), "23505", "uk_refund_requests_open");
            insertRefund(db, order, completed, Map.of());
            assertThat(indexDef(db, "ix_refund_requests_approved")).contains("(decided_at, order_id)")
                    .contains("APPROVED").doesNotContain("PENDING_REVIEW");
            assertThat(indexDef(db, "uk_refund_requests_open")).contains("UNIQUE", "(order_id)")
                    .contains("PENDING_REVIEW", "APPROVED");
            assertThat(db.query("SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN "
                    + "pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = ? AND t.relname = 'refund_requests' "
                    + "AND c.contype IN ('c', 'u') ORDER BY 1", r -> r.getString(1), db.schema()))
                    .containsExactlyInAnyOrder("ck_refund_requests_source", "ck_refund_requests_state",
                            "ck_refund_requests_requested", "ck_refund_requests_version",
                            "ck_refund_requests_customer", "ck_refund_requests_decision");
        }
    }

    // IT-36-07: the outbox type, refund link and Order index
    @Test
    void theOutboxAcceptsTheCompletedEventOnlyWithItsRequestOncePerRequest() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");
            String first = approvedRequest(db, order, Map.of("state", "'COMPLETED'"));
            String second = approvedRequest(db, order, Map.of("state", "'COMPLETED'", "order_version", "7",
                    "decided_order_version", "8"));

            failure(() -> insertOutbox(db, order, "'REFUND_PAID'"), "23514", "ck_outbox_events_type");
            failure(() -> insertOutbox(db, order, "'REFUND_COMPLETED'"), "23514", "ck_outbox_events_refund");
            failure(() -> insertRefundOutbox(db, order, "REFUND_COMPLETED", "'" + UUID.randomUUID() + "'"), "23503",
                    "outbox_events_refund_request_id");
            insertRefundOutbox(db, order, "REFUND_COMPLETED", first);
            failure(() -> insertRefundOutbox(db, order, "REFUND_COMPLETED", first), "23505", "uk_outbox_events_refund");
            // A second cycle writes its own notice: the Order index excludes the type.
            insertRefundOutbox(db, order, "REFUND_COMPLETED", second);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE event_type = 'REFUND_COMPLETED'", Long.class))
                    .isEqualTo(2);
            for (String type : List.of("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED")) {
                failure(() -> insertOutbox(db, order, "'" + type + "'"), "23514", "ck_outbox_events_refund");
            }
            failure(() -> insertRefundOutbox(db, order, "ORDER_CONFIRMED", first), "23514", "ck_outbox_events_refund");

            insertOutbox(db, order, "'ORDER_CONFIRMED'");
            failure(() -> insertOutbox(db, order, "'ORDER_CONFIRMED'"), "23505", "uk_outbox_events_order");
            insertOutbox(db, order, "'ORDER_CANCELLED'");
            failure(() -> insertOutbox(db, order, "'ORDER_CANCELLED'"), "23505", "uk_outbox_events_order");
            assertThat(indexDef(db, "uk_outbox_events_order")).contains("ORDER_OUT_FOR_DELIVERY",
                    "ORDER_DELIVERY_FAILED", "REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED",
                    "REFUND_COMPLETED");
            assertThat(indexDef(db, "uk_outbox_events_refund")).contains("UNIQUE", "(refund_request_id, event_type)");
        }
    }

    /** Every row of the earlier tables, the request and Refund tables and the outbox, as text. */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_assignments", "users", "order_status_changes",
                "cod_collections", "refund_requests", "outbox_events")) {
            rows.addAll(db.query("SELECT " + rowText(table) + " FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        return rows;
    }

    /** A row as text; {@code users} without Ticket 46's {@code closure_requested_at} (changeset 046 adds it as null). */
    private static String rowText(String table) {
        return table.equals("users") ? "(to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text" : "r::text";
    }

    private static List<String> moneyTables(TestDatabase db) throws SQLException {
        return db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? ORDER BY 1",
                r -> r.getString(1), db.schema()).stream().filter(name -> MONEY_TABLE.matcher(name).matches()).toList();
    }

    private static List<String> columns(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT column_name || '|' || data_type || '|' || is_nullable || '|' || "
                + "COALESCE(character_maximum_length::text, '') || '|' || COALESCE(numeric_precision::text, '') "
                + "|| '|' || COALESCE(numeric_scale::text, '') FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = ? ORDER BY ordinal_position", r -> r.getString(1), db.schema(), table);
    }

    private static String indexDef(TestDatabase db, String name) throws SQLException {
        return db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = ?", String.class,
                db.schema(), name);
    }

    private static List<String> foreignKeys(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid "
                + "JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = ? AND t.relname = ? "
                + "AND c.contype = 'f' ORDER BY 1", r -> r.getString(1), db.schema(), table);
    }

    private static Map<String, String> merge(Map<String, String> first, Map<String, String> second) {
        var merged = new LinkedHashMap<>(first);
        merged.putAll(second);
        return merged;
    }

    /**
     * One {@code refund_requests} row for the quoted Order id; {@code overrides} replace the defaults (a pending
     * {@code CUSTOMER} request of 117.25 with a reason, requested now at Order version 5) with SQL literals. Returns
     * the quoted request id.
     */
    private static String insert(TestDatabase db, String order, Map<String, String> overrides) throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        var values = new LinkedHashMap<String, String>();
        values.put("id", id);
        values.put("order_id", order);
        values.put("source", "'CUSTOMER'");
        values.put("state", "'PENDING_REVIEW'");
        values.put("requested_amount", "117.25");
        values.put("customer_reason", "'Synthetic reason'");
        values.put("requested_at", "now()");
        values.put("order_version", "5");
        values.putAll(overrides);
        values.values().removeIf(value -> value.equals("NULL"));
        db.update("INSERT INTO refund_requests (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
        return id;
    }

    /** One collection row; voided at {@code voidVersion} when it is not null. */
    private static void insertCollection(TestDatabase db, String order, String amount, long version, Integer voidVersion)
            throws SQLException {
        String voided = voidVersion == null ? "NULL, NULL, NULL" : "now(), 'Synthetic void', " + voidVersion;
        db.update("INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at, "
                + "request_id, voided_at, void_reason, void_order_version) VALUES ('" + UUID.randomUUID() + "', "
                + order + ", " + amount + ", now() - interval '1 minute', " + version + ", now(), 'synthetic-request', "
                + voided + ")");
    }

    /** A guest Order with one line moved by SQL into {@code status} after pickup by {@code person}. */
    private static String dispatched(TestDatabase db, UUID person, String status) throws SQLException {
        String order = insertOrder(db, null, "CONFIRMED");
        insertLine(db, order);
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ? WHERE id = " + order,
                person);
        db.update("UPDATE orders SET status = '" + status + "', dispatched_contents_revision = 1, dispatched_at = now() "
                + "WHERE id = " + order);
        return order;
    }

    /** An account Order of {@code user}, or a guest Order when it is null; payable 117.25; returns its quoted id. */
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

    private static void insertLine(TestDatabase db, String order) throws SQLException {
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", 1, 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, '1 piece', false, "
                + "2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertOutbox(TestDatabase db, String order, String type) throws SQLException {
        db.update("INSERT INTO outbox_events (id, event_type, order_id, created_at) VALUES ('" + UUID.randomUUID()
                + "', " + type + ", " + order + ", now())");
    }

    /** One {@code refunds} row; {@code overrides} replace the defaults (100.00 dated today, order version 7). */
    private static String insertRefund(TestDatabase db, String order, String request, Map<String, String> overrides)
            throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        var values = new LinkedHashMap<String, String>();
        values.put("id", id);
        values.put("order_id", order);
        values.put("refund_request_id", request);
        values.put("amount", "100.00");
        values.put("refunded_on", "CURRENT_DATE");
        values.put("reference", "'Synthetic reference'");
        values.put("recorded_at", "now()");
        values.put("order_version", "7");
        values.putAll(overrides);
        values.values().removeIf(value -> value.equals("NULL"));
        db.update("INSERT INTO refunds (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
        return id;
    }

    /** An approved (open) request of 100.00 for the quoted Order, decided at Order version 6. */
    private static String approvedRequest(TestDatabase db, String order, Map<String, String> overrides)
            throws SQLException {
        var row = new LinkedHashMap<>(Map.of("state", "'APPROVED'", "approved_amount", "100.00",
                "decision_reason", "'R'", "decided_at", "now()", "decided_order_version", "6"));
        row.putAll(overrides);
        return insert(db, order, row);
    }

    private static void insertRefundOutbox(TestDatabase db, String order, String type, String request)
            throws SQLException {
        db.update("INSERT INTO outbox_events (id, event_type, order_id, created_at, refund_request_id) VALUES ('"
                + UUID.randomUUID() + "', '" + type + "', " + order + ", now(), " + request + ")");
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

    private static UUID user(TestDatabase db, String mobile) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'DELIVERY_PERSON' FROM u", id, "migration_" + id,
                mobile);
        return id;
    }

    /** {@code beforeChangeset} stops just before 036 by its own id, as {@code RefundMigrationIT} for 035. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 036").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
