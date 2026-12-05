package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import jakarta.persistence.Column;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.sql.SQLException;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Tag("integration") @Tag("migration")
class CatalogImportMigrationIT {
    private static final String HASH = "a".repeat(64);

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void emptyAndOccupiedSchemasUpgradeWithImportConstraints(boolean occupied) throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, "021-catalog-imports");
            assertThat(database.single("select count(*) from information_schema.tables where table_schema=? and table_name='catalog_imports'",
                    Long.class, database.schema())).isZero();
            UUID category = UUID.randomUUID(), product = UUID.randomUUID();
            String before = null;
            if (occupied) {
                seed(database, category, product);
                before = database.single("select to_jsonb(p)::text from products p where id=?", String.class, product);
            }
            migrate(database, null);
            if (occupied) {
                assertThat(database.single("select to_jsonb(p)::text from products p where id=?", String.class, product))
                        .isEqualTo(before);
            }

            UUID first = insert(database, HASH, 0);
            insert(database, HASH, 0);
            assertThat(database.single("select count(*) from catalog_imports where file_sha256=?", Long.class, HASH))
                    .isEqualTo(2L);

            reject(database, first, "file_sha256='" + "A".repeat(64) + "'", "ck_catalog_imports_sha256", "23514");
            reject(database, first, "file_sha256='" + "g".repeat(64) + "'", "ck_catalog_imports_sha256", "23514");
            reject(database, first, "created_count=-1", "ck_catalog_imports_counts", "23514");
            reject(database, first, "updated_count=1001", "ck_catalog_imports_counts", "23514");
            reject(database, first, "unchanged_count=1001", "ck_catalog_imports_counts", "23514");
            reject(database, first, "price_cells_ignored=-1", "ck_catalog_imports_counts", "23514");

            database.update("update catalog_imports set created_count=1 where id=?", first);
            assertThatThrownBy(() -> insert(database, HASH, 1)).isInstanceOf(SQLException.class)
                    .hasMessageContaining("uk_catalog_imports_creating_file")
                    .satisfies(failure -> assertThat(((SQLException) failure).getSQLState()).isEqualTo("23505"));
            insert(database, HASH, 0);
            insert(database, "b".repeat(64), 1);
        }
    }

    /** IT-M1 (Ticket 22.01 E7): an applied Ticket 21 import survives the upgrade and counts no derived cells. */
    @Test
    void anAppliedImportGainsAZeroDerivedCountAndTheCountIsBounded() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, "022-catalog-import-derived-cells");
            assertThat(database.single("select count(*) from information_schema.columns where table_schema=? "
                    + "and table_name='catalog_imports' and column_name='derived_cells_ignored'", Long.class,
                    database.schema())).isZero();
            UUID applied = UUID.randomUUID();
            database.update("insert into catalog_imports(id,file_sha256,occurred_at,created_count,updated_count,"
                    + "unchanged_count,price_cells_ignored) values(?,?,now(),1,2,3,1)", applied, HASH);
            String before = database.single("select to_jsonb(i)::text from catalog_imports i where id=?",
                    String.class, applied);

            migrate(database, null);

            assertThat(database.single("select (to_jsonb(i) - 'derived_cells_ignored')::text from catalog_imports i "
                    + "where id=?", String.class, applied)).isEqualTo(before);
            assertThat(database.single("select derived_cells_ignored from catalog_imports where id=?",
                    Integer.class, applied)).isZero();
            reject(database, applied, "derived_cells_ignored=-1", "ck_catalog_imports_derived_cells", "23514");
            reject(database, applied, "derived_cells_ignored=1001", "ck_catalog_imports_derived_cells", "23514");
            database.update("update catalog_imports set derived_cells_ignored=1000 where id=?", applied);
            Column column = CatalogImport.class.getDeclaredField("derivedCellsIgnored").getAnnotation(Column.class);
            assertThat(column.name()).isEqualTo("derived_cells_ignored");
            assertThat(column.updatable()).isFalse();
            assertThat(column.nullable()).isFalse();
        }
    }

    private static UUID insert(TestDatabase database, String hash, int created) throws SQLException {
        UUID id = UUID.randomUUID();
        database.update("insert into catalog_imports(id,file_sha256,occurred_at,created_count) values(?,?,now(),?)",
                id, hash, created);
        return id;
    }

    private static void reject(TestDatabase database, UUID id, String change, String constraint, String state) {
        assertThatThrownBy(() -> database.update("update catalog_imports set " + change + " where id=?", id))
                .isInstanceOf(SQLException.class).hasMessageContaining(constraint)
                .satisfies(failure -> assertThat(((SQLException) failure).getSQLState()).isEqualTo(state));
    }

    private static void seed(TestDatabase database, UUID category, UUID product) throws SQLException {
        database.update("insert into product_categories(id,name,created_at,updated_at) values(?,'Import migration category',now(),now())", category);
        database.update("insert into products(id,kind,name,generic_name,dosage_form,sale_unit,category_id,created_at,updated_at) values(?,'MEDICINE','Synthetic import product','Synthetic generic','Tablet','Strip',?,now(),now())", product, category);
    }

    /** Runs every changeset before {@code stopBefore}, or all of them when it is null. */
    private static void migrate(TestDatabase database, String stopBefore) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(Thread.currentThread().getContextClassLoader());
             var connection = database.connect()) {
            var db = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            db.setDefaultSchemaName(database.schema());
            db.setLiquibaseSchemaName(database.schema());
            var liquibase = new Liquibase("db/changelog/db.changelog-master.yaml", resources, db);
            var changes = liquibase.getDatabaseChangeLog().getChangeSets();
            if (stopBefore == null) {
                liquibase.update(new Contexts(), new LabelExpression());
                return;
            }
            int position = -1;
            for (int i = 0; i < changes.size(); i++) if (stopBefore.equals(changes.get(i).getId())) position = i;
            assertThat(position).isPositive();
            liquibase.update(position, new Contexts(), new LabelExpression());
        }
    }
}
