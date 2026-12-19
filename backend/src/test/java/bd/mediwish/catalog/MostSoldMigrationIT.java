package bd.mediwish.catalog;

import bd.mediwish.order.MostSoldJob;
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
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.W_END;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 49 E2E-49-21 (migration and data integrity; D1, D2, D8): changeset {@code 049-most-sold} on an empty schema
 * (the run row present and all null, the stored list empty, applied once by id, a rerun a no-op) and as an upgrade from
 * the changeset that precedes it (found by id in the changelog, as {@code AccountClosureMigrationIT} does) over
 * SQL-inserted Delivered Orders, lines and collections: every old row unchanged, the application's own start applies
 * 049, and the first run computes the hand-counted ranking from the historical rows. The CHECKs refuse
 * {@code id <> 1}, a partly null run row, {@code window_start >= window_end} and {@code units <= 0}; the stored list's
 * key is its Product id. The class owns its schemas, so no other class's list is touched. Fails until the changeset
 * exists.
 */
@Tag("integration") @Tag("migration")
@DisplayName("E2E-49-21 Most Sold migration and integrity")
class MostSoldMigrationIT {
    private static final String CHANGESET = "049-most-sold";

    // E2E-49-21a: empty schema
    @Test
    @DisplayName("E2E-49-21a the changelog installs on an empty schema with an all-null run row and an empty list, once and no-op on rerun")
    void theChangelogInstallsOnAnEmptySchema() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM most_sold_runs", Long.class)).isOne();
            assertThat(db.single("SELECT id FROM most_sold_runs", Short.class)).isEqualTo((short) 1);
            assertThat(db.single("SELECT business_date IS NULL AND window_start IS NULL AND window_end IS NULL "
                    + "AND computed_at IS NULL FROM most_sold_runs", Boolean.class)).as("never calculated").isTrue();
            assertThat(db.single("SELECT count(*) FROM most_sold_products", Long.class)).isZero();

            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    // E2E-49-21b: the constraints
    @Test
    @DisplayName("E2E-49-21b the CHECKs refuse id <> 1, a partly null run row, a window that is not forward and units <= 0")
    void theConstraintsRefuseBadRows() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID product = UUID.randomUUID();

            failure(() -> db.update("INSERT INTO most_sold_runs (id) VALUES (2)"), "23514");
            failure(() -> db.update("INSERT INTO most_sold_runs (id) VALUES (1)"), "23505");
            failure(() -> db.update("UPDATE most_sold_runs SET business_date = DATE '2026-12-13' WHERE id = 1"),
                    "23514");
            failure(() -> db.update("UPDATE most_sold_runs SET business_date = DATE '2026-12-13', "
                    + "window_start = TIMESTAMPTZ '" + W_START + "', window_end = TIMESTAMPTZ '" + W_END
                    + "' WHERE id = 1"), "23514");
            failure(() -> db.update("UPDATE most_sold_runs SET business_date = DATE '2026-12-13', "
                    + "window_start = TIMESTAMPTZ '" + W_END + "', window_end = TIMESTAMPTZ '" + W_START
                    + "', computed_at = TIMESTAMPTZ '" + T0 + "' WHERE id = 1"), "23514");
            failure(() -> db.update("UPDATE most_sold_runs SET business_date = DATE '2026-12-13', "
                    + "window_start = TIMESTAMPTZ '" + W_START + "', window_end = TIMESTAMPTZ '" + W_START
                    + "', computed_at = TIMESTAMPTZ '" + T0 + "' WHERE id = 1"), "23514");
            assertThat(db.single("SELECT business_date IS NULL FROM most_sold_runs", Boolean.class))
                    .as("every refusal left the row never calculated").isTrue();

            // accepted: all four set with a forward window, then back to all null
            assertThat(db.update("UPDATE most_sold_runs SET business_date = DATE '2026-12-13', "
                    + "window_start = TIMESTAMPTZ '" + W_START + "', window_end = TIMESTAMPTZ '" + W_END
                    + "', computed_at = TIMESTAMPTZ '" + T0 + "' WHERE id = 1")).isOne();
            assertThat(db.update("UPDATE most_sold_runs SET business_date = NULL, window_start = NULL, "
                    + "window_end = NULL, computed_at = NULL WHERE id = 1")).isOne();

            failure(() -> db.update("INSERT INTO most_sold_products (product_id, units) VALUES (?, 0)", product),
                    "23514");
            failure(() -> db.update("INSERT INTO most_sold_products (product_id, units) VALUES (?, -3)", product),
                    "23514");
            assertThat(db.update("INSERT INTO most_sold_products (product_id, units) VALUES (?, 5)", product)).isOne();
            failure(() -> db.update("INSERT INTO most_sold_products (product_id, units) VALUES (?, 6)", product),
                    "23505");
            failure(() -> db.update("UPDATE most_sold_products SET units = 0 WHERE product_id = ?", product), "23514");
            assertThat(db.single("SELECT units FROM most_sold_products WHERE product_id = ?", Long.class, product))
                    .isEqualTo(5);
            assertThat(db.single("SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid "
                    + "WHERE c.oid = ?::regclass AND i.indisprimary", Long.class, db.schema() + ".most_sold_products"))
                    .as("product_id is the key").isOne();
        }
    }

    // E2E-49-21c: upgrade from the preceding changeset
    @Test
    @DisplayName("E2E-49-21c an upgrade keeps every row, adds two tables, and the first run counts the historical Orders by hand")
    void anUpgradeKeepsEveryRowAndTheFirstRunCountsHistory() throws Exception {
        try (var db = TestDatabase.create()) {
            String previous = migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .as("the last applied changeset is the one before 049").isEqualTo(previous);
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name IN ('most_sold_runs', 'most_sold_products')", Long.class, db.schema())).isZero();

            UUID customer = user(db, "01700000001", "CUSTOMER");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");
            UUID a = product(db, "Upgrade A");
            UUID b = product(db, "Upgrade B");
            Instant inside = W_START.plus(Duration.ofHours(1));
            // counted: A in three paid Delivered Orders (2 each), B in two (2 each)
            paidDelivered(db, customer, person, inside, a);
            paidDelivered(db, customer, person, W_END.minus(Duration.ofHours(1)), a);
            paidDelivered(db, customer, person, inside.plus(Duration.ofDays(3)), a);
            paidDelivered(db, customer, person, inside.plus(Duration.ofDays(4)), b);
            paidDelivered(db, customer, person, inside.plus(Duration.ofDays(5)), b);
            // not counted: before the window, at its end, unpaid, voided, and a Cancelled Order
            paidDelivered(db, customer, person, W_START.minus(Duration.ofHours(1)), a);
            paidDelivered(db, customer, person, W_END, a);
            delivered(db, customer, person, inside.plus(Duration.ofDays(6)), a);
            String voided = delivered(db, customer, person, inside.plus(Duration.ofDays(7)), b);
            db.update("INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at, "
                    + "voided_at, void_reason, void_order_version, voided_by_user_id) VALUES ('" + UUID.randomUUID()
                    + "', " + voided + ", 117.25, now() - interval '1 minute', 3, now(), now(), 'Reason', 7, '"
                    + person + "')");
            cancelled(db, customer, inside.plus(Duration.ofDays(8)), b);

            var rows = snapshot(db);
            long orders = db.single("SELECT count(*) FROM orders", Long.class);
            try (var application = TestApplication.start(CatalogTestApi.applicationProperties(db.applicationProperties(),
                    3), MovableDiscountCalendar.class, ControlledNotificationProviders.class)) {
                assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET))
                        .as("the application's start applied 049").isOne();
                assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                        .isEqualTo(CHANGESET);
                assertThat(snapshot(db)).as("every old row unchanged").isEqualTo(rows);
                assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isEqualTo(orders);
                assertThat(db.single("SELECT business_date IS NULL FROM most_sold_runs", Boolean.class)).isTrue();
                assertThat(db.single("SELECT count(*) FROM most_sold_products", Long.class)).isZero();

                assertThat(application.bean(MostSoldJob.class).runIfDue(T0)).as("a never-calculated row is due").isTrue();

                assertThat(ranking(db)).as("hand-counted from the historical rows")
                        .containsOnly(Map.entry(a.toString(), 6L), Map.entry(b.toString(), 4L));
                assertThat(db.single("SELECT to_char(business_date, 'YYYY-MM-DD') FROM most_sold_runs", String.class))
                        .isEqualTo("2026-12-13");
                assertThat(db.single("SELECT window_start = TIMESTAMPTZ '" + W_START + "' AND window_end = TIMESTAMPTZ '"
                        + W_END + "' AND computed_at = TIMESTAMPTZ '" + T0 + "' FROM most_sold_runs", Boolean.class))
                        .isTrue();
            }

            // the changelog rerun is a no-op and leaves the computed rows alone
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            var stored = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(stored);
        }
    }

    // ---- helpers ----

    private static Map<String, Long> ranking(TestDatabase db) throws SQLException {
        var ranking = new LinkedHashMap<String, Long>();
        db.query("SELECT product_id::text, units FROM most_sold_products ORDER BY units DESC, product_id",
                r -> Map.entry(r.getString(1), r.getLong(2))).forEach(entry -> ranking.put(entry.getKey(), entry.getValue()));
        return ranking;
    }

    /** Every row of the tables the changeset must not change, and of its own two tables once they exist. */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_status_changes", "order_assignments",
                "cod_collections", "products", "product_categories")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r ORDER BY 1", r -> table + "|" + r.getString(1)));
        }
        return rows;
    }

    private interface Statement { void run() throws SQLException; }

    private static void failure(Statement statement, String state) {
        assertThatThrownBy(statement::run).isInstanceOf(SQLException.class)
                .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo(state));
    }

    private static UUID product(TestDatabase db, String name) throws SQLException {
        UUID category = UUID.randomUUID();
        UUID product = UUID.randomUUID();
        db.update("INSERT INTO product_categories(id,name,created_at,updated_at) VALUES(?,?,now(),now())", category,
                "Most Sold migration " + category);
        db.update("INSERT INTO products(id,kind,name,generic_name,dosage_form,sale_unit,category_id,created_at,"
                + "updated_at) VALUES(?,'MEDICINE',?,'Synthetic generic','Tablet','Strip',?,now(),now())", product,
                name, category);
        return product;
    }

    private static UUID user(TestDatabase db, String mobile, String role) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, ? FROM u", id, "migration_" + id, mobile, role);
        return id;
    }

    /** A Delivered Order placed at {@code placed} with one line of 2 packs of {@code product}, and an active collection. */
    private static void paidDelivered(TestDatabase db, UUID customer, UUID person, Instant placed, UUID product)
            throws SQLException {
        String order = delivered(db, customer, person, placed, product);
        db.update("INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at) VALUES ('"
                + UUID.randomUUID() + "', " + order + ", 117.25, now() - interval '1 minute', 4, now())");
    }

    /** A Delivered Order (no collection) moved there by SQL with the status rows earlier changesets would have written. */
    private static String delivered(TestDatabase db, UUID customer, UUID person, Instant placed, UUID product)
            throws SQLException {
        String order = insertOrder(db, customer, "PLACED", placed);
        insertLine(db, order, product);
        db.update("UPDATE orders SET status = 'CONFIRMED', version = 1 WHERE id = " + order);
        insertChange(db, order, 1, "PLACED", "CONFIRMED");
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 WHERE id = "
                + order, person);
        insertChange(db, order, 2, "CONFIRMED", "READY_FOR_DELIVERY");
        db.update("INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + person
                + "', 2, NULL, now(), 'synthetic-request')");
        db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', version = 3, dispatched_contents_revision = 1, "
                + "dispatched_at = now() WHERE id = " + order);
        insertChange(db, order, 3, "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY");
        db.update("UPDATE orders SET status = 'DELIVERED', version = 4 WHERE id = " + order);
        insertChange(db, order, 4, "OUT_FOR_DELIVERY", "DELIVERED");
        return order;
    }

    private static void cancelled(TestDatabase db, UUID customer, Instant placed, UUID product) throws SQLException {
        String order = insertOrder(db, customer, "PLACED", placed);
        insertLine(db, order, product);
        db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + order);
        insertChange(db, order, 1, "PLACED", "CANCELLED");
    }

    private static String insertOrder(TestDatabase db, UUID user, String status, Instant placed) throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        db.update("INSERT INTO orders (id, tracking_number, status, payment_method, customer_user_id, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, city, "
                + "items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) VALUES (" + id + ", "
                + tracking() + ", '" + status + "', 'COD', '" + user + "', NULL, NULL, '" + UUID.randomUUID() + "', '"
                + "f".repeat(64) + "', 'Recipient', '01700000009', 'House 1', 'City', 100.00, 0.00, 17.25, 117.25, "
                + "DATE '2020-01-15', TIMESTAMPTZ '" + placed + "')");
        return id;
    }

    /** Line 1 of the Order: quantity 2 of {@code product} at 50.00. */
    private static void insertLine(TestDatabase db, String order, UUID product) throws SQLException {
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", 1, 'PRODUCT', '" + product + "', 'Synthetic Product', NULL, '1 piece', "
                + "false, 2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertChange(TestDatabase db, String order, long version, String from, String to)
            throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '"
                + to + "', " + version + ", NULL, now(), 'synthetic-request', NULL)");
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

    /**
     * {@code beforeChangeset} stops just before 049 by its own id and returns the id of the changeset before it (found
     * in the changelog, so a changeset another ticket merges ahead of 049 needs no edit here); otherwise the whole
     * changelog is applied and {@code null} is returned.
     */
    private static String migrate(TestDatabase db, boolean beforeChangeset) throws Exception {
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
                    return changes.get(index - 1).getId();
                }
                migrations.update(new Contexts(), new LabelExpression());
                return null;
            }
        }
    }
}
