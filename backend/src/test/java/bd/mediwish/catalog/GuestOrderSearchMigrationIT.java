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

/**
 * Ticket 44 IT C9: changeset {@code 044-guest-order-lookup} on an empty schema and as an upgrade from 034. It adds
 * only the partial index {@code ix_orders_guest_mobile}; every existing row is unchanged.
 */
@Tag("integration")
@Tag("migration")
class GuestOrderSearchMigrationIT {
    private static final String CHANGESET = "044-guest-order-lookup";
    private static final String INDEX = "ix_orders_guest_mobile";

    @Test
    @DisplayName("C9 the full changelog adds the partial index and a rerun is a no-op")
    void theFullChangelogAddsThePartialIndexAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(indexes(db)).hasSize(1).singleElement().asString().contains("(mobile, placed_at, id)")
                    .contains("WHERE (customer_user_id IS NULL)").doesNotContain("UNIQUE");
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(indexes(db)).hasSize(1);
        }
    }

    @Test
    @DisplayName("C9 an upgrade from 034 keeps every row and adds only the index")
    void anUpgradeFrom034KeepsEveryRowAndAddsOnlyTheIndex() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(indexes(db)).isEmpty();
            UUID customer = seedCustomer(db, "upgrade." + PublicCatalogIT.token() + "@example.test");
            try (var connection = db.connect()) {
                seedOrder(connection, null, t0());
                seedOrder(connection, customer, t0());
            }
            var tables = List.of("orders", "order_lines", "outbox_events", "users", "order_status_changes");
            var before = new java.util.HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));
            long indexesBefore = indexCount(db);
            long guests = db.single("SELECT count(*) FROM orders WHERE customer_user_id IS NULL", Long.class);

            migrateOnly(db, CHANGESET);

            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(indexes(db)).hasSize(1);
            assertThat(indexCount(db)).as("only the one index is new").isEqualTo(indexesBefore + 1);
            assertThat(guests).isOne();
            assertThat(db.single("SELECT count(*) FROM orders WHERE customer_user_id IS NULL", Long.class)).isOne();
        }
    }

    private static List<String> indexes(TestDatabase db) throws SQLException {
        return db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = ?",
                r -> r.getString(1), db.schema(), INDEX);
    }

    private static long indexCount(TestDatabase db) throws SQLException {
        return db.single("SELECT count(*) FROM pg_indexes WHERE schemaname = ?", Long.class, db.schema());
    }

    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT r::text FROM " + table + " r ORDER BY r::text", r -> r.getString(1));
    }

    /** As {@code GuestOrderCredentialMigrationIT}: {@code beforeChangeset} stops just before 044 by its own id. */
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

    /**
     * Applies only the next pending changeset, which must be {@code changeset}, so the upgrade measures 044 alone
     * and not the later changesets (such as {@code 027-online-payment-start}) that run after it.
     */
    private static void migrateOnly(TestDatabase db, String changeset) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                migrations.update(1, new Contexts(), new LabelExpression());
            }
        }
        assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, changeset)).isOne();
    }
}
