package bd.mediwish.order;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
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
 * Ticket 34 IT-34-05: changeset 034 on an empty schema, as an upgrade over existing Orders (rows unchanged apart from
 * {@code version = 0}), every new CHECK, unique key and reference, and a no-op rerun.
 */
@Tag("integration") @Tag("migration")
class OrderConfirmationMigrationIT {
    private static final String CHANGESET = "034-order-confirmation";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    // IT-34-05
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM order_status_changes", Long.class)).isZero();
            assertThat(db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = "
                    + "'ix_orders_status_placed'", String.class, db.schema())).endsWith("(status, placed_at, id)");
            assertThat(db.single("SELECT delete_rule FROM information_schema.referential_constraints r "
                    + "JOIN information_schema.key_column_usage k ON k.constraint_name = r.constraint_name "
                    + "AND k.constraint_schema = r.constraint_schema WHERE r.constraint_schema = ? "
                    + "AND k.table_name = 'order_status_changes' AND k.column_name = 'actor_user_id'", String.class,
                    db.schema())).isEqualTo("SET NULL");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            String order = insertOrder(db, user(db, "01700000001"), "PLACED");
            insertChange(db, order, 1, "'PLACED'", "'CONFIRMED'", "NULL");
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    // IT-34-05
    @Test
    void upgradeFromImmediatelyBefore034KeepsEveryOrderAtVersionZero() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isZero();
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'orders' AND column_name = 'version'", Long.class, db.schema())).isZero();
            String account = insertOrder(db, user(db, "01700000001"), "PLACED");
            String guest = insertOrder(db, null, "PLACED");
            for (String order : List.of(account, guest)) {
                db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, "
                        + "sale_unit, require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) "
                        + "VALUES (" + order + ", 1, 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, "
                        + "'1 piece', true, 2, 50.00, NULL, 50.00, 0.00, 100.00)");
                insertOutbox(db, order, "'ORDER_PLACED'");
            }
            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged apart from the new version").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(db.single("SELECT count(*) FROM orders WHERE version <> 0", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isEqualTo(2);
            assertThat(db.single("SELECT count(*) FROM order_status_changes", Long.class)).isZero();
        }
    }

    // IT-34-05
    @Test
    void constraintsBoundStatusVersionTransitionsAndEventTypes() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID user = user(db, "01700000001");
            String order = insertOrder(db, user, "CONFIRMED");
            insertOrder(db, null, "PLACED");

            failure(db, () -> insertOrder(db, user, "SHIPPED"), "23514", "ck_orders_status");
            failure(db, () -> db.update("UPDATE orders SET version = -1 WHERE id = " + order), "23514",
                    "ck_orders_version");

            UUID actor = user(db, "01700000002");
            insertChange(db, order, 1, "'PLACED'", "'CONFIRMED'", "'" + actor + "'");
            failure(db, () -> insertChange(db, order, 2, "'CONFIRMED'", "'PLACED'", "NULL"), "23514",
                    "ck_order_status_changes_transition");
            failure(db, () -> insertChange(db, order, 2, "'PLACED'", "'SHIPPED'", "NULL"), "23514",
                    "ck_order_status_changes_transition");
            failure(db, () -> insertChange(db, order, 0, "'PLACED'", "'CONFIRMED'", "NULL"), "23514",
                    "ck_order_status_changes_version");
            failure(db, () -> insertChange(db, order, 1, "'PLACED'", "'CONFIRMED'", "NULL"), "23505",
                    "uk_order_status_changes_version");
            failure(db, () -> insertChange(db, "'" + UUID.randomUUID() + "'", 1, "'PLACED'", "'CONFIRMED'", "NULL"),
                    "23503", "order_status_changes_order_id_fkey");
            failure(db, () -> insertChange(db, order, 2, "'PLACED'", "'CONFIRMED'", "'" + UUID.randomUUID() + "'"),
                    "23503", "order_status_changes_actor_user_id_fkey");
            db.update("WITH roles AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?", actor,
                    actor);
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE order_id = " + order
                    + " AND actor_user_id IS NULL", Long.class)).as("a deleted actor keeps the audit row").isOne();

            insertOutbox(db, order, "'ORDER_PLACED'");
            insertOutbox(db, order, "'ORDER_CONFIRMED'");
            failure(db, () -> insertOutbox(db, order, "'ORDER_CONFIRMED'"), "23505", "uk_outbox_events_order");
            failure(db, () -> insertOutbox(db, order, "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");
        }
    }

    /** Every {@code orders} row without {@code version}, then the lines, outbox and audit rows, as text. */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        // Ticket 32's changeset 032 adds orders.guest_email (null), Ticket 37's 037 orders.contents_revision (1) and
        // Ticket 40's 040 the three dispatch columns (null) after 034.
        var rows = new ArrayList<>(db.query("SELECT (to_jsonb(r) - 'version' - 'guest_email' - 'contents_revision'"
                + " - 'delivery_person_user_id' - 'dispatched_contents_revision' - 'dispatched_at' - 'revision_number')::text FROM orders r ORDER BY 1",
                r -> r.getString(1)));
        for (String table : List.of("order_lines", "outbox_events", "notification_deliveries")) {
            // Ticket 35: outbox_events without refund_request_id (changeset 035 adds it as null).
            rows.addAll(db.query("SELECT (to_jsonb(r) - 'refund_request_id')::text FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        if (db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name = 'order_status_changes'", Long.class, db.schema()) > 0) {
            rows.addAll(db.query("SELECT r::text FROM order_status_changes r ORDER BY 1", r -> r.getString(1)));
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
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'CUSTOMER' FROM u", id, "migration_" + id, mobile);
        return id;
    }

    /** {@code beforeChangeset} stops just before 034 by its own id, as {@code OrderMigrationIT} does for 025. */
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
                    assertThat(index).isLessThan(changes.size());
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
