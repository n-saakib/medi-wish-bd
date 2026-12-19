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
 * Ticket 41 IT-41-08 (AC6): changeset {@code 041-delivery-outcomes} on an empty schema with a no-op rerun; as an
 * upgrade from {@code 040-dispatch} over Orders in every earlier status with status, assignment and outbox rows, every
 * row unchanged and {@code note} null; every widened or new constraint probed by name: the three statuses, the
 * assignee and dispatched-snapshot rules for them, exactly the ten transitions (eleven after Ticket 43's changeset
 * {@code 043-cancellation-requests} widens the check by {@code OUT_FOR_DELIVERY} to {@code RETURNED}, now accepted),
 * the note rule and length, the outbox
 * types, the partial {@code uk_outbox_events_order}, {@code ix_outbox_events_order}, and the unchanged
 * {@code ix_orders_delivery_person} predicate.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-41-08 delivery outcome migration")
class DeliveryOutcomeMigrationIT {
    private static final String CHANGESET = "041-delivery-outcomes";
    private static final String PREVIOUS = "040-dispatch";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    // IT-41-08: empty schema, rerun
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            // Later changesets (052-notification-follow-up, 042-cod-collections, then 038-cancel-policy) follow; 041
            // must be applied once.
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.query("SELECT indexname FROM pg_indexes WHERE schemaname = ? AND tablename = "
                    + "'outbox_events' ORDER BY 1", r -> r.getString(1), db.schema()))
                    .contains("uk_outbox_events_order", "ix_outbox_events_order");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID person = user(db, "01700000001");
            String order = dispatched(db, person, "FAILED_DELIVERY");
            insertChange(db, order, 3, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'Nobody home'");
            insertOutbox(db, order, "'ORDER_DELIVERY_FAILED'");
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    // IT-41-08: upgrade from 040-dispatch
    @Test
    void upgradeFromDispatchKeepsEveryRowWithTheNoteNull() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'order_status_changes' AND column_name = 'note'", Long.class, db.schema()))
                    .isZero();
            UUID customer = user(db, "01700000001");
            UUID person = user(db, "01700000002");
            for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
                String order = insertOrder(db, customer, status);
                insertLine(db, order);
                insertOutbox(db, order, "'ORDER_PLACED'");
                if (!status.equals("PLACED")) {
                    db.update("UPDATE orders SET version = 1 WHERE id = " + order);
                    insertChange040(db, order, 1, "PLACED", status);
                }
            }
            String ready = insertOrder(db, null, "CONFIRMED");
            insertLine(db, ready);
            db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 "
                    + "WHERE id = " + ready, person);
            insertChange040(db, ready, 2, "CONFIRMED", "READY_FOR_DELIVERY");
            insertAssignment(db, ready, person, 2);
            String out = insertOrder(db, customer, "CONFIRMED");
            insertLine(db, out);
            db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 "
                    + "WHERE id = " + out, person);
            db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', version = 3, dispatched_contents_revision = 1, "
                    + "dispatched_at = now() WHERE id = " + out);
            insertChange040(db, out, 3, "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY");
            insertAssignment(db, out, person, 2);
            insertOutbox(db, out, "'ORDER_OUT_FOR_DELIVERY'");

            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged apart from the new column").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE note IS NOT NULL", Long.class))
                    .isZero();
            assertThat(db.single("SELECT count(*) FROM order_status_changes", Long.class)).isEqualTo(4);
        }
    }

    // IT-41-08: constraint probes
    @Test
    void constraintsBoundStatusesSnapshotsTransitionsNotesAndOutboxRows() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID person = user(db, "01700000001");

            // Statuses, assignee and dispatched snapshot for each new status.
            failure(db, () -> insertOrder(db, null, "SHIPPED"), "23514", "ck_orders_status");
            for (String status : List.of("FAILED_DELIVERY", "DELIVERED", "RETURNED")) {
                String order = dispatched(db, person, status);
                failure(db, () -> db.update("UPDATE orders SET delivery_person_user_id = NULL WHERE id = " + order),
                        "23514", "ck_orders_assignee");
                failure(db, () -> db.update("UPDATE orders SET dispatched_contents_revision = NULL, "
                        + "dispatched_at = NULL WHERE id = " + order), "23514", "ck_orders_dispatch");
            }
            String confirmed = insertOrder(db, null, "CONFIRMED");
            insertLine(db, confirmed);
            failure(db, () -> db.update("UPDATE orders SET dispatched_contents_revision = 1, dispatched_at = now() "
                    + "WHERE id = " + confirmed), "23514", "ck_orders_dispatch");

            // Exactly Ticket 40's six transitions plus the four of Ticket 41 and Ticket 43's OUT to RETURNED.
            String order = dispatched(db, person, "OUT_FOR_DELIVERY");
            long version = 10;
            for (String[] pair : new String[][]{{"PLACED", "CONFIRMED"}, {"PLACED", "CANCELLED"},
                    {"CONFIRMED", "CANCELLED"}, {"READY_FOR_DELIVERY", "CANCELLED"},
                    {"CONFIRMED", "READY_FOR_DELIVERY"}, {"READY_FOR_DELIVERY", "OUT_FOR_DELIVERY"},
                    {"OUT_FOR_DELIVERY", "DELIVERED"}, {"OUT_FOR_DELIVERY", "FAILED_DELIVERY"},
                    {"FAILED_DELIVERY", "OUT_FOR_DELIVERY"}, {"FAILED_DELIVERY", "RETURNED"},
                    {"OUT_FOR_DELIVERY", "RETURNED"}}) {
                insertChange(db, order, version++, pair[0], pair[1], note(pair[1]));
            }
            for (String[] pair : new String[][]{{"DELIVERED", "OUT_FOR_DELIVERY"}, {"DELIVERED", "FAILED_DELIVERY"},
                    {"DELIVERED", "RETURNED"}, {"RETURNED", "OUT_FOR_DELIVERY"}, {"RETURNED", "DELIVERED"},
                    {"FAILED_DELIVERY", "DELIVERED"},
                    {"READY_FOR_DELIVERY", "DELIVERED"}, {"OUT_FOR_DELIVERY", "CANCELLED"},
                    {"FAILED_DELIVERY", "CANCELLED"}}) {
                long v = version++;
                failure(db, () -> insertChange(db, order, v, pair[0], pair[1], note(pair[1])), "23514",
                        "ck_order_status_changes_transition");
            }

            // The note: required exactly for a failed attempt, never blank, at most 500 characters.
            long v1 = version++;
            failure(db, () -> insertChange(db, order, v1, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "NULL"), "23514",
                    "ck_order_status_changes_note");
            long v2 = version++;
            failure(db, () -> insertChange(db, order, v2, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'   '"), "23514",
                    "ck_order_status_changes_note");
            long v3 = version++;
            failure(db, () -> insertChange(db, order, v3, "OUT_FOR_DELIVERY", "DELIVERED", "'a note'"), "23514",
                    "ck_order_status_changes_note");
            long v4 = version++;
            failure(db, () -> insertChange(db, order, v4, "FAILED_DELIVERY", "RETURNED", "'a note'"), "23514",
                    "ck_order_status_changes_note");
            long v5 = version++;
            assertThatThrownBy(() -> insertChange(db, order, v5, "OUT_FOR_DELIVERY", "FAILED_DELIVERY",
                    "'" + "n".repeat(501) + "'")).isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));
            insertChange(db, order, version, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'" + "n".repeat(500) + "'");

            // Outbox types and the partial unique index.
            for (String type : List.of("ORDER_OUT_FOR_DELIVERY", "ORDER_DELIVERY_FAILED")) {
                insertOutbox(db, order, "'" + type + "'");
                insertOutbox(db, order, "'" + type + "'");
            }
            for (String type : List.of("ORDER_PLACED", "ORDER_DELIVERED", "ORDER_RETURNED")) {
                insertOutbox(db, order, "'" + type + "'");
                failure(db, () -> insertOutbox(db, order, "'" + type + "'"), "23505", "uk_outbox_events_order");
            }
            failure(db, () -> insertOutbox(db, order, "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");
            assertThat(db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = "
                    + "'ix_outbox_events_order'", String.class, db.schema())).contains("(order_id)")
                    .doesNotContain("UNIQUE");
            String delivery = db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = "
                    + "'ix_orders_delivery_person'", String.class, db.schema());
            assertThat(delivery).as("the delivery-list index still covers Ready and Out only")
                    .contains("READY_FOR_DELIVERY", "OUT_FOR_DELIVERY")
                    .doesNotContain("FAILED_DELIVERY", "DELIVERED'", "RETURNED");
        }
    }

    private static String note(String toStatus) {
        return toStatus.equals("FAILED_DELIVERY") ? "'Synthetic note'" : "NULL";
    }

    /** Every row of the Order tables, with {@code order_status_changes} read without the new {@code note}. */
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
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'note' - 'by_customer')::text FROM order_status_changes r ORDER BY 1",
                r -> "order_status_changes|" + r.getString(1)));
        return rows;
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

    /** A status row as Ticket 40 wrote it (no note column yet). */
    private static void insertChange040(TestDatabase db, String order, long version, String from, String to)
            throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '" + to
                + "', " + version + ", NULL, now(), 'synthetic-request')");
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

    /** {@code beforeChangeset} stops just before 041 by its own id, as {@code DispatchMigrationIT} for 040. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 041").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
