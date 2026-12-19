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
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 25 IT-9: changeset 025 on an empty schema, as an upgrade with data, every CHECK and unique index, and a no-op rerun. */
@Tag("integration") @Tag("migration")
class OrderMigrationIT {
    private static final String CHANGESET = "025-orders";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";

    // IT-9
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id=?", Long.class, CHANGESET)).isOne();
            for (String table : List.of("orders", "order_lines", "outbox_events"))
                assertThat(db.single("SELECT count(*) FROM " + table, Long.class)).as(table).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            insertOrder(db, account(user(db, "01700000001")));
            var before = rows(db, "orders");
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(rows(db, "orders")).isEqualTo(before);
        }
    }

    @Test
    void upgradeFromImmediatelyBefore025PreservesEveryExistingFixtureRow() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id=?", Long.class, CHANGESET)).isZero();
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema=? AND table_name "
                    + "IN ('orders','order_lines','outbox_events')", Long.class, db.schema())).isZero();
            UUID user = user(db, "01700000001");
            db.update("INSERT INTO saved_addresses(user_id,id,label,recipient_name,mobile,address_line,city,is_default,version,"
                    + "created_at,updated_at) VALUES(?,?,'Home','Recipient','01700000002','House 1','City',true,0,now(),now())",
                    user, UUID.randomUUID());
            var tables = List.of("users", "user_roles", "saved_addresses");
            var before = new HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));
            migrate(db, false);
            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isZero();
        }
    }

    @Test
    void constraintsBoundEveryOrderLineAndOutboxShape() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID user = user(db, "01700000001");
            var account = account(user);
            var guest = guest();
            insertOrder(db, account);
            insertOrder(db, guest);

            check(db, with(account, Map.of("tracking_number", "'MW-ABCD-EFGI'")), "ck_orders_tracking");   // I is excluded
            check(db, with(account, Map.of("tracking_number", "'mw-abcd-efgh'")), "ck_orders_tracking");
            check(db, with(account, Map.of("status", "'SHIPPED'")), "ck_orders_status");
            check(db, with(account, Map.of("payment_method", "'CARD'")), "ck_orders_payment");
            check(db, with(account, Map.of("recipient_name", "' '")), "ck_orders_recipient");
            check(db, with(account, Map.of("mobile", "'0170000000'")), "ck_orders_mobile");
            check(db, with(account, Map.of("address_line", "' '")), "ck_orders_address");
            check(db, with(account, Map.of("city", "' '")), "ck_orders_city");
            check(db, with(account, Map.of("items_total", "0.00", "original_total", "17.25")), "ck_orders_items");
            check(db, with(account, Map.of("saving_total", "-0.01")), "ck_orders_saving");
            check(db, with(account, Map.of("delivery_fee", "-0.01", "original_total", "99.99")), "ck_orders_fee");
            check(db, with(account, Map.of("original_total", "117.26")), "ck_orders_total");
            // The actor shapes: exactly one owner, and a guest always has an Argon2id verifier.
            check(db, with(guest, Map.of("guest_password_verifier", "NULL")), "ck_orders_actor");
            check(db, with(guest, Map.of("guest_password_verifier", "'{noop}synthetic'")), "ck_orders_actor");
            check(db, with(account, Map.of("guest_binding_hash", "'" + "b".repeat(64) + "'")), "ck_orders_actor");
            check(db, with(account, Map.of("guest_password_verifier", VERIFIER)), "ck_orders_actor");
            check(db, with(guest, Map.of("customer_user_id", "'" + user + "'")), "ck_orders_actor");
            check(db, with(account, Map.of("customer_user_id", "NULL")), "ck_orders_actor");

            unique(db, with(account, Map.of("tracking_number", account.get("tracking_number"))), "uk_orders_tracking");
            unique(db, with(account, Map.of("placement_id", account.get("placement_id"))), "uk_orders_account_placement");
            unique(db, with(guest, Map.of("placement_id", guest.get("placement_id"))), "uk_orders_guest_placement");
            // The same placement id in another scope is its own placement.
            insertOrder(db, with(account, Map.of("customer_user_id", "'" + user(db, "01700000003") + "'",
                    "placement_id", account.get("placement_id"))));
            insertOrder(db, with(guest, Map.of("guest_binding_hash", "'" + "c".repeat(64) + "'",
                    "placement_id", guest.get("placement_id"))));
            insertOrder(db, with(guest, Map.of("placement_id", account.get("placement_id"))));

            String order = account.get("id");
            var line = line(order, 1);
            insert(db, "order_lines", line);
            insert(db, "order_lines", with(line(order, 2), Map.of("mrp", "NULL", "generic_name", "NULL",
                    "discount_id", "NULL", "discount_target_type", "NULL", "discount_kind", "NULL", "discount_value", "NULL",
                    "unit_price", "10.00", "unit_saving", "0.00", "line_total", "20.00")));
            for (String number : List.of("0", "51")) checkLine(db, line(order, number), "ck_order_lines_number");
            checkLine(db, with(line(order, 3), Map.of("item_type", "'SERVICE'")), "ck_order_lines_item_type");
            checkLine(db, with(line(order, 3), Map.of("quantity", "0", "line_total", "0.00")), "ck_order_lines_quantity");
            checkLine(db, with(line(order, 3), Map.of("quantity", "100", "line_total", "900.00")), "ck_order_lines_quantity");
            // No consistent row has a zero selling price; PostgreSQL checks CHECKs in name order, so selling precedes unit.
            checkLine(db, with(line(order, 3), Map.of("selling_price", "0.00")), "ck_order_lines_selling");
            checkLine(db, with(line(order, 3), Map.of("unit_price", "0.00", "unit_saving", "10.00", "line_total", "0.00")), "ck_order_lines_price");
            checkLine(db, with(line(order, 3), Map.of("unit_saving", "-1.00", "unit_price", "11.00", "line_total", "22.00")), "ck_order_lines_saving");
            checkLine(db, with(line(order, 3), Map.of("unit_saving", "2.00")), "ck_order_lines_unit");
            checkLine(db, with(line(order, 3), Map.of("line_total", "18.01")), "ck_order_lines_total");
            for (String column : List.of("discount_id", "discount_target_type", "discount_kind", "discount_value"))
                checkLine(db, with(line(order, 3), Map.of(column, "NULL")), "ck_order_lines_discount");
            failure(db, "order_lines", line(order, 1), "23505", "pk_order_lines");
            failure(db, "order_lines", with(line(order, 3), Map.of("item_id", line.get("item_id"))), "23505", "uk_order_lines_item");

            insert(db, "outbox_events", outbox(order, "'ORDER_PLACED'"));
            failure(db, "outbox_events", outbox(guest.get("id"), "'ORDER_SHIPPED'"), "23514", "ck_outbox_events_type");
            failure(db, "outbox_events", outbox(order, "'ORDER_PLACED'"), "23505", "uk_outbox_events_order");
            failure(db, "outbox_events", outbox("'" + UUID.randomUUID() + "'", "'ORDER_PLACED'"), "23503", "outbox_events_order_id_fkey");
        }
    }

    private static Map<String, String> account(UUID user) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("tracking_number", tracking());
        row.put("status", "'PLACED'");
        row.put("payment_method", "'COD'");
        row.put("customer_user_id", "'" + user + "'");
        row.put("guest_binding_hash", "NULL");
        row.put("guest_password_verifier", "NULL");
        row.put("placement_id", "'" + UUID.randomUUID() + "'");
        row.put("request_fingerprint", "'" + "f".repeat(64) + "'");
        row.put("recipient_name", "'Recipient'");
        row.put("mobile", "'01700000009'");
        row.put("address_line", "'House 1'");
        row.put("city", "'City'");
        row.put("items_total", "100.00");
        row.put("saving_total", "0.00");
        row.put("delivery_fee", "17.25");
        row.put("original_total", "117.25");
        row.put("priced_on", "DATE '2020-01-15'");
        row.put("placed_at", "now()");
        return row;
    }

    private static Map<String, String> guest() {
        var row = account(UUID.randomUUID());
        row.put("customer_user_id", "NULL");
        row.put("guest_binding_hash", "'" + "a".repeat(64) + "'");
        row.put("guest_password_verifier", VERIFIER);
        return row;
    }

    private static Map<String, String> line(String order, Object number) {
        var row = new LinkedHashMap<String, String>();
        row.put("order_id", order);
        row.put("line_number", number.toString());
        row.put("item_type", "'PRODUCT'");
        row.put("item_id", "'" + UUID.randomUUID() + "'");
        row.put("name", "'Synthetic Product'");
        row.put("generic_name", "'Synthetic generic'");
        row.put("sale_unit", "'1 piece'");
        row.put("require_validation", "false");
        row.put("quantity", "2");
        row.put("selling_price", "10.00");
        row.put("mrp", "12.00");
        row.put("unit_price", "9.00");
        row.put("unit_saving", "1.00");
        row.put("discount_id", "'" + UUID.randomUUID() + "'");
        row.put("discount_target_type", "'PRODUCT'");
        row.put("discount_kind", "'PERCENTAGE'");
        row.put("discount_value", "10.00");
        row.put("line_total", "18.00");
        return row;
    }

    private static Map<String, String> outbox(String order, String type) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("event_type", type);
        row.put("order_id", order);
        row.put("created_at", "now()");
        return row;
    }

    /** A copy with changes and a fresh id, Tracking Number and placement id, so only the changed values can fail. */
    private static Map<String, String> with(Map<String, String> base, Map<String, String> changes) {
        var row = new LinkedHashMap<>(base);
        if (base.containsKey("tracking_number")) {
            row.put("id", "'" + UUID.randomUUID() + "'");
            row.put("tracking_number", tracking());
            row.put("placement_id", "'" + UUID.randomUUID() + "'");
        }
        row.putAll(changes);
        return row;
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

    private static void insertOrder(TestDatabase db, Map<String, String> row) throws SQLException {
        insert(db, "orders", row);
    }

    private static void insert(TestDatabase db, String table, Map<String, String> row) throws SQLException {
        db.update("INSERT INTO " + table + "(" + String.join(",", row.keySet()) + ") VALUES("
                + String.join(",", row.values()) + ")");
    }

    private static void check(TestDatabase db, Map<String, String> row, String constraint) {
        failure(db, "orders", row, "23514", constraint);
    }

    private static void checkLine(TestDatabase db, Map<String, String> row, String constraint) {
        failure(db, "order_lines", row, "23514", constraint);
    }

    private static void unique(TestDatabase db, Map<String, String> row, String constraint) {
        failure(db, "orders", row, "23505", constraint);
    }

    private static void failure(TestDatabase db, String table, Map<String, String> row, String state, String constraint) {
        assertThatThrownBy(() -> insert(db, table, row)).as(constraint).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }

    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        String row = table.equals("users") ? "(to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text" : "r::text";
        return db.query("SELECT " + row + " FROM " + table + " r ORDER BY 1", r -> r.getString(1));
    }

    private static UUID user(TestDatabase db, String mobile) throws Exception {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id,username,mobile,password_hash,created_at) VALUES(?,?,?,'synthetic-verifier',now()) RETURNING id) INSERT INTO user_roles(user_id,role) SELECT id,'CUSTOMER' FROM u",
                id, "migration_" + id, mobile);
        return id;
    }

    /** {@code beforeChangeset} stops just before 025 by its own id, as {@code AccountRecoveryMigrationIT} does for 024. */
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
