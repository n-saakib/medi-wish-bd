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
 * Ticket 38 IT-38-08 (AC7, K18): changeset {@code 038-cancel-policy} on an empty schema, applied once by id, with a
 * no-op rerun; as an upgrade from the preceding changeset ({@code 052-notification-follow-up}, or
 * {@code 042-cod-collections} if Ticket 42 merges first) over Orders in every status, Ticket 37 rejections, assignments,
 * {@code FAILED_DELIVERY} notes, outbox rows and a changed Ticket 32 setting: every row unchanged, the cutoff
 * {@code READY_FOR_DELIVERY}, every {@code by_customer} FALSE; every new or replaced constraint probed by name.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-38-08 cancellation policy migration")
class CancellationMigrationIT {
    private static final String CHANGESET = "038-cancel-policy";
    private static final List<String> PREVIOUS = List.of("052-notification-follow-up", "042-cod-collections");
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");

    // IT-38-08: empty schema, applied once by id, rerun
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT cancellation_cutoff FROM store_settings WHERE id = 1", String.class))
                    .isEqualTo("READY_FOR_DELIVERY");
            assertThat(db.single("SELECT count(*) FROM cancellation_cutoff_changes", Long.class)).isZero();
            assertThat(db.query("SELECT indexname FROM pg_indexes WHERE schemaname = ? AND tablename = "
                    + "'cancellation_cutoff_changes' ORDER BY 1", r -> r.getString(1), db.schema()))
                    .contains("ix_cancellation_cutoff_changes_occurred");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID admin = user(db, "01700000001", "ADMIN");
            db.update("INSERT INTO cancellation_cutoff_changes (id, old_cutoff, new_cutoff, actor_user_id, occurred_at, "
                    + "request_id) VALUES ('" + UUID.randomUUID() + "', 'READY_FOR_DELIVERY', 'CONFIRMED', '" + admin
                    + "', now(), 'synthetic-request')");
            var before = snapshot(db, true);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db, true)).isEqualTo(before);
        }
    }

    // IT-38-08: upgrade from the preceding changeset
    @Test
    void upgradeKeepsEveryRowWithTheDefaultCutoffAndNoCustomerCancellations() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'order_status_changes' AND column_name = 'by_customer'", Long.class,
                    db.schema())).isZero();
            UUID customer = user(db, "01700000001", "CUSTOMER");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");
            UUID staff = user(db, "01700000003", "MODERATOR");
            db.update("UPDATE store_settings SET guest_password_email_enabled = TRUE, updated_at = now(), "
                    + "updated_by = '" + staff + "' WHERE id = 1");
            for (String status : STATUSES) {
                String order = orderIn(db, customer, person, status);
                insertOutbox(db, order, "'ORDER_PLACED'");
            }
            // A Ticket 37 rejection: Cancelled with a review row and an ORDER_REJECTED event.
            String rejected = insertOrder(db, null, "PLACED");
            insertLine(db, rejected);
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + rejected);
            insertChange(db, rejected, 1, "PLACED", "CANCELLED", "NULL", staff);
            db.update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, "
                    + "actor_user_id, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + rejected
                    + ", 'REJECTED', 1, 1, 'Synthetic rejection reason.', '" + staff + "', now(), 'synthetic-request')");
            insertOutbox(db, rejected, "'ORDER_REJECTED'");
            String settings = db.single("SELECT guest_password_email_enabled || '|' || updated_at::text || '|' || "
                    + "updated_by::text FROM store_settings WHERE id = 1", String.class);

            var before = snapshot(db, false);
            migrate(db, false);
            assertThat(snapshot(db, false)).as("rows unchanged apart from the new column").isEqualTo(before);
            assertThat(db.single("SELECT cancellation_cutoff FROM store_settings WHERE id = 1", String.class))
                    .isEqualTo("READY_FOR_DELIVERY");
            assertThat(db.single("SELECT guest_password_email_enabled || '|' || updated_at::text || '|' || "
                    + "updated_by::text FROM store_settings WHERE id = 1", String.class)).isEqualTo(settings);
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE by_customer", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE by_customer IS NULL", Long.class))
                    .isZero();
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE to_status = 'FAILED_DELIVERY' "
                    + "AND note IS NOT NULL", Long.class)).isEqualTo(2);
            assertThat(db.single("SELECT count(*) FROM cancellation_cutoff_changes", Long.class)).isZero();
        }
    }

    // IT-38-08: constraint probes by name
    @Test
    void constraintsBoundTheCutoffTheAuditCustomerRowsNotesAndNotices() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID admin = user(db, "01700000001", "ADMIN");
            UUID staff = user(db, "01700000002", "MODERATOR");
            UUID person = user(db, "01700000003", "DELIVERY_PERSON");

            // ck_store_settings_cancellation_cutoff: exactly the three pre-dispatch values.
            for (String value : List.of("CONFIRMED", "OUT_FOR_DELIVERY", "READY_FOR_DELIVERY")) {
                db.update("UPDATE store_settings SET cancellation_cutoff = '" + value + "' WHERE id = 1");
            }
            for (String value : List.of("PLACED", "DELIVERED", "confirmed")) {
                failure(db, () -> db.update("UPDATE store_settings SET cancellation_cutoff = '" + value + "' WHERE id = 1"),
                        "23514", "ck_store_settings_cancellation_cutoff");
            }

            // cancellation_cutoff_changes: NOT NULL columns, value checks, old <> new, actor FK ON DELETE SET NULL.
            for (String columns : List.of("NULL, 'CONFIRMED', now()", "'CONFIRMED', NULL, now()",
                    "'CONFIRMED', 'OUT_FOR_DELIVERY', NULL")) {
                assertThatThrownBy(() -> insertCutoffChange(db, columns, null)).isInstanceOf(SQLException.class)
                        .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("23502"));
            }
            failure(db, () -> insertCutoffChange(db, "'PLACED', 'CONFIRMED', now()", null), "23514",
                    "ck_cancellation_cutoff_changes_old");
            failure(db, () -> insertCutoffChange(db, "'CONFIRMED', 'DELIVERED', now()", null), "23514",
                    "ck_cancellation_cutoff_changes_new");
            failure(db, () -> insertCutoffChange(db, "'CONFIRMED', 'CONFIRMED', now()", null), "23514",
                    "ck_cancellation_cutoff_changes_differ");
            String change = insertCutoffChange(db, "'READY_FOR_DELIVERY', 'CONFIRMED', now()", admin);
            db.update("DELETE FROM users WHERE id = '" + admin + "'");
            assertThat(db.single("SELECT actor_user_id::text FROM cancellation_cutoff_changes WHERE id = " + change,
                    String.class)).as("ON DELETE SET NULL keeps the row").isNull();

            // ck_order_status_changes_by_customer: only a CANCELLED row without an actor.
            String order = insertOrder(db, null, "PLACED");
            insertLine(db, order);
            failure(db, () -> insertCustomerChange(db, order, 1, "PLACED", "CONFIRMED", null), "23514",
                    "ck_order_status_changes_by_customer");
            failure(db, () -> insertCustomerChange(db, order, 1, "PLACED", "CANCELLED", staff), "23514",
                    "ck_order_status_changes_by_customer");
            // The replaced note rule: never with by_customer; allowed on a staff CANCELLED; required on FAILED.
            failure(db, () -> db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, "
                    + "order_version, actor_user_id, occurred_at, request_id, note, by_customer) VALUES ('"
                    + UUID.randomUUID() + "', " + order + ", 'PLACED', 'CANCELLED', 1, NULL, now(), 'synthetic-request', "
                    + "'Synthetic reason', TRUE)"), "23514", "ck_order_status_changes_note");
            insertCustomerChange(db, order, 1, "PLACED", "CANCELLED", null);

            String staffCancelled = insertOrder(db, null, "CONFIRMED");
            insertLine(db, staffCancelled);
            failure(db, () -> insertChange(db, staffCancelled, 2, "CONFIRMED", "CANCELLED", "'   '", staff), "23514",
                    "ck_order_status_changes_note");
            insertChange(db, staffCancelled, 2, "CONFIRMED", "CANCELLED", "'Synthetic reason'", staff);
            String noteless = insertOrder(db, null, "CONFIRMED");
            insertLine(db, noteless);
            insertChange(db, noteless, 2, "CONFIRMED", "CANCELLED", "NULL", staff);

            String out = dispatched(db, person, "OUT_FOR_DELIVERY");
            failure(db, () -> insertChange(db, out, 10, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "NULL", null), "23514",
                    "ck_order_status_changes_note");
            failure(db, () -> insertChange(db, out, 11, "OUT_FOR_DELIVERY", "DELIVERED", "'a note'", null), "23514",
                    "ck_order_status_changes_note");
            failure(db, () -> insertChange(db, order, 12, "PLACED", "CONFIRMED", "'a note'", null), "23514",
                    "ck_order_status_changes_note");
            insertChange(db, out, 13, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'Synthetic note'", null);

            // Unchanged transitions (D4): no cancellation after dispatch.
            failure(db, () -> insertChange(db, out, 14, "OUT_FOR_DELIVERY", "CANCELLED", "'Synthetic reason'", staff),
                    "23514", "ck_order_status_changes_transition");
            failure(db, () -> insertChange(db, out, 15, "FAILED_DELIVERY", "CANCELLED", "'Synthetic reason'", staff),
                    "23514", "ck_order_status_changes_transition");
            failure(db, () -> insertOrder(db, null, "SHIPPED"), "23514", "ck_orders_status");
            failure(db, () -> db.update("UPDATE orders SET delivery_person_user_id = NULL WHERE id = " + out), "23514",
                    "ck_orders_assignee");
            failure(db, () -> db.update("UPDATE orders SET dispatched_contents_revision = NULL, dispatched_at = NULL "
                    + "WHERE id = " + out), "23514", "ck_orders_dispatch");

            // Outbox: ORDER_CANCELLED admitted once per Order; an unknown type refused.
            insertOutbox(db, order, "'ORDER_CANCELLED'");
            failure(db, () -> insertOutbox(db, order, "'ORDER_CANCELLED'"), "23505", "uk_outbox_events_order");
            failure(db, () -> insertOutbox(db, order, "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");
        }
    }

    /**
     * Every row of the Order and settings tables; {@code order_status_changes} without {@code by_customer} and
     * {@code outbox_events} without {@code refund_request_id} (Ticket 35's later changeset 035 adds it as null).
     */
    private static List<String> snapshot(TestDatabase db, boolean withNewObjects) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_reviews", "order_assignments", "users",
                "user_roles")) {
            // Ticket 39: orders without revision_number (changeset 039 adds it as 1); Ticket 46: users without
            // closure_requested_at (changeset 046 adds it as null).
            rows.addAll(db.query("SELECT (to_jsonb(r) - 'revision_number' - 'closure_requested_at' - 'closed_at')::text FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'refund_request_id')::text FROM outbox_events r ORDER BY 1",
                r -> "outbox_events|" + r.getString(1)));
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'by_customer')::text FROM order_status_changes r ORDER BY 1",
                r -> "order_status_changes|" + r.getString(1)));
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'cancellation_cutoff')::text FROM store_settings r ORDER BY 1",
                r -> "store_settings|" + r.getString(1)));
        if (withNewObjects) {
            rows.addAll(db.query("SELECT r::text FROM cancellation_cutoff_changes r ORDER BY 1",
                    r -> "cancellation_cutoff_changes|" + r.getString(1)));
        }
        return rows;
    }

    /** An account Order moved by SQL into {@code status} with the status rows earlier changesets would have written. */
    private static String orderIn(TestDatabase db, UUID customer, UUID person, String status) throws SQLException {
        String order = insertOrder(db, customer, "PLACED");
        insertLine(db, order);
        if (status.equals("PLACED")) return order;
        if (status.equals("CANCELLED")) {
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + order);
            insertChange(db, order, 1, "PLACED", "CANCELLED", "NULL", null);
            return order;
        }
        db.update("UPDATE orders SET status = 'CONFIRMED', version = 1 WHERE id = " + order);
        insertChange(db, order, 1, "PLACED", "CONFIRMED", "NULL", null);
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
            return order;
        }
        db.update("UPDATE orders SET status = 'FAILED_DELIVERY', version = 4 WHERE id = " + order);
        insertChange(db, order, 4, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'Synthetic note'", null);
        insertOutbox(db, order, "'ORDER_DELIVERY_FAILED'");
        if (status.equals("FAILED_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'RETURNED', version = 5 WHERE id = " + order);
        insertChange(db, order, 5, "FAILED_DELIVERY", "RETURNED", "NULL", null);
        return order;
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

    /** A status row without {@code by_customer} (as earlier changesets and staff write it). */
    private static void insertChange(TestDatabase db, String order, long version, String from, String to, String note,
                                     UUID actor) throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '"
                + to + "', " + version + ", " + (actor == null ? "NULL" : "'" + actor + "'")
                + ", now(), 'synthetic-request', " + note + ")");
    }

    /** A status row with {@code by_customer = TRUE} and no note. */
    private static void insertCustomerChange(TestDatabase db, String order, long version, String from, String to,
                                             UUID actor) throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note, by_customer) VALUES ('" + UUID.randomUUID() + "', " + order + ", '"
                + from + "', '" + to + "', " + version + ", " + (actor == null ? "NULL" : "'" + actor + "'")
                + ", now(), 'synthetic-request', NULL, TRUE)");
    }

    /** A cutoff audit row from {@code old, new, occurred_at} SQL literals; returns its quoted id. */
    private static String insertCutoffChange(TestDatabase db, String columns, UUID actor) throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        db.update("INSERT INTO cancellation_cutoff_changes (id, old_cutoff, new_cutoff, occurred_at, actor_user_id, "
                + "request_id) VALUES (" + id + ", " + columns + ", " + (actor == null ? "NULL" : "'" + actor + "'")
                + ", 'synthetic-request')");
        return id;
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

    private static UUID user(TestDatabase db, String mobile, String role) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, ? FROM u", id, "migration_" + id, mobile, role);
        return id;
    }

    /** {@code beforeChangeset} stops just before 038 by its own id; the preceding changeset is 052 or 042. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 038").isIn(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
