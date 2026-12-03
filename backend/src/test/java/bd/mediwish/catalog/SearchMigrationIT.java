package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 19 changeset {@code 021-search-trigram-extension} on real empty and occupied run-owned schemas (e2e test
 * plan section 8.5). The changeset only installs (or marks as present) the {@code pg_trgm} extension: no table,
 * column, index, constraint, function or row of the run schema changes. Written test-first: every case fails because
 * the changeset is missing.
 */
@Tag("integration")
@Tag("migration")
class SearchMigrationIT {
    private static final String CHANGELOG = "db/changelog/db.changelog-master.yaml";
    private static final String CHANGESET = "021-search-trigram-extension";
    private static final String PREVIOUS = "020-admin-profile-access";

    @Test
    void emptySchemaMigratesAndTheSearchFunctionResolves() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, Stop.END);
            assertThat(database.query("SELECT exectype FROM databasechangelog WHERE id = ?",
                    row -> row.getString(1), CHANGESET)).containsExactly("MARK_RAN");
            assertThat(database.single("SELECT n.nspname FROM pg_extension e JOIN pg_namespace n "
                    + "ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'", String.class)).isEqualTo("public");
            assertThat(database.single("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
                    + "WHERE n.nspname = ? AND p.proname = 'word_similarity'", Long.class, database.schema())).isZero();
            assertThat(database.single("SELECT word_similarity('napa', 'Napa 500')::float8", Double.class))
                    .isGreaterThan(0.0);
        }
    }

    @Test
    void occupiedSchemaUpgradesFrom020WithoutChangingAnyTable() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, Stop.BEFORE_021);
            assertThat(changeSets(database)).last().isEqualTo(PREVIOUS);
            UUID category = UUID.randomUUID();
            UUID priced = UUID.randomUUID();
            UUID unpriced = UUID.randomUUID();
            database.update("INSERT INTO product_categories (id,name,created_at,updated_at) "
                    + "VALUES (?, 'Search migration category', now(), now())", category);
            database.update("INSERT INTO products (id,kind,name,sale_unit,category_id,selling_price,mrp,active,"
                    + "version,created_at,updated_at) VALUES (?, 'EQUIPMENT', 'Search migration priced', '1 piece', ?, "
                    + "123.45, 150.00, TRUE, 7, now(), now()), "
                    + "(?, 'EQUIPMENT', 'Search migration unpriced', '1 piece', ?, NULL, NULL, FALSE, 3, now(), now())",
                    priced, category, unpriced, category);
            database.update("INSERT INTO discounts (id,target_type,product_id,kind,percent,starts_on,created_at,"
                    + "updated_at) VALUES (?, 'PRODUCT', ?, 'PERCENTAGE', 10, DATE '2020-01-15', now(), now())",
                    UUID.randomUUID(), priced);
            var before = snapshot(database);
            var changesBefore = changeSets(database);
            assertThat(before.get("rows")).as("seeded rows are recorded").isNotEmpty();

            migrate(database, Stop.THROUGH_021);

            assertThat(snapshot(database)).isEqualTo(before);
            var changesAfter = changeSets(database);
            assertThat(changesAfter).hasSize(changesBefore.size() + 1);
            assertThat(changesAfter.subList(0, changesBefore.size())).isEqualTo(changesBefore);
            assertThat(changesAfter).last().isEqualTo(CHANGESET);
        }
    }

    @Test
    void runningTheChangelogAgainChangesNothing() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, Stop.END);
            var first = changeSets(database);
            var before = snapshot(database);
            migrate(database, Stop.END);
            assertThat(changeSets(database)).isEqualTo(first).contains(CHANGESET);
            assertThat(snapshot(database)).isEqualTo(before);
        }
    }

    /** Ids of the run schema's applied changesets, in execution order. */
    private static List<String> changeSets(TestDatabase database) throws SQLException {
        return database.query("SELECT id FROM databasechangelog ORDER BY orderexecuted", row -> row.getString(1));
    }

    /** Columns, indexes, constraints, functions and every row of the run schema, Liquibase tables excluded. */
    private static Map<String, List<String>> snapshot(TestDatabase database) throws SQLException {
        String schema = database.schema();
        var snapshot = new LinkedHashMap<String, List<String>>();
        var tables = database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name NOT IN ('databasechangelog', 'databasechangeloglock') ORDER BY table_name",
                row -> row.getString(1), schema);
        snapshot.put("tables", tables);
        snapshot.put("columns", database.query("SELECT table_name || '.' || column_name || ' ' || data_type || ' '"
                + " || is_nullable || ' ' || coalesce(column_default, '-') || ' ' || ordinal_position "
                + "FROM information_schema.columns WHERE table_schema = ? ORDER BY table_name, ordinal_position",
                row -> row.getString(1), schema));
        snapshot.put("indexes", database.query("SELECT indexname || ' ' || indexdef FROM pg_indexes "
                + "WHERE schemaname = ? ORDER BY indexname", row -> row.getString(1), schema));
        snapshot.put("constraints", database.query("SELECT c.conname || ' ' || pg_get_constraintdef(c.oid) "
                + "FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = ? "
                + "ORDER BY c.conname", row -> row.getString(1), schema));
        snapshot.put("functions", database.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n "
                + "ON n.oid = p.pronamespace WHERE n.nspname = ? ORDER BY p.proname", row -> row.getString(1), schema));
        var rows = new ArrayList<String>();
        for (String table : tables) {
            for (String row : database.query("SELECT t::text FROM \"" + schema + "\".\"" + table + "\" t ORDER BY 1",
                    result -> result.getString(1))) {
                rows.add(table + " " + row);
            }
        }
        snapshot.put("rows", rows);
        return snapshot;
    }

    /** Where {@link #migrate} stops: later changesets (Ticket 21 adds {@code 021-catalog-imports}) may follow 021. */
    private enum Stop { BEFORE_021, THROUGH_021, END }

    /** Migrates to just before {@link #CHANGESET}, through it, or to the end; the changeset must exist in each case. */
    private static void migrate(TestDatabase database, Stop stop) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(Thread.currentThread().getContextClassLoader());
             Connection connection = database.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(database.schema());
            target.setLiquibaseSchemaName(database.schema());
            var liquibase = new Liquibase(CHANGELOG, resources, target);
            var changes = liquibase.getDatabaseChangeLog().getChangeSets();
            int position = -1;
            for (int index = 0; index < changes.size(); index++) {
                if (CHANGESET.equals(changes.get(index).getId())) { position = index; break; }
            }
            assertThat(position).as("changeset 021 is in the changelog").isPositive();
            assertThat(changes.get(position - 1).getId()).isEqualTo(PREVIOUS);
            switch (stop) {
                case BEFORE_021 -> liquibase.update(position, new Contexts(), new LabelExpression());
                // The count covers only changesets not yet run, so subtract those an earlier BEFORE_021 call ran.
                case THROUGH_021 -> liquibase.update(position + 1 - changeSets(database).size(), new Contexts(),
                        new LabelExpression());
                case END -> liquibase.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
