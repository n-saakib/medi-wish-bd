package bd.mediwish.cart;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.assertj.core.api.ThrowableAssert;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 24 M-1 to M-4: changeset {@code 023-account-cart} on an empty schema, as an upgrade, its constraints and a rerun. */
@Tag("integration")
@Tag("migration")
class AccountCartMigrationIT {
    static final String CHANGESET = "023-account-cart";
    static final String PREVIOUS = "022-catalog-version";

    // M-1
    @Test
    void theWholeChangelogInstallsBothEmptyTables() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, false);
            assertThat(database.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET))
                    .isOne();
            assertThat(database.single("SELECT count(*) FROM cart_lines", Long.class)).isZero();
            assertThat(database.single("SELECT count(*) FROM cart_merges", Long.class)).isZero();
            assertThat(database.query("SELECT column_name || ':' || data_type || ':' || is_nullable FROM "
                    + "information_schema.columns WHERE table_schema = ? AND table_name = 'cart_lines' ORDER BY "
                    + "ordinal_position", row -> row.getString(1), database.schema())).containsExactly(
                    "user_id:uuid:NO", "product_id:uuid:NO", "quantity:integer:NO", "position:integer:NO",
                    "seen_price:numeric:YES", "created_at:timestamp with time zone:NO",
                    "updated_at:timestamp with time zone:NO");
            assertThat(database.single("SELECT numeric_precision || ',' || numeric_scale FROM information_schema.columns "
                    + "WHERE table_schema = ? AND table_name = 'cart_lines' AND column_name = 'seen_price'", String.class,
                    database.schema())).isEqualTo("9,2");
            assertThat(database.query("SELECT column_name || ':' || data_type FROM information_schema.columns WHERE "
                    + "table_schema = ? AND table_name = 'cart_merges' ORDER BY ordinal_position",
                    row -> row.getString(1), database.schema())).containsExactly("user_id:uuid", "merge_id:uuid",
                    "outcome:jsonb", "applied_at:timestamp with time zone");
        }
    }

    // M-2
    @Test
    void anUpgradeFromTheCatalogVersionKeepsUsersProductsAndSessions() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, true);
            assertThat(database.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name IN ('cart_lines', 'cart_merges')", Long.class, database.schema())).isZero();
            UUID user = user(database, "01700000001");
            UUID session = UUID.randomUUID();
            database.update("INSERT INTO user_sessions(id,user_id,created_at,expires_at,last_used_at) "
                    + "VALUES(?,?,now(),now()+interval '30 days',now())", session, user);
            UUID product = product(database);
            List<String> before = snapshot(database, user, session, product);

            migrate(database, false);

            assertThat(snapshot(database, user, session, product)).isEqualTo(before);
            assertThat(database.single("SELECT count(*) FROM cart_lines", Long.class)).isZero();
            assertThat(database.single("SELECT count(*) FROM cart_merges", Long.class)).isZero();
        }
    }

    // M-3
    @Test
    void constraintsRefuseInvalidRows() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, false);
            UUID a = user(database, "01700000001");
            UUID b = user(database, "01700000002");
            UUID p = product(database);
            UUID q = product(database);
            line(database, a, p, 1, 1, null);
            line(database, b, p, 99, 1, "0.01");
            failure(() -> line(database, a, q, 0, 2, null), "23514", "ck_cart_lines_quantity");
            failure(() -> line(database, a, q, 100, 2, null), "23514", "ck_cart_lines_quantity");
            failure(() -> line(database, a, p, 2, 2, null), "23505", "pk_cart_lines");
            failure(() -> line(database, a, q, 2, 1, null), "23505", "uk_cart_lines_position");
            failure(() -> line(database, a, q, 2, 2, "0.00"), "23514", "ck_cart_lines_seen_price");
            failure(() -> line(database, a, q, 2, 2, "10000000.00"), "22003", null);
            failure(() -> line(database, UUID.randomUUID(), q, 1, 1, null), "23503", "fk_cart_lines_user");
            failure(() -> line(database, a, UUID.randomUUID(), 1, 2, null), "23503", "fk_cart_lines_product");
            failure(() -> database.update("UPDATE cart_lines SET quantity = NULL WHERE user_id = ?", a), "23502", null);

            UUID merge = UUID.randomUUID();
            merge(database, a, merge);
            merge(database, b, merge);
            failure(() -> merge(database, a, merge), "23505", "pk_cart_merges");
            failure(() -> merge(database, UUID.randomUUID(), UUID.randomUUID()), "23503", "fk_cart_merges_user");
            failure(() -> database.update("INSERT INTO cart_merges(user_id,merge_id,outcome,applied_at) "
                    + "VALUES(?,?,'not json',now())", a, UUID.randomUUID()), "22P02", null);
            failure(() -> database.update("INSERT INTO cart_merges(user_id,merge_id,applied_at) VALUES(?,?,now())", a,
                    UUID.randomUUID()), "23502", null);
        }
    }

    // M-4
    @Test
    void runningTheChangelogAgainChangesNothing() throws Exception {
        try (var database = TestDatabase.create()) {
            migrate(database, false);
            UUID user = user(database, "01700000001");
            UUID product = product(database);
            line(database, user, product, 3, 1, "12.50");
            long ran = database.single("SELECT count(*) FROM databasechangelog", Long.class);
            String rows = database.single("SELECT string_agg(to_jsonb(l)::text, ',') FROM cart_lines l", String.class);

            migrate(database, false);

            assertThat(database.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(ran);
            assertThat(database.single("SELECT string_agg(to_jsonb(l)::text, ',') FROM cart_lines l", String.class))
                    .isEqualTo(rows);
        }
    }

    private static List<String> snapshot(TestDatabase database, UUID user, UUID session, UUID product) throws Exception {
        return List.of(database.single("SELECT (to_jsonb(u) - 'closure_requested_at' - 'closed_at')::text FROM users u WHERE id = ?", String.class, user),
                database.single("SELECT string_agg(to_jsonb(r)::text, ',') FROM user_roles r WHERE user_id = ?",
                        String.class, user),
                database.single("SELECT to_jsonb(s)::text FROM user_sessions s WHERE id = ?", String.class, session),
                database.single("SELECT to_jsonb(p)::text FROM products p WHERE id = ?", String.class, product));
    }

    private static UUID user(TestDatabase database, String mobile) throws SQLException {
        UUID id = UUID.randomUUID();
        database.update("WITH u AS (INSERT INTO users(id,username,mobile,password_hash,created_at) "
                + "VALUES(?,?,?,'synthetic-verifier',now()) RETURNING id) INSERT INTO user_roles(user_id,role) "
                + "SELECT id,'CUSTOMER' FROM u", id, "cart_" + id.toString().substring(0, 8), mobile);
        return id;
    }

    private static UUID product(TestDatabase database) throws SQLException {
        UUID category = UUID.randomUUID();
        UUID product = UUID.randomUUID();
        database.update("INSERT INTO product_categories(id,name,created_at,updated_at) "
                + "VALUES(?,?,now(),now())", category, "Cart migration " + category);
        database.update("INSERT INTO products(id,kind,name,generic_name,dosage_form,sale_unit,category_id,"
                + "created_at,updated_at) VALUES(?,'MEDICINE','Synthetic cart product','Synthetic generic',"
                + "'Tablet','Strip',?,now(),now())", product, category);
        return product;
    }

    private static int line(TestDatabase database, UUID user, UUID product, int quantity, int position, String seen)
            throws SQLException {
        return database.update("INSERT INTO cart_lines(user_id,product_id,quantity,position,seen_price,created_at,"
                + "updated_at) VALUES(?,?,?,?,CAST(? AS numeric),now(),now())", user, product, quantity, position, seen);
    }

    private static int merge(TestDatabase database, UUID user, UUID merge) throws SQLException {
        return database.update("INSERT INTO cart_merges(user_id,merge_id,outcome,applied_at) "
                + "VALUES(?,?,'{\"merged\":[],\"capped\":[],\"notMerged\":[]}'::jsonb,now())", user, merge);
    }

    private static void failure(ThrowableAssert.ThrowingCallable action, String state, String constraint) {
        assertThatThrownBy(action).isInstanceOf(SQLException.class).satisfies(failure -> {
            assertThat(((SQLException) failure).getSQLState()).isEqualTo(state);
            if (constraint != null) assertThat(failure.getMessage()).contains(constraint);
        });
    }

    /** Migrates to just before {@link #CHANGESET} ({@code stop}) or through the whole changelog. */
    private static void migrate(TestDatabase database, boolean stop) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = database.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(database.schema());
            target.setLiquibaseSchemaName(database.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                if (stop) {
                    var changes = migrations.getDatabaseChangeLog().getChangeSets();
                    int index = 0;
                    while (index < changes.size() && !changes.get(index).getId().equals(CHANGESET)) index++;
                    assertThat(index).isLessThan(changes.size());
                    assertThat(changes.get(index - 1).getId()).isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else {
                    migrations.update(new Contexts(), new LabelExpression());
                }
            }
        }
    }
}
