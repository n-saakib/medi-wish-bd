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
 * Ticket 37 IT-37-08 (C19, AC6): changeset 037 on an empty schema with a no-op rerun; as an upgrade from
 * {@code 032-guest-password-email} (the changeset just before it in changelog order) over flagged and plain Orders,
 * {@code PLACED} and {@code CONFIRMED}, every row unchanged apart from {@code contents_revision = 1}, flagged Orders
 * reading {@code PENDING} (gate closed) and plain ones {@code NOT_REQUIRED}; every new or widened constraint by name,
 * and the actor reference {@code ON DELETE SET NULL}.
 */
@Tag("integration") @Tag("migration")
class ManualReviewMigrationIT {
    private static final String CHANGESET = "037-manual-order-review";
    private static final String PREVIOUS = "032-guest-password-email";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    // IT-37-08
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM order_reviews", Long.class)).isZero();
            assertThat(db.query("SELECT indexname FROM pg_indexes WHERE schemaname = ? AND tablename = 'order_reviews' "
                    + "ORDER BY 1", r -> r.getString(1), db.schema()))
                    .contains("uk_order_reviews_approval", "uk_order_reviews_rejection", "uk_order_reviews_version");
            assertThat(db.single("SELECT delete_rule FROM information_schema.referential_constraints r "
                    + "JOIN information_schema.key_column_usage k ON k.constraint_name = r.constraint_name "
                    + "AND k.constraint_schema = r.constraint_schema WHERE r.constraint_schema = ? "
                    + "AND k.table_name = 'order_reviews' AND k.column_name = 'actor_user_id'", String.class,
                    db.schema())).isEqualTo("SET NULL");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            UUID actor = user(db, "01700000001");
            String order = insertOrder(db, null, "PLACED");
            insertLine(db, order, true);
            insertReview(db, order, "'APPROVED'", 1, 1, "NULL", "'" + actor + "'");
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    // IT-37-08
    @Test
    void upgradeFromTheChangesetBeforeKeepsEveryRowAndLeavesFlaggedOrdersPending() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'orders' AND column_name = 'contents_revision'", Long.class, db.schema())).isZero();
            UUID customer = user(db, "01700000001");
            var flagged = new ArrayList<String>();
            var plain = new ArrayList<String>();
            for (String status : List.of("PLACED", "CONFIRMED")) {
                for (boolean isFlagged : new boolean[]{true, false}) {
                    String order = insertOrder(db, status.equals("PLACED") ? customer : null, status);
                    insertLine(db, order, isFlagged);
                    insertOutbox(db, order, "'ORDER_PLACED'");
                    if (status.equals("CONFIRMED")) {
                        db.update("UPDATE orders SET version = 1 WHERE id = " + order);
                        insertChange(db, order, 1, "'PLACED'", "'CONFIRMED'", "'" + customer + "'");
                    }
                    (isFlagged ? flagged : plain).add(order);
                }
            }
            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged apart from the new contents revision").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(db.single("SELECT count(*) FROM orders WHERE contents_revision <> 1", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM order_reviews", Long.class)).isZero();
            for (String order : flagged) {
                assertThat(state(db, order)).isEqualTo(ReviewState.PENDING);
                assertThat(state(db, order).permitsDispatch()).as("the gate is closed").isFalse();
            }
            for (String order : plain) {
                assertThat(state(db, order)).isEqualTo(ReviewState.NOT_REQUIRED);
                assertThat(state(db, order).permitsDispatch()).isTrue();
            }
        }
    }

    // IT-37-08
    @Test
    void constraintsBoundDecisionsReasonsRevisionsVersionsAndTransitions() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID actor = user(db, "01700000001");
            String a = "'" + actor + "'";
            String order = insertOrder(db, null, "PLACED");
            insertLine(db, order, true);

            failure(db, () -> insertReview(db, order, "'WITHDRAWN'", 1, 1, "NULL", a), "23514",
                    "ck_order_reviews_decision");
            failure(db, () -> insertReview(db, order, "'APPROVED'", 1, 1, "'Synthetic'", a), "23514",
                    "ck_order_reviews_reason");
            failure(db, () -> insertReview(db, order, "'REJECTED'", 1, 1, "'   '", a), "23514",
                    "ck_order_reviews_reason");
            failure(db, () -> insertReview(db, order, "'REJECTED'", 1, 1, "NULL", a), "23514",
                    "ck_order_reviews_reason");
            failure(db, () -> insertReview(db, order, "'APPROVED'", 0, 1, "NULL", a), "23514",
                    "ck_order_reviews_revision");
            failure(db, () -> insertReview(db, order, "'APPROVED'", 1, 0, "NULL", a), "23514",
                    "ck_order_reviews_version");
            failure(db, () -> insertReview(db, order, "'REJECTED'", 1, 1, "'" + "x".repeat(501) + "'", a), "22001",
                    "character varying(500)");

            insertReview(db, order, "'APPROVED'", 1, 1, "NULL", a);
            failure(db, () -> insertReview(db, order, "'REJECTED'", 1, 1, "'Synthetic'", a), "23505",
                    "uk_order_reviews_version");
            failure(db, () -> insertReview(db, order, "'APPROVED'", 1, 2, "NULL", a), "23505",
                    "uk_order_reviews_approval");
            insertReview(db, order, "'APPROVED'", 2, 2, "NULL", a);
            insertReview(db, order, "'REJECTED'", 2, 3, "'" + "y".repeat(500) + "'", a);
            failure(db, () -> insertReview(db, order, "'REJECTED'", 2, 4, "'Synthetic'", a), "23505",
                    "uk_order_reviews_rejection");
            failure(db, () -> insertReview(db, "'" + UUID.randomUUID() + "'", "'APPROVED'", 1, 1, "NULL", a), "23503",
                    "order_reviews_order_id_fkey");

            failure(db, () -> db.update("UPDATE orders SET contents_revision = 0 WHERE id = " + order), "23514",
                    "ck_orders_contents_revision");
            failure(db, () -> insertOrder(db, null, "SHIPPED"), "23514", "ck_orders_status");
            insertOrder(db, null, "CANCELLED");
            failure(db, () -> insertChange(db, order, 10, "'CONFIRMED'", "'PLACED'", "NULL"), "23514",
                    "ck_order_status_changes_transition");
            failure(db, () -> insertChange(db, order, 10, "'CANCELLED'", "'CONFIRMED'", "NULL"), "23514",
                    "ck_order_status_changes_transition");
            insertChange(db, order, 10, "'PLACED'", "'CANCELLED'", "NULL");
            insertChange(db, order, 11, "'CONFIRMED'", "'CANCELLED'", "NULL");
            insertChange(db, order, 12, "'PLACED'", "'CONFIRMED'", "NULL");
            insertOutbox(db, order, "'ORDER_REJECTED'");
            failure(db, () -> insertOutbox(db, order, "'ORDER_REJECTED'"), "23505", "uk_outbox_events_order");
            failure(db, () -> insertOutbox(db, order, "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");

            db.update("WITH roles AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?", actor,
                    actor);
            assertThat(db.single("SELECT count(*) FROM order_reviews WHERE order_id = " + order
                    + " AND actor_user_id IS NULL", Long.class)).as("a deleted actor keeps the review rows").isEqualTo(3);
        }
    }

    /** D2 from SQL-read inputs, through the package-private derivation. */
    private static ReviewState state(TestDatabase db, String order) throws SQLException {
        return db.query("SELECT EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'REJECTED'), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'APPROVED' "
                + "AND r.contents_revision = o.contents_revision) FROM orders o WHERE o.id = " + order,
                r -> ReviewState.of(r.getBoolean(1), r.getBoolean(2), r.getBoolean(3))).getFirst();
    }

    /**
     * Every {@code orders} row without {@code contents_revision} and Ticket 40's three dispatch columns (changeset 040
     * adds them as null), then the lines, audit (without Ticket 41's {@code note}, null on upgrade), outbox and user
     * rows.
     */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<>(db.query("SELECT (to_jsonb(r) - 'contents_revision'"
                + " - 'delivery_person_user_id' - 'dispatched_contents_revision' - 'dispatched_at' - 'revision_number')::text FROM orders r ORDER BY 1",
                r -> r.getString(1)));
        for (String table : List.of("order_lines", "outbox_events", "users")) {
            // Ticket 35: outbox_events without refund_request_id (changeset 035 adds it as null); Ticket 46: users
            // without closure_requested_at (changeset 046 adds it as null).
            rows.addAll(db.query("SELECT (to_jsonb(r) - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'note' - 'by_customer')::text FROM order_status_changes r ORDER BY 1",
                r -> "order_status_changes|" + r.getString(1)));
        if (db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name = 'order_reviews'", Long.class, db.schema()) > 0) {
            rows.addAll(db.query("SELECT r::text FROM order_reviews r ORDER BY 1", r -> "order_reviews|" + r.getString(1)));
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

    private static void insertLine(TestDatabase db, String order, boolean flagged) throws SQLException {
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", 1, 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, '1 piece', " + flagged
                + ", 2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertReview(TestDatabase db, String order, String decision, int revision, long version,
                                     String reason, String actor) throws SQLException {
        db.update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, "
                + "actor_user_id, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", "
                + decision + ", " + revision + ", " + version + ", " + reason + ", " + actor
                + ", now(), 'synthetic-request')");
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

    /** {@code beforeChangeset} stops just before 037 by its own id, as {@code OrderConfirmationMigrationIT} for 034. */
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
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 037").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
