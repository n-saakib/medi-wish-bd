package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.sql.SQLException;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 20 changeset {@code 022-catalog-version} on an empty schema and as an upgrade from {@code 022-catalog-import-derived-cells} (Ticket 22.01), the changeset before it. */
@Tag("integration") @Tag("migration")
class CatalogVersionMigrationIT {
    static final String CHANGESET = "022-catalog-version";
    static final String PREVIOUS = "022-catalog-import-derived-cells";

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void emptyAndOccupiedSchemasGetOneVersionRowAtZero(boolean occupied) throws Exception {
        try (var database = TestDatabase.create()) {
            String before = null;
            UUID product = UUID.randomUUID();
            if (occupied) {
                migrate(database, false);
                assertThat(database.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                        + "AND table_name = 'catalog_version'", Long.class, database.schema())).isZero();
                UUID category = UUID.randomUUID();
                database.update("INSERT INTO product_categories(id,name,created_at,updated_at) "
                        + "VALUES(?,'Version migration category',now(),now())", category);
                database.update("INSERT INTO products(id,kind,name,generic_name,dosage_form,sale_unit,category_id,"
                        + "created_at,updated_at) VALUES(?,'MEDICINE','Synthetic version product','Synthetic generic',"
                        + "'Tablet','Strip',?,now(),now())", product, category);
                before = database.single("SELECT to_jsonb(p)::text FROM products p WHERE id = ?", String.class, product);
            }
            migrate(database, true);
            assertThat(database.query("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1",
                    row -> row.getString(1))).containsExactly(CHANGESET);
            if (occupied) {
                assertThat(database.single("SELECT to_jsonb(p)::text FROM products p WHERE id = ?", String.class,
                        product)).isEqualTo(before);
            }

            assertThat(database.single("SELECT count(*) FROM catalog_version", Long.class)).isOne();
            assertThat(database.single("SELECT id FROM catalog_version", Short.class)).isEqualTo((short) 1);
            assertThat(database.single("SELECT version FROM catalog_version", Long.class)).isZero();
            assertThat(database.single("SELECT generation FROM catalog_version", UUID.class)).isNotNull();
            assertThat(database.single("SELECT updated_at IS NOT NULL FROM catalog_version", Boolean.class)).isTrue();

            reject(database, "INSERT INTO catalog_version(id, version) VALUES (2, 0)", "ck_catalog_version_singleton",
                    "23514");
            reject(database, "INSERT INTO catalog_version(id, version) VALUES (1, 0)", "catalog_version_pkey", "23505");
            reject(database, "UPDATE catalog_version SET version = -1", "ck_catalog_version_non_negative", "23514");
            reject(database, "UPDATE catalog_version SET generation = NULL", "generation", "23502");
            assertThat(database.update(CatalogVersion.BUMP)).isOne();
            assertThat(database.single("SELECT version FROM catalog_version", Long.class)).isOne();
        }
    }

    private static void reject(TestDatabase database, String sql, String message, String state) {
        assertThatThrownBy(() -> database.update(sql)).isInstanceOf(SQLException.class).hasMessageContaining(message)
                .satisfies(failure -> assertThat(((SQLException) failure).getSQLState()).isEqualTo(state));
    }

    /** Migrates to just before {@link #CHANGESET} or through it; later changesets may follow it on {@code dev}. */
    private static void migrate(TestDatabase database, boolean through) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(Thread.currentThread().getContextClassLoader());
             var connection = database.connect()) {
            var db = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            db.setDefaultSchemaName(database.schema());
            db.setLiquibaseSchemaName(database.schema());
            var liquibase = new Liquibase("db/changelog/db.changelog-master.yaml", resources, db);
            var changes = liquibase.getDatabaseChangeLog().getChangeSets();
            int position = -1;
            for (int i = 0; i < changes.size(); i++) if (CHANGESET.equals(changes.get(i).getId())) position = i;
            assertThat(position).as("changeset 022 is in the changelog").isPositive();
            assertThat(changes.get(position - 1).getId()).isEqualTo(PREVIOUS);
            long ran = ranChangeSets(database);
            // The count covers only changesets not yet run.
            int count = (int) ((through ? position + 1 : position) - ran);
            liquibase.update(count, new Contexts(), new LabelExpression());
        }
    }

    private static long ranChangeSets(TestDatabase database) throws SQLException {
        if (database.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name = 'databasechangelog'", Long.class, database.schema()) == 0) return 0;
        return database.single("SELECT count(*) FROM databasechangelog", Long.class);
    }
}
