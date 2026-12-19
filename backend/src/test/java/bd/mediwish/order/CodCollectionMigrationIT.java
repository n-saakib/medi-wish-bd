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
 * Ticket 42 IT-42-07 (AC6): changeset {@code 042-cod-collections} on an empty schema with a no-op rerun; as an upgrade
 * from {@code 052-notification-follow-up} (appended after Ticket 41's {@code 041-delivery-outcomes}) over Orders in
 * every earlier status with status, assignment and outbox rows, every row unchanged and the new table empty (no
 * backfill of existing Delivered Orders); the new table's columns, types and lengths, and every constraint, index and
 * foreign key probed by name: the positive amount, the positive Order version, the non-blank note, the collection time
 * not after the record time, the void columns set together and ordered after the record, one row per Order and version,
 * one active row per Order, the Order foreign key without cascade and the two user foreign keys that null on delete.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-42-07 COD collection migration")
class CodCollectionMigrationIT {
    private static final String CHANGESET = "042-cod-collections";
    private static final String PREVIOUS = "052-notification-follow-up";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    // IT-42-07: empty schema, rerun
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            // Ticket 38's 038-cancel-policy, Ticket 35's 035-refund-requests, Ticket 39's 039-order-revisions, Ticket
            // 36's 036-refund-records, Ticket 43's 043-cancellation-requests, Ticket 46's
            // 046-account-closure-requested-at, Ticket 47's 047-account-closed and Ticket 49's 049-most-sold are appended
            // after 042; 042 still runs once, directly after 052.
            var changesets = db.query("SELECT id FROM databasechangelog ORDER BY orderexecuted", r -> r.getString(1));
            assertThat(changesets).containsOnlyOnce(CHANGESET);
            assertThat(changesets.get(changesets.indexOf(CHANGESET) - 1)).as("042 is applied directly after 052")
                    .isEqualTo(PREVIOUS);
            assertThat(changesets.subList(changesets.size() - 8, changesets.size()))
                    .as("038, then 035, then 039, then 036, then 043, then 046, then 047, then 049")
                    .containsExactly("038-cancel-policy", "035-refund-requests", "039-order-revisions",
                            "036-refund-records", "043-cancellation-requests", "046-account-closure-requested-at",
                            "047-account-closed", "049-most-sold");
            assertThat(db.single("SELECT count(*) FROM cod_collections", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");
            insert(db, order, Map.of("order_version", "5"));
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM cod_collections", Long.class)).isOne();
        }
    }

    // IT-42-07: upgrade from 052-notification-follow-up
    @Test
    void upgradeFromDeliveryOutcomesKeepsEveryRowAndBackfillsNothing() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name = 'cod_collections'", Long.class, db.schema())).isZero();
            UUID customer = user(db, "01700000001");
            UUID person = user(db, "01700000002");
            for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
                String order = insertOrder(db, customer, status);
                insertLine(db, order);
                insertOutbox(db, order, "'ORDER_PLACED'");
                if (!status.equals("PLACED")) {
                    db.update("UPDATE orders SET version = 1 WHERE id = " + order);
                    insertChange(db, order, 1, "PLACED", status, "NULL");
                }
            }
            String ready = insertOrder(db, null, "CONFIRMED");
            insertLine(db, ready);
            db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 "
                    + "WHERE id = " + ready, person);
            insertChange(db, ready, 2, "CONFIRMED", "READY_FOR_DELIVERY", "NULL");
            insertAssignment(db, ready, person, 2);
            for (String[] path : new String[][]{{"READY_FOR_DELIVERY", "OUT_FOR_DELIVERY"},
                    {"OUT_FOR_DELIVERY", "FAILED_DELIVERY"}, {"OUT_FOR_DELIVERY", "DELIVERED"},
                    {"FAILED_DELIVERY", "RETURNED"}}) {
                String order = dispatched(db, person, path[1]);
                insertAssignment(db, order, person, 2);
                insertChange(db, order, 3, path[0], path[1], path[1].equals("FAILED_DELIVERY") ? "'Nobody home'" : "NULL");
                insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            }

            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM cod_collections", Long.class)).as("no backfill").isZero();
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(db.single("SELECT count(*) FROM orders WHERE status = 'DELIVERED'", Long.class)).isOne();
        }
    }

    // IT-42-07: columns, types and lengths
    @Test
    void theTableHasTheContractColumns() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            var columns = db.query("SELECT column_name || '|' || data_type || '|' || is_nullable || '|' || "
                    + "COALESCE(character_maximum_length::text, '') || '|' || COALESCE(numeric_precision::text, '') "
                    + "|| '|' || COALESCE(numeric_scale::text, '') FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'cod_collections' ORDER BY ordinal_position", r -> r.getString(1), db.schema());
            assertThat(columns).containsExactlyInAnyOrder("id|uuid|NO|||", "order_id|uuid|NO|||", "amount|numeric|NO||13|2",
                    "collected_at|timestamp with time zone|NO|||", "note|character varying|YES|500||",
                    "order_version|bigint|NO||64|0", "actor_user_id|uuid|YES|||",
                    "recorded_at|timestamp with time zone|NO|||", "request_id|character varying|YES|64||",
                    "voided_at|timestamp with time zone|YES|||", "voided_by_user_id|uuid|YES|||",
                    "void_reason|character varying|YES|500||", "void_order_version|bigint|YES||64|0");
        }
    }

    // IT-42-07: constraint probes
    @Test
    void constraintsBoundAmountsVersionsNotesTimesAndVoids() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "DELIVERED");

            // The amount: positive, at most NUMERIC(13,2).
            for (String amount : List.of("0", "0.00", "-1", "-0.01")) {
                failure(() -> insert(db, order, Map.of("amount", amount, "order_version", "9")), "23514",
                        "ck_cod_collections_amount");
            }
            failure(() -> insert(db, order, Map.of("amount", "100000000000.00", "order_version", "9")), "22003",
                    "numeric field overflow");
            String largest = dispatched(db, person, "DELIVERED");
            insert(db, largest, Map.of("amount", "99999999999.99"));
            assertThat(db.single("SELECT amount::text FROM cod_collections WHERE order_id = " + largest, String.class))
                    .isEqualTo("99999999999.99");

            // The Order version the record produced.
            for (String version : List.of("0", "-1")) {
                failure(() -> insert(db, order, Map.of("order_version", version)), "23514", "ck_cod_collections_version");
            }

            // The note: absent or non-blank, at most 500.
            for (String note : List.of("''", "'   '")) {
                failure(() -> insert(db, order, Map.of("note", note, "order_version", "9")), "23514",
                        "ck_cod_collections_note");
            }
            assertThatThrownBy(() -> insert(db, order, Map.of("note", "'" + "n".repeat(501) + "'",
                    "order_version", "9"))).isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));

            // The collection time is never after the record time.
            failure(() -> insert(db, order, Map.of("collected_at", "now() + interval '1 hour'", "recorded_at", "now()",
                    "order_version", "9")), "23514", "ck_cod_collections_time");

            // The void columns: set together, after the record, with a non-blank reason, a voider only when voided.
            var voids = List.of(
                    Map.of("voided_at", "now()"),
                    Map.of("void_reason", "'Reason'"),
                    Map.of("void_order_version", "10"),
                    Map.of("voided_at", "now()", "void_reason", "'Reason'"),
                    Map.of("voided_at", "now()", "void_order_version", "10"),
                    Map.of("void_reason", "'Reason'", "void_order_version", "10"),
                    Map.of("voided_at", "now()", "void_reason", "'Reason'", "void_order_version", "9"),
                    Map.of("voided_at", "now()", "void_reason", "'Reason'", "void_order_version", "8"),
                    Map.of("voided_at", "now()", "void_reason", "'   '", "void_order_version", "10"),
                    Map.of("voided_at", "now()", "void_reason", "''", "void_order_version", "10"),
                    Map.of("voided_by_user_id", "'" + person + "'"));
            for (var columns : voids) {
                var row = new LinkedHashMap<>(columns);
                row.put("order_version", "9");
                failure(() -> insert(db, order, row), "23514", "ck_cod_collections_void");
            }
            assertThatThrownBy(() -> insert(db, order, Map.of("voided_at", "now()", "void_order_version", "10",
                    "void_reason", "'" + "r".repeat(501) + "'", "order_version", "9")))
                    .isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE order_id = " + order, Long.class))
                    .as("every probe above refused").isZero();

            // One row per Order and version; one active row per Order.
            insert(db, order, Map.of("order_version", "4"));
            failure(() -> insert(db, order, Map.of("order_version", "5")), "23505", "uk_cod_collections_active");
            failure(() -> insert(db, order, Map.of("order_version", "4", "voided_at", "now()", "void_reason", "'Reason'",
                    "void_order_version", "5")), "23505", "uk_cod_collections_version");
            insert(db, order, Map.of("order_version", "6", "voided_at", "now()", "void_reason", "'Reason'",
                    "void_order_version", "7", "voided_by_user_id", "'" + person + "'"));
            db.update("UPDATE cod_collections SET voided_at = now(), void_reason = 'Reason', void_order_version = 5, "
                    + "voided_by_user_id = '" + person + "' WHERE order_id = " + order + " AND order_version = 4");
            insert(db, order, Map.of("order_version", "8"));
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE order_id = " + order
                    + " AND voided_at IS NULL", Long.class)).as("one active row").isOne();
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE order_id = " + order, Long.class))
                    .isEqualTo(3);
            failure(() -> db.update("UPDATE cod_collections SET voided_at = NULL WHERE order_id = " + order
                    + " AND order_version = 4"), "23514", "ck_cod_collections_void");
        }
    }

    // IT-42-07: indexes and foreign keys
    @Test
    void theActiveIndexAndTheForeignKeysAreAsTheContractSays() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            String active = db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = "
                    + "'uk_cod_collections_active'", String.class, db.schema());
            assertThat(active).contains("UNIQUE", "(order_id)").containsIgnoringCase("voided_at IS NULL");
            assertThat(db.query("SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN "
                    + "pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = ? AND t.relname = 'cod_collections' "
                    + "AND c.contype IN ('c', 'u') ORDER BY 1", r -> r.getString(1), db.schema()))
                    .as("every CHECK and UNIQUE constraint, nothing more (the active index is not a constraint)")
                    .containsExactlyInAnyOrder("ck_cod_collections_amount", "ck_cod_collections_version",
                            "ck_cod_collections_note", "ck_cod_collections_time", "ck_cod_collections_void",
                            "uk_cod_collections_version");
            var keys = db.query("SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_class t ON t.oid = "
                    + "c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = ? AND t.relname = "
                    + "'cod_collections' AND c.contype = 'f' ORDER BY 1", r -> r.getString(1), db.schema());
            assertThat(keys).hasSize(3);
            assertThat(keys).filteredOn(key -> key.contains("(order_id)")).singleElement()
                    .satisfies(key -> assertThat(key).contains("REFERENCES orders(id)").doesNotContain("ON DELETE"));
            for (String column : List.of("actor_user_id", "voided_by_user_id")) {
                assertThat(keys).filteredOn(key -> key.contains("(" + column + ")")).singleElement()
                        .satisfies(key -> assertThat(key).contains("REFERENCES users(id)")
                                .contains("ON DELETE SET NULL"));
            }
        }
    }

    // IT-42-07: deleting a user keeps the evidence
    @Test
    void deletingTheActorAndTheVoiderKeepsTheRowWithTheirColumnsNull() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            UUID actor = user(db, "01700000002");
            UUID voider = user(db, "01700000003");
            String order = dispatched(db, person, "DELIVERED");
            insert(db, order, Map.of("order_version", "4", "actor_user_id", "'" + actor + "'", "voided_at", "now()",
                    "void_reason", "'Reason'", "void_order_version", "5", "voided_by_user_id", "'" + voider + "'"));
            String other = dispatched(db, person, "DELIVERED");
            insert(db, other, Map.of("order_version", "4"));
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE order_id = " + other
                    + " AND actor_user_id IS NULL", Long.class)).as("the actor is optional").isOne();

            for (UUID id : List.of(actor, voider)) {
                // user_roles cascades; deleting it first trips the user_role_required trigger.
                assertThat(db.update("DELETE FROM users WHERE id = ?", id)).isOne();
            }
            var row = db.query("SELECT actor_user_id IS NULL, voided_by_user_id IS NULL, void_reason, amount::text "
                    + "FROM cod_collections WHERE order_id = " + order,
                    r -> List.<Object>of(r.getBoolean(1), r.getBoolean(2), r.getString(3), r.getString(4))).getFirst();
            assertThat(row).containsExactly(true, true, "Reason", "316.00");
        }
    }

    /**
     * Every row of the Order tables, {@code outbox_events} without Ticket 35's {@code refund_request_id} (changeset
     * 035 adds it as null).
     */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_reviews", "order_assignments", "outbox_events",
                "users")) {
            // Ticket 39: orders without revision_number (changeset 039 adds it as 1); Ticket 35: outbox_events without
            // refund_request_id (changeset 035 adds it as null); Ticket 46: users without closure_requested_at
            // (changeset 046 adds it as null).
            rows.addAll(db.query("SELECT (to_jsonb(r) - 'revision_number' - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text FROM " + table
                    + " r ORDER BY 1", r -> table + "|" + r.getString(1)));
        }
        // Ticket 38's later 038-cancel-policy adds by_customer (FALSE on every existing row; CancellationMigrationIT).
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'by_customer')::text FROM order_status_changes r ORDER BY 1",
                r -> "order_status_changes|" + r.getString(1)));
        return rows;
    }

    /**
     * One {@code cod_collections} row for the quoted Order id; {@code overrides} replace the defaults (amount 316.00,
     * collected a minute ago, recorded now, Order version 3, no note, actor or void) with SQL literals.
     */
    private static void insert(TestDatabase db, String order, Map<String, String> overrides) throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("amount", "316.00");
        values.put("collected_at", "now() - interval '1 minute'");
        values.put("order_version", "3");
        values.put("recorded_at", "now()");
        values.putAll(overrides);
        db.update("INSERT INTO cod_collections (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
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

    private static void insertLine(TestDatabase db, String order) throws SQLException {
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", 1, 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, '1 piece', false, "
                + "2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertAssignment(TestDatabase db, String order, UUID person, long version)
            throws SQLException {
        db.update("INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + person + "', "
                + version + ", NULL, now(), 'synthetic-request')");
    }

    private static void insertChange(TestDatabase db, String order, long version, String from, String to, String note)
            throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '"
                + to + "', " + version + ", NULL, now(), 'synthetic-request', " + note + ")");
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

    private static UUID user(TestDatabase db, String mobile) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'DELIVERY_PERSON' FROM u", id, "migration_" + id,
                mobile);
        return id;
    }

    /** {@code beforeChangeset} stops just before 042 by its own id, as {@code DeliveryOutcomeMigrationIT} for 041. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 042").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
