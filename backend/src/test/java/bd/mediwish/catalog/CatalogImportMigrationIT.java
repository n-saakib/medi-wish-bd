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

@Tag("integration") @Tag("migration")
class CatalogImportMigrationIT {
    private static final String HASH = "a".repeat(64);

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void emptyAndOccupiedSchemasUpgradeWithImportConstraints(boolean occupied) throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, true);
            assertThat(database.single("select count(*) from information_schema.tables where table_schema=? and table_name='catalog_imports'",
                    Long.class, database.schema())).isZero();
            UUID category = UUID.randomUUID(), product = UUID.randomUUID();
            String before = null;
            if (occupied) {
                seed(database, category, product);
                before = database.single("select to_jsonb(p)::text from products p where id=?", String.class, product);
            }
            migrate(database, false);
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

    private static void migrate(TestDatabase database, boolean previous) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(Thread.currentThread().getContextClassLoader());
             var connection = database.connect()) {
            var db = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            db.setDefaultSchemaName(database.schema());
            db.setLiquibaseSchemaName(database.schema());
            var liquibase = new Liquibase("db/changelog/db.changelog-master.yaml", resources, db);
            var changes = liquibase.getDatabaseChangeLog().getChangeSets();
            int position = -1;
            for (int i = 0; i < changes.size(); i++) if ("021-catalog-imports".equals(changes.get(i).getId())) position = i;
            assertThat(position).isPositive();
            if (previous) liquibase.update(position, new Contexts(), new LabelExpression());
            else liquibase.update(new Contexts(), new LabelExpression());
        }
    }
}
