package bd.mediwish.user;

import bd.mediwish.closure.ClosureSweep;
import bd.mediwish.testsupport.TestApplication;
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
 * Ticket 47 IT-47-08 (migration, no cross-story tag): changeset {@code 047-account-closed}.
 *
 * <ul>
 * <li><b>a</b> The changelog installs on an empty schema through {@code 047-account-closed}, which is applied once by
 * id, and a rerun is a no-op.</li>
 * <li><b>b</b> An upgrade from the changeset that precedes 047 (found by id, the state after
 * {@code 046-account-closure-requested-at}; the test asserts 046 is applied and 047 is not) over ACTIVE Customers and
 * staff, Orders in every status, refund requests, collections, a cart, addresses, a route-closing account (request
 * time set) and an SQL-closing account (request time null), each with and without open work: the migration changes
 * <i>no row</i> (every compared table is equal apart from the new {@code users.closed_at}, which is null everywhere),
 * adds no table, and keeps every closing account closing.</li>
 * <li><b>c</b> The constraints are probed by name on the installed schema: {@code ck_users_account_state} accepts
 * {@code CLOSED} and still refuses an unknown state; {@code ck_users_closed_at} refuses {@code closed_at} on an ACTIVE
 * and on a {@code CLOSURE_REQUESTED} row and refuses a {@code CLOSED} row without it; {@code ck_users_mobile_present}
 * refuses a null mobile on a non-{@code CLOSED} row; {@code ck_users_closed_profile} refuses a {@code CLOSED} row
 * for <i>each</i> of its fields (mobile, email, full name, date of birth, a password hash other than {@code '!closed'}),
 * one probe per field; {@code users.mobile} is nullable; {@code ix_users_closing} exists and is partial on
 * {@code account_state = 'CLOSURE_REQUESTED'}. Each refusal is SQLSTATE 23514 naming the constraint.</li>
 * <li><b>d</b> The first {@code ClosureSweep.runOnce()} after the upgrade completes both zero-count closing accounts
 * (the one with a request time and the one without) with the completion effects, and leaves both accounts with open
 * work waiting and byte-for-byte unchanged. <i>How rows that predate 047 meet the real sweep</i> (decision of this
 * test): the database is migrated by Liquibase to the state before 047, the 046-era rows are inserted by SQL, and then
 * the application is started on that database (as {@code ProfileMigrationIT} does), so the application's own Liquibase
 * run applies 047 and the sweep bean runs over rows created before 047 existed, with no simulation.</li>
 * <li><b>e</b> A second pass changes nothing (every users row, the audit rows and the sessions are equal).</li>
 * <li><b>f</b> Pins widened by this ticket (documented here, edited in the pin classes themselves): the changelog-tail
 * pins ({@code CodCollectionMigrationIT}, {@code RefundMigrationIT}, {@code RefundRecordMigrationIT},
 * {@code AccountClosureMigrationIT}) gain {@code 047-account-closed}; the {@code users}-row snapshot classes (20) drop
 * only {@code closed_at} from their comparison; the Ticket 46 upgrade case in {@code AccountClosureMigrationIT} stops
 * through 046.</li>
 * </ul>
 * Fails until {@code 047-account-closed} and {@code bd.mediwish.closure.ClosureSweep} exist.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-47-08 account closed migration")
class AccountClosureCompletionMigrationIT {
    private static final String CHANGESET = "047-account-closed";
    private static final String PREVIOUS = "046-account-closure-requested-at";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");
    private static final String CLOSED_PASSWORD = "!closed";

    // IT-47-08 a
    @Test
    @DisplayName("IT-47-08 a the changelog installs on an empty schema through 047 once and a rerun is a no-op")
    void theChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT data_type FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'users' AND column_name = 'closed_at'", String.class, db.schema()))
                    .isEqualTo("timestamp with time zone");
            assertThat(columnNullable(db, "closed_at")).isEqualTo("YES");

            UUID customer = user(db, "01700000001", "CUSTOMER");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            var before = usersSnapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(usersSnapshot(db)).isEqualTo(before);
            assertThat(db.single("SELECT closed_at IS NULL FROM users WHERE id = ?", Boolean.class, customer)).isTrue();
        }
    }

    // IT-47-08 b
    @Test
    @DisplayName("IT-47-08 b an upgrade changes no row, adds only a null closed_at and no table, and keeps closing accounts closing")
    void upgradeChangesNoRow() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, PREVIOUS))
                    .as("046 is applied").isOne();
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET))
                    .as("047 is not applied yet").isZero();
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'users' AND column_name = 'closed_at'", Long.class, db.schema())).isZero();
            var seed = seed(db);
            var tables = tables(db);
            String stateCheck = definition(db, "ck_users_account_state");
            long users = db.single("SELECT count(*) FROM users", Long.class);
            var before = snapshot(db);

            migrate(db, false);

            assertThat(snapshot(db)).as("no row changed (the users rows are compared without closed_at)").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM users", Long.class)).isEqualTo(users);
            assertThat(db.single("SELECT count(*) FROM users WHERE closed_at IS NOT NULL", Long.class))
                    .as("closed_at is null everywhere").isZero();
            assertThat(db.single("SELECT count(*) FROM users WHERE account_state = 'CLOSED'", Long.class)).isZero();
            for (UUID closing : seed.closing()) {
                assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, closing))
                        .as("still closing").isEqualTo("CLOSURE_REQUESTED");
            }
            assertThat(db.single("SELECT closure_requested_at IS NULL FROM users WHERE id = ?", Boolean.class,
                    seed.sqlZero())).as("no request time is invented for the SQL-closing account").isTrue();
            assertThat(db.single("SELECT closure_requested_at IS NOT NULL FROM users WHERE id = ?", Boolean.class,
                    seed.routeZero())).isTrue();
            assertThat(tables(db)).as("no new table").isEqualTo(tables);
            assertThat(definition(db, "ck_users_account_state")).as("the state check now also lists CLOSED")
                    .isNotEqualTo(stateCheck).contains("CLOSED").contains("ACTIVE").contains("CLOSURE_REQUESTED");
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isGreaterThan(STATUSES.size());
        }
    }

    // IT-47-08 c
    @Test
    @DisplayName("IT-47-08 c the constraints, the nullable mobile and the partial index are probed by name")
    void theConstraintsAreProbedByName() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(columnNullable(db, "mobile")).as("users.mobile is nullable").isEqualTo("YES");
            UUID active = user(db, "01700000001", "CUSTOMER");
            UUID closing = user(db, "01700000002", "CUSTOMER");
            assertThat(db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED', closure_requested_at = now() "
                    + "WHERE id = ?", closing)).isOne();

            // ck_users_account_state: CLOSED is accepted (a complete CLOSED row), an unknown state is refused.
            UUID closed = closedRow(db);
            assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, closed))
                    .isEqualTo("CLOSED");
            failure(() -> db.update("UPDATE users SET account_state = 'DELETED' WHERE id = ?", active), "23514",
                    "ck_users_account_state");

            // ck_users_closed_at: set exactly for CLOSED.
            failure(() -> db.update("UPDATE users SET closed_at = now() WHERE id = ?", active), "23514",
                    "ck_users_closed_at");
            failure(() -> db.update("UPDATE users SET closed_at = now() WHERE id = ?", closing), "23514",
                    "ck_users_closed_at");
            failure(() -> db.update("UPDATE users SET closed_at = NULL WHERE id = ?", closed), "23514",
                    "ck_users_closed_at");

            // ck_users_mobile_present: only a CLOSED row may have no mobile.
            failure(() -> db.update("UPDATE users SET mobile = NULL WHERE id = ?", active), "23514",
                    "ck_users_mobile_present");
            failure(() -> db.update("UPDATE users SET mobile = NULL WHERE id = ?", closing), "23514",
                    "ck_users_mobile_present");
            failure(() -> db.update("INSERT INTO users(id, username, password_hash, created_at) "
                    + "VALUES (?, ?, 'synthetic-verifier', now())", UUID.randomUUID(), "migration_" + UUID.randomUUID()),
                    "23514", "ck_users_mobile_present");

            // ck_users_closed_profile: one probe per field of a CLOSED row.
            failure(() -> db.update("UPDATE users SET mobile = '01700000077' WHERE id = ?", closed), "23514",
                    "ck_users_closed_profile");
            failure(() -> db.update("UPDATE users SET email = 'closed.probe@example.test' WHERE id = ?", closed),
                    "23514", "ck_users_closed_profile");
            failure(() -> db.update("UPDATE users SET full_name = 'Synthetic Name' WHERE id = ?", closed), "23514",
                    "ck_users_closed_profile");
            failure(() -> db.update("UPDATE users SET date_of_birth = DATE '1990-05-17' WHERE id = ?", closed), "23514",
                    "ck_users_closed_profile");
            failure(() -> db.update("UPDATE users SET password_hash = 'synthetic-verifier' WHERE id = ?", closed),
                    "23514", "ck_users_closed_profile");
            assertThat(db.single("SELECT password_hash FROM users WHERE id = ?", String.class, closed))
                    .as("the refused probes changed nothing").isEqualTo(CLOSED_PASSWORD);

            // ix_users_closing: a partial index on the waiting accounts.
            String index = db.single("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND tablename = 'users' "
                    + "AND indexname = 'ix_users_closing'", String.class, db.schema());
            assertThat(index).as("ix_users_closing exists").isNotNull().contains("(id)").contains("WHERE")
                    .contains("account_state").contains("CLOSURE_REQUESTED");
        }
    }

    // IT-47-08 d and e
    @Test
    @DisplayName("IT-47-08 d e the first pass after the upgrade completes both zero-count closing accounts, and a second pass changes nothing")
    void theFirstPassAfterTheUpgradeCompletesTheZeroCountClosingAccounts() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            var seed = seed(db);
            var kept = new ArrayList<String>();
            for (UUID open : seed.open()) kept.add(accountRows(db, open));
            var orders = new ArrayList<String>();
            for (UUID zero : seed.zero()) orders.add(orderRows(db, zero));

            // The application's own Liquibase run applies 047 on this database; the sweep then meets 046-era rows.
            try (var app = TestApplication.start(db.applicationProperties())) {
                assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET))
                        .as("the application applied 047").isOne();
                assertThat(db.single("SELECT count(*) FROM users WHERE closed_at IS NOT NULL", Long.class)).isZero();
                var sweep = app.bean(ClosureSweep.class);
                sweep.runOnce();

                for (UUID id : seed.zero()) {
                    assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, id))
                            .as("completed: %s", id).isEqualTo("CLOSED");
                    assertThat(db.single("SELECT closed_at IS NOT NULL FROM users WHERE id = ?", Boolean.class, id))
                            .isTrue();
                    assertThat(db.single("SELECT mobile IS NULL AND email IS NULL AND full_name IS NULL "
                            + "AND date_of_birth IS NULL FROM users WHERE id = ?", Boolean.class, id))
                            .as("personal data removed").isTrue();
                    assertThat(db.single("SELECT username FROM users WHERE id = ?", String.class, id))
                            .isEqualTo("closed:" + id.toString().replace("-", ""));
                    assertThat(db.single("SELECT password_hash FROM users WHERE id = ?", String.class, id))
                            .isEqualTo(CLOSED_PASSWORD);
                    for (String table : List.of("saved_addresses", "saved_address_changes",
                            "current_password_attempt_limits", "cart_lines", "cart_merges")) {
                        assertThat(db.single("SELECT count(*) FROM " + table + " WHERE user_id = ?", Long.class, id))
                                .as(table).isZero();
                    }
                    assertThat(db.single("SELECT count(*) FROM user_sessions WHERE user_id = ? AND (revoked_at IS NULL "
                            + "OR revoked_reason <> 'account-closed')", Long.class, id)).as("sessions revoked").isZero();
                    assertThat(db.single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                            + "AND event_type = 'ACCOUNT_CLOSED' AND session_id IS NULL", Long.class, id))
                            .as("one ACCOUNT_CLOSED audit row").isOne();
                }
                assertThat(db.single("SELECT closure_requested_at IS NOT NULL FROM users WHERE id = ?", Boolean.class,
                        seed.routeZero())).as("the request time of the route account is kept").isTrue();
                assertThat(orders).as("every retained Order of the completed accounts is unchanged").isEqualTo(
                        seed.zero().stream().map(id -> orderRowsUnchecked(db, id)).toList());
                for (int i = 0; i < seed.open().size(); i++) {
                    UUID id = seed.open().get(i);
                    assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, id))
                            .as("waits: %s", id).isEqualTo("CLOSURE_REQUESTED");
                    assertThat(accountRows(db, id)).as("an account with open work is untouched").isEqualTo(kept.get(i));
                }

                // e: a second pass changes nothing.
                var all = everything(db);
                sweep.runOnce();
                assertThat(everything(db)).as("a rerun is a no-op").isEqualTo(all);
                for (UUID id : seed.zero()) {
                    assertThat(db.single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                            + "AND event_type = 'ACCOUNT_CLOSED'", Long.class, id)).isOne();
                }
            }
        }
    }

    // ---- fixtures ----

    /** The accounts of the 046-era population; {@code zero} accounts have nothing open, {@code open} accounts do. */
    private record Seed(UUID routeZero, UUID sqlZero, UUID routeOpen, UUID sqlOpen) {
        List<UUID> closing() { return List.of(routeZero, sqlZero, routeOpen, sqlOpen); }
        List<UUID> zero() { return List.of(routeZero, sqlZero); }
        List<UUID> open() { return List.of(routeOpen, sqlOpen); }
    }

    /**
     * ACTIVE Customers (one with Orders in every status, a collection, a refund request, a voided collection and a
     * cart), staff of every role, and four closing Customers: route-closing (request time set) and SQL-closing (time
     * null), each with nothing open (only Cancelled and settled Delivered Orders) and with open work (a Placed Order
     * and a pending refund request respectively). Each closing account has a profile, an address with a change row, an
     * attempt counter and a session.
     */
    private static Seed seed(TestDatabase db) throws SQLException {
        UUID customer = user(db, "01700000001", "CUSTOMER");
        UUID second = user(db, "01700000004", "CUSTOMER");
        UUID person = user(db, "01700000002", "DELIVERY_PERSON");
        user(db, "01700000003", "MODERATOR");
        user(db, "01700000005", "ADMIN");
        for (String status : STATUSES) orderIn(db, customer, person, status);
        insertOrder(db, null, "PLACED");                                             // a guest Order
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
                category, "Closure completion migration " + category);
        db.update("INSERT INTO products(id,kind,name,generic_name,dosage_form,sale_unit,category_id,created_at,"
                + "updated_at) VALUES(?,'MEDICINE','Synthetic product','Synthetic generic','Tablet','Strip',?,"
                + "now(),now())", product, category);
        db.update("INSERT INTO cart_lines(user_id,product_id,quantity,position,seen_price,created_at,updated_at) "
                + "VALUES(?,?,2,1,CAST('50.00' AS numeric),now(),now())", second, product);

        UUID routeZero = closing(db, "01700000011", true, product);
        UUID sqlZero = closing(db, "01700000012", false, product);
        UUID routeOpen = closing(db, "01700000013", true, product);
        UUID sqlOpen = closing(db, "01700000014", false, product);
        for (UUID zero : List.of(routeZero, sqlZero)) {
            orderIn(db, zero, person, "CANCELLED");
            String settled = orderIn(db, zero, person, "DELIVERED");
            insertCollection(db, settled);
        }
        orderIn(db, routeOpen, person, "PLACED");
        String requested = orderIn(db, sqlOpen, person, "DELIVERED");
        insertCollection(db, requested);
        insertRefund(db, requested);
        return new Seed(routeZero, sqlZero, routeOpen, sqlOpen);
    }

    /** A closing Customer with a full profile, an address and its change row, an attempt counter, a cart merge and a session. */
    private static UUID closing(TestDatabase db, String mobile, boolean withTime, UUID product) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, email, full_name, date_of_birth, password_hash, "
                + "created_at, account_state, closure_requested_at) VALUES (?, ?, ?, ?, 'Synthetic Name', "
                + "DATE '1990-05-17', 'synthetic-verifier', now(), 'CLOSURE_REQUESTED', "
                + (withTime ? "now()" : "NULL") + ") RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'CUSTOMER' FROM u",
                id, "migration_" + id, mobile, "k47." + id.toString().substring(0, 8) + "@example.test");
        db.update("INSERT INTO saved_addresses(user_id, id, label, recipient_name, mobile, address_line, city, "
                + "is_default, version, created_at, updated_at) VALUES (?, ?, 'Home', 'Synthetic Recipient', "
                + "'01700000009', 'House 1', 'City', true, 0, now(), now())", id, UUID.randomUUID());
        db.update("INSERT INTO saved_address_changes(id, user_id, changed_at) VALUES (?, ?, now())",
                UUID.randomUUID(), id);
        db.update("INSERT INTO current_password_attempt_limits(user_id, window_started_at, attempts) "
                + "VALUES (?, now(), 1)", id);
        db.update("INSERT INTO cart_lines(user_id,product_id,quantity,position,seen_price,created_at,updated_at) "
                + "VALUES(?,?,1,1,CAST('50.00' AS numeric),now(),now())", id, product);
        db.update("INSERT INTO cart_merges(user_id, merge_id, outcome, applied_at) "
                + "VALUES (?, ?, CAST('{}' AS jsonb), now())", id, UUID.randomUUID());
        db.update("INSERT INTO user_sessions(id,user_id,created_at,expires_at,last_used_at) "
                + "VALUES(?, ?, now(), now() + interval '30 days', now())", UUID.randomUUID(), id);
        return id;
    }

    /** A complete {@code CLOSED} row (what completion leaves), inserted on the installed schema. */
    private static UUID closedRow(TestDatabase db) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, email, full_name, date_of_birth, password_hash, "
                + "created_at, account_state, closure_requested_at, closed_at) VALUES (?, ?, NULL, NULL, NULL, NULL, "
                + "'" + CLOSED_PASSWORD + "', now(), 'CLOSED', now(), now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'CUSTOMER' FROM u",
                id, "closed:" + id.toString().replace("-", ""));
        return id;
    }

    // ---- reads ----

    private static String columnNullable(TestDatabase db, String column) throws SQLException {
        return db.single("SELECT is_nullable FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = 'users' AND column_name = ?", String.class, db.schema(), column);
    }

    private static String definition(TestDatabase db, String constraint) throws SQLException {
        return db.single("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = ? AND conrelid = ?::regclass",
                String.class, constraint, db.schema() + ".users");
    }

    private static List<String> tables(TestDatabase db) throws SQLException {
        // Ticket 49's changesets run after 047 in the full changelog and add the Most Sold tables, so they are not "new" here.
        return db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name NOT LIKE 'most\\_sold\\_%' ORDER BY 1", r -> r.getString(1), db.schema());
    }

    /** The users rows without {@code closed_at}, which 047 adds. */
    private static List<String> usersSnapshot(TestDatabase db) throws SQLException {
        return db.query("SELECT (to_jsonb(r) - 'closed_at')::text FROM users r ORDER BY 1",
                r -> "users|" + r.getString(1));
    }

    /** Every row of the tables 047 must not change; the users rows are compared without {@code closed_at}. */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_reviews", "order_assignments",
                "order_status_changes", "outbox_events", "cod_collections", "refund_requests", "order_revisions",
                "order_revision_lines", "store_settings", "user_roles", "user_sessions", "products", "product_categories",
                "cart_lines", "saved_addresses", "saved_address_changes", "current_password_attempt_limits",
                "security_audit_events")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r ORDER BY 1", r -> table + "|" + r.getString(1)));
        }
        rows.addAll(usersSnapshot(db));
        return rows;
    }

    /** The users row, address, change, attempt, cart and session rows of one account, as text. */
    private static String accountRows(TestDatabase db, UUID id) throws SQLException {
        var rows = new ArrayList<String>();
        rows.addAll(db.query("SELECT (to_jsonb(r) - 'closed_at')::text FROM users r WHERE id = ?",
                r -> r.getString(1), id));   // compared across the upgrade, so without the new closed_at
        for (String table : List.of("saved_addresses", "saved_address_changes", "current_password_attempt_limits",
                "cart_lines", "user_sessions", "user_roles")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r WHERE user_id = ? ORDER BY 1",
                    r -> table + "|" + r.getString(1), id));
        }
        rows.addAll(db.query("SELECT r::text FROM security_audit_events r WHERE subject_user_id = ? ORDER BY 1",
                r -> "audit|" + r.getString(1), id));
        return String.join("\n", rows);
    }

    /** The Orders of one account with their lines, collections and refund requests, as text. */
    private static String orderRows(TestDatabase db, UUID id) throws SQLException {
        var rows = new ArrayList<String>();
        rows.addAll(db.query("SELECT r::text FROM orders r WHERE customer_user_id = ? ORDER BY 1",
                r -> "orders|" + r.getString(1), id));
        for (String table : List.of("order_lines", "order_status_changes", "cod_collections", "refund_requests")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r WHERE order_id IN (SELECT id FROM orders "
                    + "WHERE customer_user_id = ?) ORDER BY 1", r -> table + "|" + r.getString(1), id));
        }
        return String.join("\n", rows);
    }

    private static String orderRowsUnchecked(TestDatabase db, UUID id) {
        try {
            return orderRows(db, id);
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Every users row, audit row and session row, for the rerun comparison. */
    private static List<String> everything(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("users", "security_audit_events", "user_sessions", "saved_addresses",
                "cart_lines", "orders")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r ORDER BY 1", r -> table + "|" + r.getString(1)));
        }
        return rows;
    }

    // ---- 046-era rows (copied from AccountClosureMigrationIT: its helpers are private) ----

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

    /**
     * {@code beforeChangeset} applies the changelog up to, not including, {@code 047-account-closed} (found by its id,
     * so a changeset another ticket merges later needs no edit here); otherwise the whole changelog is applied.
     */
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
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else {
                    migrations.update(new Contexts(), new LabelExpression());
                }
            }
        }
    }
}
