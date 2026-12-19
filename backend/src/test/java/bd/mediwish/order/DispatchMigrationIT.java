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
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 40 IT-40-08 (K19, AC6): changeset {@code 040-dispatch} on an empty schema with a no-op rerun; as an upgrade
 * from {@code 054-environment-identity} (the changeset before 040 since the Ticket 54 merge) over Orders in every
 * earlier status, every row unchanged, the three new {@code orders} columns null and no {@code order_assignments} row; every new or widened constraint probed by name,
 * the partial index and the {@code ON DELETE SET NULL} references.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-40-08 dispatch migration")
class DispatchMigrationIT {
    private static final String CHANGESET = "040-dispatch";
    private static final String PREVIOUS = "054-environment-identity";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    // IT-40-08: empty schema, rerun
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM order_assignments", Long.class)).isZero();
            assertThat(db.query("SELECT indexname FROM pg_indexes WHERE schemaname = ? AND tablename IN ('orders', "
                    + "'order_assignments') ORDER BY 1", r -> r.getString(1), db.schema()))
                    .contains("ix_orders_delivery_person", "uk_order_assignments_version");
            for (String column : List.of("delivery_person_user_id", "actor_user_id")) {
                assertThat(db.single("SELECT delete_rule FROM information_schema.referential_constraints r "
                        + "JOIN information_schema.key_column_usage k ON k.constraint_name = r.constraint_name "
                        + "AND k.constraint_schema = r.constraint_schema WHERE r.constraint_schema = ? "
                        + "AND k.table_name = 'order_assignments' AND k.column_name = ?", String.class, db.schema(),
                        column)).as(column).isEqualTo("SET NULL");
            }
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID person = user(db, "01700000001");
            String order = insertOrder(db, null, "CONFIRMED");
            insertLine(db, order);
            db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 "
                    + "WHERE id = " + order, person);
            insertAssignment(db, order, person, 2);
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    // IT-40-08: upgrade from the changeset before 040 (054 after the Ticket 54 merge)
    @Test
    void upgradeFromTheChangesetBeforeKeepsEveryRowWithTheNewColumnsNull() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'orders' AND column_name = 'delivery_person_user_id'", Long.class, db.schema()))
                    .isZero();
            UUID customer = user(db, "01700000001");
            for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
                for (UUID owner : new UUID[]{customer, null}) {
                    String order = insertOrder(db, owner, status);
                    insertLine(db, order);
                    insertOutbox(db, order, "'ORDER_PLACED'");
                    if (!status.equals("PLACED")) {
                        db.update("UPDATE orders SET version = 1 WHERE id = " + order);
                        insertChange(db, order, 1, "'PLACED'", "'" + status + "'", "'" + customer + "'");
                    }
                }
            }
            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged apart from the new columns").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(db.single("SELECT count(*) FROM orders WHERE delivery_person_user_id IS NOT NULL "
                    + "OR dispatched_contents_revision IS NOT NULL OR dispatched_at IS NOT NULL", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM order_assignments", Long.class)).isZero();
        }
    }

    // IT-40-08: constraint probes
    @Test
    void constraintsBoundStatusesAssigneesSnapshotsTransitionsAssignmentsAndOutboxTypes() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");
            String order = insertOrder(db, null, "CONFIRMED");
            insertLine(db, order);

            failure(db, () -> insertOrder(db, null, "SHIPPED"), "23514", "ck_orders_status");
            failure(db, () -> db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY' WHERE id = " + order),
                    "23514", "ck_orders_assignee");
            failure(db, () -> db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', delivery_person_user_id = ? "
                    + "WHERE id = " + order, person), "23514", "ck_orders_dispatch");
            failure(db, () -> db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', delivery_person_user_id = ?, "
                    + "dispatched_contents_revision = 2, dispatched_at = now() WHERE id = " + order, person), "23514",
                    "ck_orders_dispatch");
            failure(db, () -> db.update("UPDATE orders SET dispatched_contents_revision = 1, dispatched_at = now() "
                    + "WHERE id = " + order), "23514", "ck_orders_dispatch");
            failure(db, () -> db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', delivery_person_user_id = ?, "
                    + "dispatched_contents_revision = 1 WHERE id = " + order, person), "23514", "ck_orders_dispatch");
            db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ? WHERE id = "
                    + order, person);
            db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', dispatched_contents_revision = 1, "
                    + "dispatched_at = now() WHERE id = " + order);

            long version = 10;
            for (String[] pair : new String[][]{{"PLACED", "CONFIRMED"}, {"PLACED", "CANCELLED"},
                    {"CONFIRMED", "CANCELLED"}, {"READY_FOR_DELIVERY", "CANCELLED"},
                    {"CONFIRMED", "READY_FOR_DELIVERY"}, {"READY_FOR_DELIVERY", "OUT_FOR_DELIVERY"}}) {
                insertChange(db, order, version++, "'" + pair[0] + "'", "'" + pair[1] + "'", "NULL");
            }
            for (String[] pair : new String[][]{{"READY_FOR_DELIVERY", "CONFIRMED"}, {"PLACED", "OUT_FOR_DELIVERY"},
                    {"OUT_FOR_DELIVERY", "CANCELLED"}, {"PLACED", "READY_FOR_DELIVERY"},
                    {"CONFIRMED", "OUT_FOR_DELIVERY"}}) {
                long v = version++;
                failure(db, () -> insertChange(db, order, v, "'" + pair[0] + "'", "'" + pair[1] + "'", "NULL"),
                        "23514", "ck_order_status_changes_transition");
            }

            insertAssignment(db, order, person, 1);
            failure(db, () -> insertAssignment(db, order, person, 1), "23505", "uk_order_assignments_version");
            failure(db, () -> insertAssignment(db, order, person, 0), "23514", "ck_order_assignments_version");
            insertAssignment(db, order, null, 2);

            insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            // Ticket 41 (041-delivery-outcomes): a retry repeats ORDER_OUT_FOR_DELIVERY and ORDER_DELIVERED is a type,
            // so the once-per-Order rule is probed with ORDER_PLACED and the type check with an unknown type.
            insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
            insertOutbox(db, order, "'ORDER_PLACED'");
            failure(db, () -> insertOutbox(db, order, "'ORDER_PLACED'"), "23505", "uk_outbox_events_order");
            failure(db, () -> insertOutbox(db, order, "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");

            String other = insertOrder(db, null, "CONFIRMED");
            UUID removable = user(db, "01700000002");
            insertAssignment(db, other, removable, 1);
            db.update("WITH roles AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?",
                    removable, removable);
            assertThat(db.single("SELECT count(*) FROM order_assignments WHERE order_id = " + other
                    + " AND delivery_person_user_id IS NULL AND actor_user_id IS NULL", Long.class))
                    .as("a deleted user keeps the assignment rows").isOne();
        }
    }

    /**
     * Every {@code orders} row without the three dispatch columns (null on upgrade, asserted separately), then the
     * lines, review, outbox and user rows, the audit rows without Ticket 41's {@code note}, and
     * {@code order_assignments} when present.
     */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<>(db.query("SELECT (to_jsonb(r) - 'delivery_person_user_id' "
                + "- 'dispatched_contents_revision' - 'dispatched_at' - 'revision_number')::text FROM orders r ORDER BY 1",
                r -> r.getString(1)));
        for (String table : List.of("order_lines", "order_reviews", "outbox_events", "users")) {
            // Ticket 35: outbox_events without refund_request_id (changeset 035 adds it as null); Ticket 46: users
            // without closure_requested_at (changeset 046 adds it as null).
            rows.addAll(db.query("SELECT (to_jsonb(r) - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        // Ticket 41's note column (null on upgrade) is left out, as the dispatch columns are.
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'note' - 'by_customer')::text FROM order_status_changes r ORDER BY 1",
                r -> "order_status_changes|" + r.getString(1)));
        if (db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name = 'order_assignments'", Long.class, db.schema()) > 0) {
            rows.addAll(db.query("SELECT r::text FROM order_assignments r ORDER BY 1",
                    r -> "order_assignments|" + r.getString(1)));
        }
        return rows;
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
        String who = person == null ? "NULL" : "'" + person + "'";
        db.update("INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", " + who + ", " + version
                + ", " + who + ", now(), 'synthetic-request')");
    }

    private static void insertChange(TestDatabase db, String order, long version, String from, String to, String actor)
            throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", " + from + ", " + to + ", "
                + version + ", " + actor + ", now(), 'synthetic-request')");
    }

    private static void insertOutbox(TestDatabase db, String order, String type) throws SQLException {
        db.update("INSERT INTO outbox_events (id, event_type, order_id, created_at) VALUES ('" + UUID.randomUUID()
                + "', " + type + ", " + order + ", now())");
    }

    private interface Statement { void run() throws SQLException; }

    private static void failure(TestDatabase db, Statement statement, String state, String constraint) {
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

    /** {@code beforeChangeset} stops just before 040 by its own id, as {@code ManualReviewMigrationIT} for 037. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 040").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
