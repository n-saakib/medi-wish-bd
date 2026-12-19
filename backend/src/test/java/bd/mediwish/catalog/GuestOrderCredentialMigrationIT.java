package bd.mediwish.catalog;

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
import java.util.List;
import java.util.UUID;

import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 30 IT-4 (C18): changeset {@code 027-guest-order-credential-version} on an empty schema and as an upgrade from
 * 026. Existing Orders, and a guest row inserted without the column as the previous build does, read version 1; a
 * version below 1 is refused by {@code ck_orders_guest_credential_version}.
 */
@Tag("integration")
@Tag("migration")
class GuestOrderCredentialMigrationIT {
    private static final String CHANGESET = "027-guest-order-credential-version";

    @Test
    @DisplayName("IT-4 the full changelog adds the column and a rerun is a no-op")
    void theFullChangelogAddsTheColumnAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT data_type || ' ' || is_nullable || ' ' || column_default FROM "
                    + "information_schema.columns WHERE table_schema = ? AND table_name = 'orders' "
                    + "AND column_name = 'guest_credential_version'", String.class, db.schema()))
                    .isEqualTo("integer NO 1");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);

            String guest;
            try (var connection = db.connect()) {
                guest = seedOrder(connection, null, t0());
            }
            assertThat(version(db, guest)).as("an insert without the column").isOne();
            assertRefused(db, guest, 0);
            assertRefused(db, guest, -1);
            assertThat(db.update("UPDATE orders SET guest_credential_version = 2 WHERE tracking_number = ?", guest))
                    .isOne();
            assertThat(version(db, guest)).isEqualTo(2);
        }
    }

    @Test
    @DisplayName("IT-4 an upgrade from 026 keeps every row and gives existing and old-build Orders version 1")
    void anUpgradeFrom026GivesExistingAndOldBuildOrdersVersionOne() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'orders' AND column_name = 'guest_credential_version'", Long.class,
                    db.schema())).isZero();
            UUID customer = seedCustomer(db, "upgrade." + PublicCatalogIT.token() + "@example.test");
            String guest;
            String account;
            try (var connection = db.connect()) {
                guest = seedOrder(connection, null, t0());
                account = seedOrder(connection, customer, t0());
            }
            var tables = List.of("order_lines", "outbox_events", "users", "notification_deliveries");
            var before = new java.util.HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));
            var orders = orderColumns(db);

            migrate(db, false);

            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(orderColumns(db)).as("the existing orders columns are unchanged").isEqualTo(orders);
            assertThat(version(db, guest)).isOne();
            assertThat(version(db, account)).isOne();
            String oldBuild;
            try (var connection = db.connect()) {
                oldBuild = seedOrder(connection, null, t0());
            }
            assertThat(version(db, oldBuild)).as("a guest row inserted without the column").isOne();
            assertRefused(db, oldBuild, 0);
        }
    }

    private static int version(TestDatabase db, String tracking) throws SQLException {
        return db.single("SELECT guest_credential_version FROM orders WHERE tracking_number = ?", Integer.class,
                tracking);
    }

    private static void assertRefused(TestDatabase db, String tracking, int version) {
        assertThatThrownBy(() -> db.update("UPDATE orders SET guest_credential_version = ? WHERE tracking_number = ?",
                version, tracking)).isInstanceOf(SQLException.class).satisfies(e -> {
                    assertThat(((SQLException) e).getSQLState()).isEqualTo("23514");
                    assertThat(e.getMessage()).contains("ck_orders_guest_credential_version");
                });
    }

    /** Every row as text, without Ticket 35's {@code outbox_events.refund_request_id} (changeset 035, null) and Ticket 46's
     * {@code users.closure_requested_at} (changeset 046, null). */
    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT (to_jsonb(r) - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text AS row FROM " + table + " r ORDER BY row",
                r -> r.getString(1));
    }

    /**
     * Every {@code orders} row as text over the columns that existed before 027 (034 later adds {@code version},
     * 032 {@code guest_email}, 037 {@code contents_revision}, 040 the three dispatch columns, 039 {@code revision_number}).
     */
    private static List<String> orderColumns(TestDatabase db) throws SQLException {
        return db.query("SELECT (to_jsonb(o) - 'guest_credential_version' - 'version' - 'guest_email' "
                + "- 'contents_revision' - 'delivery_person_user_id' - 'dispatched_contents_revision' - 'dispatched_at' - 'revision_number')::text FROM orders o "
                + "ORDER BY o.id",
                r -> r.getString(1));
    }

    /** As {@code OrderNotificationMigrationIT}: {@code beforeChangeset} stops just before 027 by its own id. */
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
