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
            // Later changesets add tables with their own indexes; only the tables that exist before 044 are compared.
            var existing = db.query("SELECT tablename FROM pg_tables WHERE schemaname = ?", r -> r.getString(1),
                    db.schema());
            long indexesBefore = indexCount(db, existing);
            long guests = db.single("SELECT count(*) FROM orders WHERE customer_user_id IS NULL", Long.class);

            migrate(db, false);

            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(indexes(db)).hasSize(1);
            assertThat(indexCount(db, existing)).as("only the one index is new").isEqualTo(indexesBefore + 1);
            assertThat(guests).isOne();
            assertThat(db.single("SELECT count(*) FROM orders WHERE customer_user_id IS NULL", Long.class)).isOne();
        }
    }

    private static List<String> indexes(TestDatabase db) throws SQLException {
        return db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = ?",
                r -> r.getString(1), db.schema(), INDEX);
    }

    private static long indexCount(TestDatabase db, List<String> tables) throws SQLException {
        // Ticket 40's changeset 040 runs after 044 and adds ix_orders_delivery_person to an existing table; Ticket 41's
        // 041 adds ix_outbox_events_order (and turns uk_outbox_events_order into a partial index of the same name);
        // Ticket 35's 035 adds uk_outbox_events_refund (and rebuilds uk_outbox_events_order under the same name);
        // Tickets 46 and 47 add ix_users_closing to the existing users table.
        return db.query("SELECT tablename FROM pg_indexes WHERE schemaname = ? AND indexname NOT IN (?, ?, ?, ?)",
                r -> r.getString(1), db.schema(), "ix_orders_delivery_person", "ix_outbox_events_order",
                "uk_outbox_events_refund", "ix_users_closing").stream()
                .filter(tables::contains).count();
    }

    /**
     * Every row as text, without Ticket 32's {@code orders.guest_email} (changeset 032 adds it as null) and Ticket 37's
     * {@code orders.contents_revision} (changeset 037 adds it as 1), nor Ticket 40's three dispatch columns
     * (changeset 040 adds them as null), nor Ticket 39's {@code orders.revision_number} (changeset 039 adds it as 1),
     * nor Ticket 41's {@code order_status_changes.note} (041 adds it as null), nor Ticket 35's
     * {@code outbox_events.refund_request_id} (035 adds it as null), nor Ticket 46's {@code users.closure_requested_at}
     * (046 adds it as null).
     */
    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT (to_jsonb(r) - 'guest_email' - 'contents_revision'"
                + " - 'delivery_person_user_id' - 'dispatched_contents_revision' - 'dispatched_at' - 'note'"
                + " - 'revision_number' - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text FROM "
                + table + " r ORDER BY 1",
                r -> r.getString(1));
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
}
