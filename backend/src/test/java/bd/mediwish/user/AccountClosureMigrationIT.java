package bd.mediwish.user;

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
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 46 IT-46-07 (migration; the plan gives it no cross-story tag): changeset
 * {@code 046-account-closure-requested-at} on an empty schema, applied once by id with a no-op rerun; and as an upgrade
 * from the changeset that precedes it (found by id in the changelog) over ACTIVE Customers and staff, one Customer
 * whose {@code account_state} was set to {@code CLOSURE_REQUESTED} by SQL before the upgrade, Orders in every status,
 * refund requests, collections and carts: every row unchanged apart from the new column, which is null everywhere
 * (the SQL-closed Customer included, and still closing), {@code ck_users_account_state} unchanged and no new table. The column and {@code ck_users_closure_requested} are probed by name: an ACTIVE row with a time is refused
 * (SQLSTATE 23514), a {@code CLOSURE_REQUESTED} row is accepted with or without a time. Fails until the changeset
 * exists.
 *
 * <p>Ticket 47: the upgrade case now stops after 046 (through 046 inclusive), so its "state check unchanged" and
 * "rows unchanged apart from the new column" assertions keep their 046 meaning; IT-47-08 owns the upgrade to
 * {@code 047-account-closed}. The empty-schema and probe cases run on the whole changelog and assert nothing that 047
 * changes (their users snapshots also leave out {@code closed_at}).
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-46-07 account closure migration")
class AccountClosureMigrationIT {
    private static final String CHANGESET = "046-account-closure-requested-at";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");

    // IT-46-07: empty schema, applied once by id, rerun
    @Test
    @DisplayName("IT-46-07 the changelog installs on an empty schema once and a rerun is a no-op")
    void theChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, Stop.HEAD);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(columnNullable(db)).isEqualTo("YES");
            assertThat(db.single("SELECT data_type FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'users' AND column_name = 'closure_requested_at'", String.class, db.schema()))
                    .isEqualTo("timestamp with time zone");
            assertThat(db.single("SELECT count(*) FROM pg_constraint WHERE conname = 'ck_users_closure_requested' "
                    + "AND conrelid = ?::regclass", Long.class, db.schema() + ".users")).isOne();

            UUID customer = user(db, "01700000001", "CUSTOMER");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            var before = snapshot(db);
            migrate(db, Stop.HEAD);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
            assertThat(db.single("SELECT closure_requested_at IS NULL FROM users WHERE id = ?", Boolean.class,
                    customer)).isTrue();
        }
    }

    // IT-46-07: upgrade from the preceding changeset
    @Test
    @DisplayName("IT-46-07 an upgrade keeps every row, adds a null column and no table, and leaves the state check alone")
    void upgradeKeepsEveryRowAndAddsOnlyANullColumn() throws Exception {
        try (var db = TestDatabase.create()) {
            String previous = migrate(db, Stop.BEFORE_046);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .as("the last applied changeset is the one before 046").isEqualTo(previous);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'users' AND column_name = 'closure_requested_at'", Long.class, db.schema()))
                    .isZero();

            UUID customer = user(db, "01700000001", "CUSTOMER");
            UUID second = user(db, "01700000004", "CUSTOMER");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");
            user(db, "01700000003", "MODERATOR");
            user(db, "01700000005", "ADMIN");
            UUID closing = user(db, "01700000006", "CUSTOMER");
            assertThat(db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?", closing)).isOne();
            for (String status : STATUSES) orderIn(db, customer, person, status);
            insertOrder(db, null, "PLACED");                                           // a guest Order
            String delivered = orderIn(db, customer, person, "DELIVERED");
            insertCollection(db, delivered);
            insertRefund(db, delivered);
            String voided = orderIn(db, customer, person, "DELIVERED");
            db.update("INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at, "
                    + "voided_at, void_reason, void_order_version, voided_by_user_id) VALUES ('" + UUID.randomUUID()
                    + "', " + voided + ", 117.25, now() - interval '1 minute', 3, now(), now(), 'Reason', 7, '"
                    + person + "')");
            UUID category = UUID.randomUUID();
            UUID product = UUID.randomUUID();
            db.update("INSERT INTO product_categories(id,name,created_at,updated_at) VALUES(?,?,now(),now())",
                    category, "Closure migration " + category);
            db.update("INSERT INTO products(id,kind,name,generic_name,dosage_form,sale_unit,category_id,created_at,"
                    + "updated_at) VALUES(?,'MEDICINE','Synthetic product','Synthetic generic','Tablet','Strip',?,"
                    + "now(),now())", product, category);
            db.update("INSERT INTO cart_lines(user_id,product_id,quantity,position,seen_price,created_at,updated_at) "
                    + "VALUES(?,?,2,1,CAST('50.00' AS numeric),now(),now())", second, product);

            var tables = tables(db);
            String stateCheck = definition(db, "ck_users_account_state");
            long users = db.single("SELECT count(*) FROM users", Long.class);
            var before = snapshot(db);
            String through = migrate(db, Stop.THROUGH_046);

            assertThat(through).isEqualTo(CHANGESET);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .as("the last applied changeset is 046").isEqualTo(CHANGESET);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = '047-account-closed'", Long.class))
                    .as("047 is not applied by this upgrade case").isZero();
            assertThat(snapshot(db)).as("rows unchanged apart from the new column").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM users", Long.class)).isEqualTo(users);
            assertThat(db.single("SELECT count(*) FROM users WHERE closure_requested_at IS NOT NULL", Long.class))
                    .as("null everywhere").isZero();
            assertThat(db.single("SELECT count(*) FROM users WHERE account_state <> 'ACTIVE'", Long.class))
                    .as("only the SQL-closed Customer is closing").isOne();
            assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, closing))
                    .as("still closing after the upgrade").isEqualTo("CLOSURE_REQUESTED");
            assertThat(db.single("SELECT closure_requested_at IS NULL FROM users WHERE id = ?", Boolean.class, closing))
                    .as("a closing account set by SQL gets no invented request time").isTrue();
            assertThat(definition(db, "ck_users_account_state")).as("state check unchanged").isEqualTo(stateCheck);
            assertThat(tables(db)).as("no new table").isEqualTo(tables);
            assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isEqualTo(STATUSES.size() + 3L);
            assertThat(db.single("SELECT count(*) FROM cart_lines", Long.class)).isOne();
        }
    }

    // IT-46-07: probes by name
    @Test
    @DisplayName("IT-46-07 ck_users_closure_requested refuses an ACTIVE row with a time and accepts a closing row with or without one")
    void theCheckBoundsTheRequestTime() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, Stop.HEAD);
            UUID active = user(db, "01700000001", "CUSTOMER");
            UUID withTime = user(db, "01700000002", "CUSTOMER");
            UUID withoutTime = user(db, "01700000003", "CUSTOMER");

            // Refused: an ACTIVE row cannot carry a request time, by update or by insert.
            failure(() -> db.update("UPDATE users SET closure_requested_at = now() WHERE id = ?", active), "23514",
                    "ck_users_closure_requested");
            failure(() -> db.update("UPDATE users SET account_state = 'ACTIVE', closure_requested_at = now() "
                    + "WHERE id = ?", withTime), "23514", "ck_users_closure_requested");
            failure(() -> db.update("INSERT INTO users(id, username, mobile, password_hash, created_at, account_state, "
                    + "closure_requested_at) VALUES (?, ?, ?, 'synthetic-verifier', now(), 'ACTIVE', now())",
                    UUID.randomUUID(), "migration_" + UUID.randomUUID(), "01700000009"), "23514",
                    "ck_users_closure_requested");
            assertThat(db.single("SELECT closure_requested_at IS NULL FROM users WHERE id = ?", Boolean.class, active))
                    .isTrue();

            // Accepted: a closing row with a time, and a closing row without one (set by SQL, the earlier route).
            assertThat(db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED', closure_requested_at = now() "
                    + "WHERE id = ?", withTime)).isOne();
            assertThat(db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?", withoutTime))
                    .isOne();
            assertThat(db.single("SELECT closure_requested_at IS NOT NULL FROM users WHERE id = ?", Boolean.class,
                    withTime)).isTrue();
            assertThat(db.single("SELECT closure_requested_at IS NULL FROM users WHERE id = ?", Boolean.class,
                    withoutTime)).isTrue();

            // The time can be written at microsecond precision and read back unchanged.
            assertThat(db.update("UPDATE users SET closure_requested_at = TIMESTAMPTZ '2026-12-16 10:11:12.123456+00' "
                    + "WHERE id = ?", withTime)).isOne();
            assertThat(db.single("SELECT to_char(closure_requested_at AT TIME ZONE 'UTC', "
                    + "'YYYY-MM-DD HH24:MI:SS.US') FROM users WHERE id = ?", String.class, withTime))
                    .isEqualTo("2026-12-16 10:11:12.123456");

            // The state check itself still refuses an unknown state.
            failure(() -> db.update("UPDATE users SET account_state = 'DELETED' WHERE id = ?", active), "23514",
                    "ck_users_account_state");
        }
    }

    // ---- helpers ----

    private static String columnNullable(TestDatabase db) throws SQLException {
        return db.single("SELECT is_nullable FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = 'users' AND column_name = 'closure_requested_at'", String.class, db.schema());
    }

    private static String definition(TestDatabase db, String constraint) throws SQLException {
        return db.single("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = ? AND conrelid = ?::regclass",
                String.class, constraint, db.schema() + ".users");
    }

    private static List<String> tables(TestDatabase db) throws SQLException {
        // Ticket 49's changeset 049 follows 046 in the file and adds its two tables; "no new table" is about 046 only.
        return db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name NOT IN ('most_sold_runs', 'most_sold_products') ORDER BY 1",
                r -> r.getString(1), db.schema());
    }

    /** Every row of the tables 046 must not change; the users rows are compared without the new columns (Ticket 47 adds {@code closed_at}). */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_reviews", "order_assignments",
                "order_status_changes", "outbox_events", "cod_collections", "refund_requests", "order_revisions",
                "order_revision_lines", "store_settings", "user_roles", "products", "product_categories",
                "cart_lines")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r ORDER BY 1", r -> table + "|" + r.getString(1)));
        }
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text FROM users r ORDER BY 1",
                r -> "users|" + r.getString(1)));
        return rows;
    }

    private static void insertCollection(TestDatabase db, String order) throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("amount", "117.25");
        values.put("collected_at", "now() - interval '1 minute'");
        values.put("order_version", "4");
        values.put("recorded_at", "now()");
        db.update("INSERT INTO cod_collections (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
    }

    private static void insertRefund(TestDatabase db, String order) throws SQLException {
        db.update("INSERT INTO refund_requests (id, order_id, source, state, requested_amount, customer_reason, "
                + "requested_at, order_version) VALUES ('" + UUID.randomUUID() + "', " + order
                + ", 'CUSTOMER', 'PENDING_REVIEW', 117.25, 'Synthetic reason', now(), 5)");
    }

    /** An account Order moved by SQL into {@code status} with the status rows earlier changesets would have written. */
    private static String orderIn(TestDatabase db, UUID customer, UUID person, String status) throws SQLException {
        String order = insertOrder(db, customer, "PLACED");
        insertLine(db, order);
        if (status.equals("PLACED")) return order;
        if (status.equals("CANCELLED")) {
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + order);
            insertChange(db, order, 1, "PLACED", "CANCELLED", "NULL");
            return order;
        }
        db.update("UPDATE orders SET status = 'CONFIRMED', version = 1 WHERE id = " + order);
        insertChange(db, order, 1, "PLACED", "CONFIRMED", "NULL");
        if (status.equals("CONFIRMED")) return order;
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 WHERE id = "
                + order, person);
        insertChange(db, order, 2, "CONFIRMED", "READY_FOR_DELIVERY", "NULL");
        db.update("INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + person
                + "', 2, NULL, now(), 'synthetic-request')");
        if (status.equals("READY_FOR_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', version = 3, dispatched_contents_revision = 1, "
                + "dispatched_at = now() WHERE id = " + order);
        insertChange(db, order, 3, "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "NULL");
        if (status.equals("OUT_FOR_DELIVERY")) return order;
        if (status.equals("DELIVERED")) {
            db.update("UPDATE orders SET status = 'DELIVERED', version = 4 WHERE id = " + order);
            insertChange(db, order, 4, "OUT_FOR_DELIVERY", "DELIVERED", "NULL");
            return order;
        }
        db.update("UPDATE orders SET status = 'FAILED_DELIVERY', version = 4 WHERE id = " + order);
        insertChange(db, order, 4, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'Synthetic note'");
        if (status.equals("FAILED_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'RETURNED', version = 5 WHERE id = " + order);
        insertChange(db, order, 5, "FAILED_DELIVERY", "RETURNED", "NULL");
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
        if (user == null) insertLine(db, id);
        return id;
    }

    /** Line 1 of the Order: quantity 2 at 50.00. */
    private static void insertLine(TestDatabase db, String order) throws SQLException {
        if (db.single("SELECT count(*) FROM order_lines WHERE order_id = " + order, Long.class) > 0) return;
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", 1, 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, '1 piece', "
                + "false, 2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertChange(TestDatabase db, String order, long version, String from, String to, String note)
            throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '"
                + to + "', " + version + ", NULL, now(), 'synthetic-request', " + note + ")");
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

    /** How far {@link #migrate} applies the changelog. */
    private enum Stop { BEFORE_046, THROUGH_046, HEAD }

    /**
     * {@code BEFORE_046} stops just before 046 by its own id and returns the id of the changeset before it (found in
     * the changelog, so a changeset another ticket merges ahead of 046 needs no edit here); {@code THROUGH_046}
     * (Ticket 47: the upgrade case keeps its 046 intent now that 047 changes the state check and the users row) applies
     * exactly through 046 and returns its id; {@code HEAD} applies the whole changelog and returns {@code null}.
     */
    private static String migrate(TestDatabase db, Stop stop) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                if (stop != Stop.HEAD) {
                    var changes = migrations.getDatabaseChangeLog().getChangeSets();
                    int index = 0;
                    while (index < changes.size() && !changes.get(index).getId().equals(CHANGESET)) index++;
                    assertThat(index).as("changeset %s exists", CHANGESET).isLessThan(changes.size());
                    if (stop == Stop.THROUGH_046) {
                        // A count update applies the next N changesets not yet run, so the already-applied ones are
                        // subtracted: otherwise a call after BEFORE_046 would run 046 and everything after it.
                        int applied = changes.size() - migrations.listUnrunChangeSets(new Contexts(), new LabelExpression()).size();
                        migrations.update(index + 1 - applied, new Contexts(), new LabelExpression());
                        return changes.get(index).getId();
                    }
                    migrations.update(index, new Contexts(), new LabelExpression());
                    return changes.get(index - 1).getId();
                }
                migrations.update(new Contexts(), new LabelExpression());
                return null;
            }
        }
    }
}
