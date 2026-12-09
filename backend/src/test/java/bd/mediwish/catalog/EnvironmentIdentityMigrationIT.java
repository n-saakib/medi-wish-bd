package bd.mediwish.catalog;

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
import java.util.Map;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.EnvironmentTestApi.assertClaimRefused;
import static bd.mediwish.catalog.EnvironmentTestApi.changesets;
import static bd.mediwish.catalog.EnvironmentTestApi.holdClaimLock;
import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.catalog.EnvironmentTestApi.refusedStart;
import static bd.mediwish.catalog.EnvironmentTestApi.rows;
import static bd.mediwish.catalog.EnvironmentTestApi.tableExists;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 54 M-54-01: changeset {@code 054-environment-identity} creates the empty {@code environment_identity} table;
 * only an application start claims it. Direct Liquibase runs (empty schema, upgrade, already claimed) and in-process
 * starts against a schema left at {@code 037-manual-order-review}, the last changeset before 054. Synthetic rows only.
 */
@Tag("integration")
@Tag("migration")
class EnvironmentIdentityMigrationIT {
    private static final String CHANGESET = "054-environment-identity";
    private static final String TABLE = "environment_identity";
    private static final String[] KEPT = {"users", "orders", "order_lines", "outbox_events"};

    @Test
    @DisplayName("M-54-01 a fresh migration creates the empty table, and its constraints allow one known identity")
    void aFreshMigrationCreatesTheEmptyClaimTable() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(tableExists(db, TABLE)).isTrue();
            assertThat(identity(db)).as("no identity in the changeset").isEmpty();

            assertThatThrownBy(() -> db.update("INSERT INTO environment_identity(id, environment) VALUES (1, 'staging')"))
                    .as("unknown value").isInstanceOf(SQLException.class);
            assertThat(db.update("INSERT INTO environment_identity(id, environment) VALUES (1, 'production')")).isOne();
            assertThatThrownBy(() -> db.update("INSERT INTO environment_identity(id, environment) VALUES (2, 'testing')"))
                    .as("second row").isInstanceOf(SQLException.class);
            assertThatThrownBy(() -> db.update("INSERT INTO environment_identity(id, environment) VALUES (1, 'testing')"))
                    .as("second claim of the same row").isInstanceOf(SQLException.class);
            assertThat(identity(db)).containsExactly("production");
        }
    }

    @Test
    @DisplayName("M-54-01 an upgrade from 037 keeps every row and leaves the claim table empty")
    void anUpgradeKeepsEveryRowAndLeavesTheTableEmpty() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            seed(db);
            var columns = columns(db);
            var before = keptRows(db, columns);

            migrate(db, false);

            assertThat(keptRows(db, columns)).isEqualTo(before);
            assertThat(tableExists(db, TABLE)).isTrue();
            assertThat(identity(db)).isEmpty();
        }
    }

    @Test
    @Tag("recovery")
    @DisplayName("M-54-01 a pre-054 schema is claimed on its first start; the other identity is then refused before "
            + "Liquibase; a direct migration of the claimed schema keeps the claim")
    void aPre054SchemaIsClaimedOnItsFirstStartAndKeepsItsOwner() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            seed(db);
            var columns = columns(db);
            var before = keptRows(db, columns);
            assertThat(tableExists(db, TABLE)).as("pre-054").isFalse();

            try (var testing = TestApplication.start(db.applicationProperties())) {
                assertThat(identity(db)).containsExactly("testing");
                assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET))
                        .isOne();
                assertThat(keptRows(db, columns)).isEqualTo(before);
            }

            long changesets = changesets(db);
            var claimed = rows(db, KEPT);
            Throwable refused;
            try (var lock = holdClaimLock(db)) {
                refused = refusedStart(db.applicationProperties(PRODUCTION));
            }
            assertClaimRefused(refused);
            assertThat(identity(db)).containsExactly("testing");
            assertThat(changesets(db)).isEqualTo(changesets);
            assertThat(rows(db, KEPT)).isEqualTo(claimed);

            migrate(db, false);
            assertThat(identity(db)).as("a direct migration leaves the claim").containsExactly("testing");
            assertThat(changesets(db)).isEqualTo(changesets);
        }
    }

    private static void seed(TestDatabase db) throws SQLException {
        var customer = seedCustomer(db, "t54-testing-" + PublicCatalogIT.token() + "@example.test");
        try (var connection = db.connect()) {
            seedOrder(connection, null, t0());
            seedOrder(connection, customer, t0());
        }
        for (String table : List.of("orders", "outbox_events")) {
            assertThat(db.single("SELECT count(*) FROM " + table, Long.class)).as(table).isPositive();
        }
    }

    /** The pre-054 columns of each kept table, in column order. */
    private static Map<String, List<String>> columns(TestDatabase db) throws SQLException {
        var columns = new LinkedHashMap<String, List<String>>();
        for (String table : KEPT) {
            columns.put(table, db.query("SELECT column_name FROM information_schema.columns "
                    + "WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position",
                    row -> row.getString(1), db.schema(), table));
        }
        return columns;
    }

    /**
     * Every row of the kept tables over their pre-054 columns only, as {@code rows} prints them: changesets after 054
     * (such as {@code 040-dispatch}) may add columns, which must not count as a changed row.
     */
    private static List<String> keptRows(TestDatabase db, Map<String, List<String>> columns) throws SQLException {
        var rows = new ArrayList<String>();
        for (var table : columns.entrySet()) {
            var names = table.getValue().stream()
                    .peek(name -> {
                        if (!name.matches("[a-z_]{1,63}")) throw new IllegalArgumentException("Unsafe column name");
                    })
                    .map(name -> "r." + name).collect(Collectors.joining(", "));
            rows.addAll(db.query("SELECT '" + table.getKey() + "|' || ROW(" + names + ")::text AS line FROM "
                    + table.getKey() + " r ORDER BY line", row -> row.getString(1)));
        }
        return rows;
    }

    /** As {@code GuestPasswordRegenerationIT}: {@code beforeChangeset} stops just before 054 by its own id. */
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
