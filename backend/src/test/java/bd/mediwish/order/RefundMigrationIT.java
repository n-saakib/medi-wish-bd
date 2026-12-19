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
 * Ticket 35 IT-35-08 (AC6, C25; implementation plan section 6): changeset {@code 035-refund-requests} installs after
 * {@code 038-cancel-policy} (itself after {@code 042-cod-collections}) on an empty schema with a no-op rerun, keeping
 * Ticket 38's {@code ORDER_CANCELLED} type; as an upgrade over synthetic Ticket 42 collections
 * it backfills exactly one pending {@code COLLECTION_EXCESS} request per active collection above the payable total,
 * carrying the collection's Order version, record time and request id, and changes no earlier row (Q11, Q18; the
 * outbox rows gain a NULL {@code refund_request_id}); every CHECK, index and foreign key of the new table and the
 * outbox changes is probed by name with one violating statement; the money-table list is pinned exactly here. Written
 * test-first: red until the changeset exists.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-35-08 refund request migration")
class RefundMigrationIT {
    private static final String CHANGESET = "035-refund-requests";
    private static final String PREVIOUS = "038-cancel-policy";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final Pattern MONEY_TABLE = Pattern.compile(".*(refund|collection|payment).*");

    // IT-35-08: empty schema, rerun
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.query("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 8",
                    r -> r.getString(1))).as("035 directly follows 038; then Ticket 39's 039, 36's 036, 43's 043, 46's 046, 47's 047 and 49's 049")
                    .containsExactly("049-most-sold", "047-account-closed", "046-account-closure-requested-at", "043-cancellation-requests", "036-refund-records", "039-order-revisions", CHANGESET,
                            PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM refund_requests", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");
            insertCollection(db, order, "121.25", 4, null);
            insert(db, order, Map.of());
            var before = snapshot(db);
            var requests = db.query("SELECT r::text FROM refund_requests r ORDER BY 1", r -> r.getString(1));
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
            assertThat(db.query("SELECT r::text FROM refund_requests r ORDER BY 1", r -> r.getString(1)))
                    .as("a rerun backfills nothing").isEqualTo(requests);
            assertThat(moneyTables(db)).as("the exact money-table list")
                    .containsExactly("cod_collections", "refund_requests", "refunds");
        }
    }

    // IT-35-08: upgrade from 038-cancel-policy (after 042-cod-collections) with the excess backfill
    @Test
    void upgradeBackfillsOnePendingExcessRequestPerActiveExcessCollection() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name = 'refund_requests'", Long.class, db.schema())).isZero();
            UUID customer = user(db, "01700000001");
            UUID person = user(db, "01700000002");
            for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
                String order = insertOrder(db, customer, status);
                insertLine(db, order);
                insertOutbox(db, order, "'ORDER_PLACED'");
            }
            for (String status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY", "RETURNED")) {
                String order = dispatched(db, person, status);
                insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            }
            String x = dispatched(db, person, "DELIVERED");                                   // P + 4.00
            insertCollection(db, x, "121.25", 4, null);
            db.update("UPDATE cod_collections SET recorded_at = TIMESTAMPTZ '2026-11-02 10:15:00+06', "
                    + "collected_at = TIMESTAMPTZ '2026-11-02 10:00:00+06', request_id = 'synthetic-request-x' "
                    + "WHERE order_id = " + x);
            String y = dispatched(db, person, "DELIVERED");                                   // P
            insertCollection(db, y, "117.25", 4, null);
            String z = dispatched(db, person, "DELIVERED");                                   // P + 9.00 voided, then P
            insertCollection(db, z, "126.25", 4, 5);
            insertCollection(db, z, "117.25", 6, null);
            String w = dispatched(db, person, "DELIVERED");                                   // P − 16.00
            insertCollection(db, w, "101.25", 4, null);
            for (String order : List.of(x, y, z, w)) {
                insertOutbox(db, order, "'ORDER_DELIVERED'");
                db.update("UPDATE orders SET version = (SELECT max(COALESCE(void_order_version, order_version)) "
                        + "FROM cod_collections WHERE order_id = " + order + ") WHERE id = " + order);
            }

            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("earlier rows unchanged (the outbox compared without the new column)")
                    .isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("every pre-existing outbox row has a NULL refund_request_id").isZero();
            var rows = db.query("SELECT order_id::text, source, state, requested_amount::text, customer_reason IS NULL, "
                    + "order_version, request_id, requested_at = TIMESTAMPTZ '2026-11-02 10:15:00+06', "
                    + "decided_at IS NULL AND decided_by_user_id IS NULL AND decided_order_version IS NULL "
                    + "AND approved_amount IS NULL AND decision_reason IS NULL FROM refund_requests",
                    r -> List.<Object>of(r.getString(1), r.getString(2), r.getString(3), r.getString(4), r.getBoolean(5),
                            r.getLong(6), r.getString(7), r.getBoolean(8), r.getBoolean(9)));
            assertThat(rows).as("one request for X, none for Y, Z or W").containsExactly(List.of(unquote(x),
                    "COLLECTION_EXCESS", "PENDING_REVIEW", "4.00", true, 4L, "synthetic-request-x", true, true));
            assertThat(db.single("SELECT count(*) FROM refund_requests r WHERE state = 'REJECTED' "
                    + "AND decided_order_version = (SELECT order_version FROM refund_requests WHERE order_id = " + x
                    + ")", Long.class)).as("no earlier rejection reason for the backfilled request").isZero();
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE event_type LIKE 'REFUND_%'", Long.class))
                    .as("no notice for a backfilled request").isZero();
        }
    }

    // IT-35-08: columns, types and lengths
    @Test
    void theTableHasTheContractColumns() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(columns(db, "refund_requests")).containsExactlyInAnyOrder("id|uuid|NO|||",
                    "order_id|uuid|NO|||", "source|character varying|NO|24||", "state|character varying|NO|16||",
                    "requested_amount|numeric|NO||13|2", "customer_reason|character varying|YES|500||",
                    "requested_at|timestamp with time zone|NO|||", "order_version|bigint|NO||64|0",
                    "request_id|character varying|YES|64||", "approved_amount|numeric|YES||13|2",
                    "decision_reason|character varying|YES|500||", "decided_by_user_id|uuid|YES|||",
                    "decided_at|timestamp with time zone|YES|||", "decided_order_version|bigint|YES||64|0");
            assertThat(columns(db, "outbox_events")).contains("refund_request_id|uuid|YES|||");
        }
    }

    // IT-35-08: refund_requests constraints by name
    @Test
    void everyRefundRequestConstraintRefusesItsViolation() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");

            var decided = Map.of("decided_at", "now()", "decided_order_version", "6");
            // PostgreSQL reports the first failing CHECK by name, so each probe satisfies customer and decision.
            failure(() -> insert(db, order, Map.of("source", "'MANUAL'", "customer_reason", "NULL")), "23514",
                    "ck_refund_requests_source");
            failure(() -> insert(db, order, merge(decided, Map.of("state", "'OPEN'"))), "23514",
                    "ck_refund_requests_state");
            for (String amount : List.of("0", "0.00", "-0.01")) {
                failure(() -> insert(db, order, Map.of("requested_amount", amount)), "23514",
                        "ck_refund_requests_requested");
            }
            for (String version : List.of("0", "-1")) {
                failure(() -> insert(db, order, Map.of("order_version", version)), "23514",
                        "ck_refund_requests_version");
            }
            for (var row : List.<Map<String, String>>of(
                    Map.of("customer_reason", "NULL"),
                    Map.of("source", "'COLLECTION_EXCESS'"),
                    Map.of("customer_reason", "''"),
                    Map.of("customer_reason", "'   '"))) {
                failure(() -> insert(db, order, row), "23514", "ck_refund_requests_customer");
            }
            for (var row : List.<Map<String, String>>of(
                    Map.of("decided_at", "now()"),
                    Map.of("state", "'REJECTED'", "decision_reason", "'Reason'", "decided_at", "now()"),
                    Map.of("decided_by_user_id", "'" + person + "'"),
                    merge(decided, Map.of("state", "'APPROVED'", "decision_reason", "'Reason'")),
                    merge(decided, Map.of("state", "'APPROVED'", "approved_amount", "1.00")),
                    merge(decided, Map.of("state", "'APPROVED'", "approved_amount", "0", "decision_reason", "'R'")),
                    merge(decided, Map.of("state", "'REJECTED'")),
                    merge(decided, Map.of("state", "'REJECTED'", "decision_reason", "'  '")),
                    merge(decided, Map.of("state", "'REJECTED'", "decision_reason", "'R'", "approved_amount", "1.00")),
                    merge(decided, Map.of("state", "'WITHDRAWN'")),
                    merge(decided, Map.of("state", "'WITHDRAWN'", "decision_reason", "'R'",
                            "source", "'COLLECTION_EXCESS'", "customer_reason", "NULL")),
                    Map.of("state", "'REJECTED'", "decision_reason", "'R'", "decided_at", "now()",
                            "decided_order_version", "5"),
                    Map.of("state", "'REJECTED'", "decision_reason", "'R'", "decided_at", "now()",
                            "decided_order_version", "4"))) {
                failure(() -> insert(db, order, row), "23514", "ck_refund_requests_decision");
            }
            assertThatThrownBy(() -> insert(db, order, Map.of("customer_reason", "'" + "r".repeat(501) + "'")))
                    .isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));
            assertThat(db.single("SELECT count(*) FROM refund_requests", Long.class)).as("every probe refused").isZero();

            // Positive controls: every legal end state.
            insert(db, order, merge(decided, Map.of("state", "'APPROVED'", "approved_amount", "0.01",
                    "decision_reason", "'R'", "decided_by_user_id", "'" + person + "'")));
            insert(db, order, merge(decided, Map.of("state", "'REJECTED'", "decision_reason", "'R'")));
            insert(db, order, merge(decided, Map.of("state", "'WITHDRAWN'", "source", "'COLLECTION_EXCESS'",
                    "customer_reason", "NULL")));
            assertThat(db.single("SELECT count(*) FROM refund_requests", Long.class)).isEqualTo(3);
        }
    }

    // IT-35-08: one open request per Order, the indexes and the foreign keys
    @Test
    void theOpenIndexAndTheForeignKeysAreAsTheContractSays() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            UUID decider = user(db, "01700000002");
            String order = dispatched(db, person, "DELIVERED");
            insert(db, order, Map.of());
            failure(() -> insert(db, order, Map.of("order_version", "7")), "23505", "uk_refund_requests_open");
            db.update("UPDATE refund_requests SET state = 'APPROVED', approved_amount = 1.00, decision_reason = 'R', "
                    + "decided_at = now(), decided_order_version = 6, decided_by_user_id = '" + decider + "' "
                    + "WHERE order_id = " + order);
            failure(() -> insert(db, order, Map.of("order_version", "7")), "23505", "uk_refund_requests_open");
            assertThat(db.single("SELECT count(*) FROM refund_requests WHERE order_id = " + order, Long.class))
                    .as("count unchanged").isOne();

            assertThat(indexDef(db, "uk_refund_requests_open")).contains("UNIQUE", "(order_id)")
                    .contains("PENDING_REVIEW", "APPROVED");
            assertThat(indexDef(db, "ix_refund_requests_order")).contains("(order_id, order_version)");
            assertThat(indexDef(db, "ix_refund_requests_pending")).contains("(requested_at, order_id)")
                    .contains("PENDING_REVIEW");
            assertThat(db.query("SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN "
                    + "pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = ? AND t.relname = 'refund_requests' "
                    + "AND c.contype IN ('c', 'u') ORDER BY 1", r -> r.getString(1), db.schema()))
                    .containsExactlyInAnyOrder("ck_refund_requests_source", "ck_refund_requests_state",
                            "ck_refund_requests_requested", "ck_refund_requests_version",
                            "ck_refund_requests_customer", "ck_refund_requests_decision");
            var keys = foreignKeys(db, "refund_requests");
            assertThat(keys).hasSize(2);
            assertThat(keys).filteredOn(key -> key.contains("(order_id)")).singleElement()
                    .satisfies(key -> assertThat(key).contains("REFERENCES orders(id)").doesNotContain("ON DELETE"));
            assertThat(keys).filteredOn(key -> key.contains("(decided_by_user_id)")).singleElement()
                    .satisfies(key -> assertThat(key).contains("REFERENCES users(id)").contains("ON DELETE SET NULL"));
            failure(() -> insert(db, "'" + UUID.randomUUID() + "'", Map.of()), "23503", "refund_requests_order_id");

            assertThat(db.update("DELETE FROM users WHERE id = ?", decider)).isOne();
            assertThat(db.query("SELECT decided_by_user_id IS NULL, decision_reason, approved_amount::text "
                    + "FROM refund_requests WHERE order_id = " + order,
                    r -> List.<Object>of(r.getBoolean(1), r.getString(2), r.getString(3))).getFirst())
                    .as("the decision is kept without its decider").containsExactly(true, "R", "1.00");
        }
    }

    // IT-35-08: the outbox type, refund link and uniqueness
    @Test
    void theOutboxAcceptsRefundEventsOnlyWithTheirRequest() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");
            String request = insert(db, order, Map.of());

            failure(() -> insertOutbox(db, order, "'REFUND_PAID'"), "23514", "ck_outbox_events_type");
            for (String type : List.of("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED")) {
                failure(() -> insertOutbox(db, order, "'" + type + "'"), "23514", "ck_outbox_events_refund");
                insertRefundOutbox(db, order, type, request);
                failure(() -> insertRefundOutbox(db, order, type, request), "23505", "uk_outbox_events_refund");
            }
            failure(() -> insertRefundOutbox(db, order, "ORDER_CONFIRMED", request), "23514", "ck_outbox_events_refund");
            failure(() -> insertRefundOutbox(db, order, "REFUND_REQUESTED", "'" + UUID.randomUUID() + "'"), "23503",
                    "outbox_events_refund_request_id");

            // A second request of the Order writes its own REFUND_REQUESTED: the Order index excludes the type.
            db.update("UPDATE refund_requests SET state = 'REJECTED', decision_reason = 'R', decided_at = now(), "
                    + "decided_order_version = 6 WHERE id = " + request);
            String second = insert(db, order, Map.of("order_version", "7"));
            insertRefundOutbox(db, order, "REFUND_REQUESTED", second);

            insertOutbox(db, order, "'ORDER_CONFIRMED'");
            failure(() -> insertOutbox(db, order, "'ORDER_CONFIRMED'"), "23505", "uk_outbox_events_order");
            // Ticket 38's ORDER_CANCELLED stays a valid type, once per Order.
            insertOutbox(db, order, "'ORDER_CANCELLED'");
            failure(() -> insertOutbox(db, order, "'ORDER_CANCELLED'"), "23505", "uk_outbox_events_order");
            insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE order_id = " + order
                    + " AND event_type = 'ORDER_OUT_FOR_DELIVERY'", Long.class)).as("Ticket 41 repeats").isEqualTo(2);
            assertThat(indexDef(db, "uk_outbox_events_order")).contains("ORDER_OUT_FOR_DELIVERY",
                    "ORDER_DELIVERY_FAILED", "REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED", "REFUND_COMPLETED");
            assertThat(indexDef(db, "uk_outbox_events_refund")).contains("UNIQUE", "(refund_request_id, event_type)");
        }
    }

    /**
     * Every row of the earlier tables; outbox rows without the new column; refund requests excluded; Orders without
     * Ticket 39's {@code revision_number}, which the later changeset 039 adds to the same full-changelog upgrade.
     */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("order_lines", "order_assignments", "users", "order_status_changes",
                "cod_collections")) {
            rows.addAll(db.query("SELECT " + rowText(table) + " FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'revision_number')::text FROM orders r ORDER BY 1",
                r -> "orders|" + r.getString(1)));
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'refund_request_id')::text FROM outbox_events r ORDER BY 1",
                r -> "outbox_events|" + r.getString(1)));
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

    private static String unquote(String quoted) { return quoted.substring(1, quoted.length() - 1); }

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

    /** {@code beforeChangeset} stops just before 035 by its own id, as {@code CodCollectionMigrationIT} for 042. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 035").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
