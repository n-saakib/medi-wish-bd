package bd.mediwish.migration;

import bd.mediwish.catalog.CatalogVersion;
import bd.mediwish.testsupport.Migrations;
import bd.mediwish.testsupport.OrderRows;
import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.DirectoryResourceAccessor;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * The whole changelog, which belongs to no feature: a fresh install, an upgrade that keeps every row at every change
 * set, the two change sets that stop on bad rows, and the tables that hold one row. A ticket that adds a change set
 * adds its id to {@link #RELEASED} and, for a new table, a seeded row in {@link Walk#seedAfter}.
 */
@Tag("integration")
@Tag("regression")
@Tag("migration")
class ChangelogMigrationIT {
    /** The released change sets in their order. */
    private static final List<String> RELEASED = List.of("001-foundation", "002-customers",
            "003-customer-java-owned-values", "004-shared-users-and-roles", "005-user-password-sessions",
            "006-user-email-lookup", "007-user-email-case-insensitive-lookup", "008-drop-unused-exact-email-index",
            "009-unique-user-email", "010-staff-bootstrap-and-audit", "011-staff-role-changes", "012-user-profile",
            "013-catalog", "013-catalog-finite-money", "014-role-required-search-path", "015-product-images",
            "016-discounts", "017-saved-addresses", "019-current-password-attempt-limits", "020-admin-profile-access",
            "021-search-trigram-extension", "021-catalog-imports", "022-catalog-import-derived-cells",
            "022-catalog-version", "023-account-cart", "024-account-recovery", "025-orders",
            "026-notification-deliveries", "027-guest-order-credential-version", "034-order-confirmation",
            "044-guest-order-lookup", "045-guest-password-regeneration", "032-guest-password-email",
            "037-manual-order-review", "054-environment-identity", "040-dispatch", "041-delivery-outcomes",
            "052-notification-follow-up", "042-cod-collections", "038-cancel-policy", "035-refund-requests",
            "039-order-revisions", "036-refund-records", "043-cancellation-requests",
            "046-account-closure-requested-at", "047-account-closed", "049-most-sold");
    /** The rows a fresh install has; every other table starts empty. */
    private static final Map<String, Long> START_ROWS =
            Map.of("catalog_version", 1L, "store_settings", 1L, "most_sold_runs", 1L);
    /**
     * Tables whose types or nullability the constraint probes do not pin down: each column's name and type in table
     * order, with {@code null} where it takes one.
     */
    private static final Map<String, String> COLUMNS = Map.of(
            "cart_lines", "user_id uuid, product_id uuid, quantity integer, position integer, "
                    + "seen_price numeric(9,2) null, created_at timestamp with time zone, "
                    + "updated_at timestamp with time zone",
            "cart_merges", "user_id uuid, merge_id uuid, outcome jsonb, applied_at timestamp with time zone",
            "order_revisions", "id uuid, order_id uuid, revision_number integer, order_version bigint, "
                    + "items_total numeric(13,2), saving_total numeric(13,2), delivery_fee numeric(9,2), "
                    + "total numeric(13,2), note character varying(500), actor_user_id uuid null, "
                    + "occurred_at timestamp with time zone, request_id character varying(64) null",
            "order_revision_lines", "order_id uuid, revision_number integer, line_number smallint, "
                    + "previous_quantity integer, quantity integer, line_total numeric(11,2)",
            "cancellation_requests", "id uuid, order_id uuid, reason character varying(24), "
                    + "note character varying(500), order_version bigint, actor_user_id uuid null, "
                    + "requested_at timestamp with time zone, request_id character varying(64) null",
            "cancellation_request_notes", "id uuid, order_id uuid, note character varying(500), "
                    + "order_version bigint, actor_user_id uuid null, noted_at timestamp with time zone, "
                    + "request_id character varying(64) null",
            "saved_addresses", "user_id uuid, id uuid, label character varying(40) null, "
                    + "recipient_name character varying(100), mobile character varying(11), "
                    + "address_line character varying(200), city character varying(60), is_default boolean, "
                    + "version bigint, created_at timestamp with time zone, updated_at timestamp with time zone",
            "saved_address_changes", "id uuid, user_id uuid, changed_at timestamp with time zone");

    @Test
    void aFreshInstallAppliesEveryChangeSetOnceInFileOrderAndASecondRunChangesNothing() throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyAll(db);

            var applied = Migrations.appliedIds(db);
            assertThat(Migrations.fileIds()).as("released change sets keep their order; new ones are added at the end")
                    .containsExactlyElementsOf(RELEASED);
            assertThat(applied).as("released change sets keep their order; new ones are added at the end")
                    .containsExactlyElementsOf(RELEASED);
            for (String table : Migrations.columns(db).keySet()) {
                assertThat(count(db, table)).as("start rows of " + table)
                        .isEqualTo(START_ROWS.getOrDefault(table, 0L));
            }
            assertThat(count(db, "catalog_version WHERE id = 1 AND version = 0 AND generation IS NOT NULL "
                    + "AND updated_at IS NOT NULL")).isOne();
            assertThat(count(db, "store_settings WHERE id = 1 AND NOT guest_password_email_enabled "
                    + "AND cancellation_cutoff = 'READY_FOR_DELIVERY'")).isOne();
            assertThat(count(db, "most_sold_runs WHERE id = 1 AND business_date IS NULL AND window_start IS NULL "
                    + "AND window_end IS NULL AND computed_at IS NULL")).isOne();
            var columns = new SoftAssertions();
            for (var table : COLUMNS.entrySet()) {
                columns.assertThat(db.single("SELECT string_agg(attname || ' ' || format_type(atttypid, atttypmod) "
                        + "|| CASE WHEN attnotnull THEN '' ELSE ' null' END, ', ' ORDER BY attnum) FROM pg_attribute "
                        + "WHERE attrelid = to_regclass(?) AND attnum > 0 AND NOT attisdropped", String.class,
                        db.schema() + "." + table.getKey())).as("the columns of " + table.getKey())
                        .isEqualTo(table.getValue());
            }
            columns.assertAll();
            assertThat(db.single("SELECT exectype FROM databasechangelog WHERE id = ?",
                    String.class, "021-search-trigram-extension")).as("pg_trgm already exists").isEqualTo("MARK_RAN");
            assertThat(db.single("SELECT n.nspname FROM pg_extension e JOIN pg_namespace n "
                    + "ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'", String.class)).isEqualTo("public");
            assertThat(db.single("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
                    + "WHERE n.nspname = ? AND p.proname = 'word_similarity'", Long.class, db.schema())).isZero();
            assertThat(db.single("SELECT word_similarity('napa', 'Napa 500')::float8", Double.class))
                    .isGreaterThan(0.0);

            Migrations.applyAll(db);

            assertThat(Migrations.appliedIds(db)).isEqualTo(applied);

            var before = Migrations.snapshot(db);
            runChangelogBefore(db, "015-product-images");
            assertThat(Migrations.appliedIds(db)).as("an older changelog runs over the newer schema")
                    .isEqualTo(applied);
            assertThat(Migrations.snapshot(db)).as("an older changelog runs over the newer schema").isEqualTo(before);
        }
    }

    @Test
    void everyChangeSetKeepsTheRowsThatWereThereBeforeIt() throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyThrough(db, "003-customer-java-owned-values");
            for (int i = 1; i <= 3; i++) {
                db.update("INSERT INTO customers(id, username, mobile, email, password_hash, created_at) "
                        + "VALUES (?, ?, ?, ?, 'synthetic-verifier', now())", UUID.randomUUID(), "customer_" + i,
                        "0170000000" + i, i == 3 ? null : "customer" + i + "@example.test");
            }
            var walk = new Walk(db);
            var softly = new SoftAssertions();
            var ids = Migrations.fileIds();
            for (String id : ids.subList(ids.indexOf("003-customer-java-owned-values") + 1, ids.size())) {
                try {
                    walk.step(softly, id);
                } catch (Exception | AssertionError stopped) {
                    softly.fail(id + " stopped the walk: " + stopped, stopped);
                    break;
                }
            }
            softly.assertAll();

            var tables = Migrations.columns(db).keySet();
            for (String table : tables) {
                assertThat(count(db, table)).as(table + " has a seeded row for the next change set").isPositive();
            }
            try (var fresh = TestDatabase.create()) {
                Migrations.applyAll(fresh);
                assertThat(Migrations.schemaObjects(db)).as("an upgraded schema equals a fresh one")
                        .isEqualTo(Migrations.schemaObjects(fresh));
            }
            var applied = Migrations.appliedIds(db);
            var before = Migrations.snapshot(db);
            Migrations.applyAll(db);
            assertThat(Migrations.appliedIds(db)).isEqualTo(applied);
            assertThat(Migrations.snapshot(db)).as("a second run changes nothing").isEqualTo(before);
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            009-unique-user-email  | Migration 009-unique-user-email stopped: some Users share an email ignoring case.
            011-staff-role-changes | 011-staff-role-changes
            """)
    void aFailedPreconditionStopsTheMigrationAndChangesNothing(String id, String message) throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyBefore(db, id);
            String email = "duplicate.address@example.test";
            if (id.startsWith("009")) {
                for (String stored : List.of(email, email.toUpperCase())) {
                    db.update("UPDATE users SET email = ? WHERE id = ?", stored, OrderRows.user(db, "CUSTOMER"));
                }
            } else {
                OrderRows.user(db, "UNKNOWN");
            }
            var before = Migrations.snapshot(db);
            var applied = Migrations.appliedIds(db);

            var failure = catchThrowable(() -> Migrations.applyAll(db));

            assertThat(failure).as(id + " stops").isNotNull();
            var trace = new StringWriter();
            failure.printStackTrace(new PrintWriter(trace));
            assertThat(trace.toString()).contains(message);
            assertThat(trace.toString()).as("the error names no email").doesNotContainIgnoringCase(email);
            assertThat(Migrations.snapshot(db)).as(id + " changes nothing").isEqualTo(before);
            assertThat(Migrations.appliedIds(db)).isEqualTo(applied);
        }
    }

    @Test
    void singleRowTablesRefuseASecondOrInvalidRow() throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyAll(db);
            var softly = new SoftAssertions();

            db.update("INSERT INTO staff_bootstrap(id, provisioned_at) VALUES (1, now())");
            Migrations.refused(softly, "a bootstrap row with id 2",
                    () -> db.update("INSERT INTO staff_bootstrap(id, provisioned_at) VALUES (2, now())"),
                    "23514", "ck_staff_bootstrap_singleton");
            Migrations.refused(softly, "a second bootstrap row",
                    () -> db.update("INSERT INTO staff_bootstrap(id, provisioned_at) VALUES (1, now())"),
                    "23505", "staff_bootstrap_pkey");

            Migrations.refused(softly, "a catalog version with id 2",
                    () -> db.update("INSERT INTO catalog_version(id, version) VALUES (2, 0)"),
                    "23514", "ck_catalog_version_singleton");
            Migrations.refused(softly, "a second catalog version",
                    () -> db.update("INSERT INTO catalog_version(id, version) VALUES (1, 0)"),
                    "23505", "catalog_version_pkey");
            Migrations.refused(softly, "a negative catalog version",
                    () -> db.update("UPDATE catalog_version SET version = -1"),
                    "23514", "ck_catalog_version_non_negative");
            Migrations.refused(softly, "a null catalog generation",
                    () -> db.update("UPDATE catalog_version SET generation = NULL"), "23502", "generation");
            softly.assertThat(db.update((String) ReflectionTestUtils.getField(CatalogVersion.class, "BUMP")))
                    .as("the catalog version bump changes one row").isOne();
            softly.assertThat(db.single("SELECT version FROM catalog_version", Long.class)).isOne();

            String environment = "INSERT INTO environment_identity(id, environment) VALUES (";
            Migrations.refused(softly, "an unknown environment", () -> db.update(environment + "1, 'staging')"),
                    "23514", "environment_identity_environment_check");
            softly.assertThat(db.update(environment + "1, 'production')")).isOne();
            Migrations.refused(softly, "an environment with id 2", () -> db.update(environment + "2, 'testing')"),
                    "23514", "environment_identity_id_check");
            Migrations.refused(softly, "a second environment", () -> db.update(environment + "1, 'testing')"),
                    "23505", "environment_identity_pkey");
            softly.assertThat(db.single("SELECT environment FROM environment_identity", String.class))
                    .isEqualTo("production");

            Migrations.refused(softly, "a Most Sold run with id 2",
                    () -> db.update("INSERT INTO most_sold_runs(id) VALUES (2)"), "23514",
                    "ck_most_sold_runs_singleton");
            Migrations.refused(softly, "a second Most Sold run",
                    () -> db.update("INSERT INTO most_sold_runs(id) VALUES (1)"), "23505", "most_sold_runs_pkey");
            String run = "UPDATE most_sold_runs SET ";
            Migrations.refused(softly, "a run with only its date",
                    () -> db.update(run + "business_date = DATE '2020-01-15'"), "23514", "ck_most_sold_runs_complete");
            String window = "business_date = DATE '2020-01-15', window_start = TIMESTAMPTZ '2020-01-01 00:00+00', "
                    + "window_end = TIMESTAMPTZ ";
            Migrations.refused(softly, "a run without computed_at", () -> db.update(run + window + "'2020-01-15 00:00+00'"),
                    "23514", "ck_most_sold_runs_complete");
            Migrations.refused(softly, "a backwards window",
                    () -> db.update(run + window + "'2019-12-01 00:00+00', computed_at = now()"), "23514",
                    "ck_most_sold_runs_window");
            Migrations.refused(softly, "an empty window",
                    () -> db.update(run + window + "'2020-01-01 00:00+00', computed_at = now()"), "23514",
                    "ck_most_sold_runs_window");
            softly.assertThat(db.update(run + window + "'2020-01-15 00:00+00', computed_at = now()")).isOne();
            softly.assertThat(db.update(run + "business_date = NULL, window_start = NULL, window_end = NULL, "
                    + "computed_at = NULL")).isOne();
            softly.assertAll();
        }
    }

    /** The changelog as it was before {@code id}, run from a copy, as an older build would run it on rollback. */
    private static void runChangelogBefore(TestDatabase db, String id) throws Exception {
        var directory = Files.createTempDirectory(Path.of("target"), "older-changelog-");
        try {
            String current = Files.readString(Path.of("src/main/resources").resolve(Migrations.CHANGELOG));
            int marker = current.indexOf("      id: " + id);
            assertThat(marker).isPositive();
            var file = directory.resolve(Migrations.CHANGELOG);
            Files.createDirectories(file.getParent());
            Files.writeString(file, current.substring(0, current.lastIndexOf("  - changeSet:", marker)));
            try (var resources = new DirectoryResourceAccessor(directory); var connection = db.connect()) {
                var target = DatabaseFactory.getInstance()
                        .findCorrectDatabaseImplementation(new JdbcConnection(connection));
                target.setDefaultSchemaName(db.schema());
                target.setLiquibaseSchemaName(db.schema());
                new Liquibase(Migrations.CHANGELOG, resources, target).update(new Contexts(), new LabelExpression());
            }
        } finally {
            try (var files = Files.walk(directory)) {
                for (var file : files.sorted(Comparator.reverseOrder()).toList()) Files.delete(file);
            }
        }
    }

    private static long count(TestDatabase db, String from) throws SQLException {
        return db.single("SELECT count(*) FROM " + from, Long.class);
    }

    /** One upgrade over a schema with rows: each step compares the old rows, then seeds rows for the later steps. */
    private static final class Walk {
        private final TestDatabase db;
        /** Seeded ids, as SQL literals, that a later step uses again. */
        private final Map<String, String> ids = new HashMap<>();
        private final Map<String, UUID> users = new HashMap<>();

        Walk(TestDatabase db) {
            this.db = db;
        }

        void step(SoftAssertions softly, String id) throws Exception {
            var columns = Migrations.columns(db);
            var rows = Migrations.rows(db, columns);
            var objects = id.equals("021-search-trigram-extension") ? Migrations.schemaObjects(db) : null;

            Migrations.applyThrough(db, id);

            var keptAs = new HashMap<String, List<String>>(columns);
            if (id.equals("004-shared-users-and-roles")) {
                keptAs.put("users", keptAs.remove("customers"));
                rows.put("users", rows.remove("customers"));
            }
            if (id.equals("011-staff-role-changes")) {
                keptAs.remove("user_roles");
                softly.assertThat(count(db, "users u WHERE (SELECT count(*) FROM user_roles r "
                        + "WHERE r.user_id = u.id) <> 1")).as(id + " leaves each User one role").isZero();
            }
            var after = Migrations.rows(db, keptAs);
            after.forEach((table, kept) -> softly.assertThat(kept).as(id + " " + table).isEqualTo(rows.get(table)));
            for (String table : Migrations.columns(db).keySet()) {
                if (columns.containsKey(table) || keptAs.containsKey(table)) continue;
                long expected = table.equals("user_roles") ? count(db, "users") : START_ROWS.getOrDefault(table, 0L);
                softly.assertThat(count(db, table)).as(id + " " + table + " starts with its rows").isEqualTo(expected);
            }
            if (objects != null) {
                softly.assertThat(Migrations.schemaObjects(db)).as(id + " changes no schema object")
                        .isEqualTo(objects);
            }
            expectDefaults(softly, id);
            seedAfter(softly, id);
        }

        private void expectDefaults(SoftAssertions softly, String id) throws SQLException {
            switch (id) {
                case "004-shared-users-and-roles" -> none(softly, id, "user_roles WHERE role <> 'CUSTOMER'");
                case "011-staff-role-changes" -> none(softly, id, "users WHERE roles_version IS DISTINCT FROM 0");
                case "012-user-profile" -> none(softly, id, "users WHERE account_state IS DISTINCT FROM 'ACTIVE' "
                        + "OR profile_version IS DISTINCT FROM 0 OR full_name IS NOT NULL OR date_of_birth IS NOT NULL");
                case "022-catalog-import-derived-cells" ->
                        none(softly, id, "catalog_imports WHERE derived_cells_ignored IS DISTINCT FROM 0");
                case "027-guest-order-credential-version" ->
                        none(softly, id, "orders WHERE guest_credential_version IS DISTINCT FROM 1");
                case "034-order-confirmation" -> none(softly, id, "orders WHERE version IS DISTINCT FROM 0");
                case "032-guest-password-email" -> none(softly, id, "orders WHERE guest_email IS NOT NULL");
                case "037-manual-order-review" ->
                        none(softly, id, "orders WHERE contents_revision IS DISTINCT FROM 1");
                case "040-dispatch" -> none(softly, id, "orders WHERE delivery_person_user_id IS NOT NULL "
                        + "OR dispatched_contents_revision IS NOT NULL OR dispatched_at IS NOT NULL");
                case "041-delivery-outcomes" -> none(softly, id, "order_status_changes WHERE note IS NOT NULL");
                case "052-notification-follow-up" -> none(softly, id, "notification_deliveries "
                        + "WHERE followed_up_at IS NOT NULL OR followed_up_by IS NOT NULL");
                case "038-cancel-policy" -> {
                    none(softly, id, "store_settings WHERE cancellation_cutoff IS DISTINCT FROM 'READY_FOR_DELIVERY'");
                    none(softly, id, "order_status_changes WHERE by_customer IS DISTINCT FROM FALSE");
                }
                case "035-refund-requests" -> none(softly, id, "outbox_events WHERE refund_request_id IS NOT NULL");
                case "039-order-revisions" -> none(softly, id, "orders WHERE revision_number IS DISTINCT FROM 1");
                case "046-account-closure-requested-at" -> {
                    none(softly, id, "users WHERE closure_requested_at IS NOT NULL");
                    softly.assertThat(count(db, "users WHERE account_state = 'CLOSURE_REQUESTED'"))
                            .as(id + " keeps the closing User closing").isOne();
                }
                case "047-account-closed" -> {
                    none(softly, id, "users WHERE closed_at IS NOT NULL");
                    softly.assertThat(count(db, "users WHERE account_state = 'CLOSURE_REQUESTED'"))
                            .as(id + " keeps both closing Users closing").isEqualTo(2);
                }
                default -> {
                }
            }
        }

        private void none(SoftAssertions softly, String id, String unexpected) throws SQLException {
            softly.assertThat(count(db, unexpected)).as(id + " leaves no row in " + unexpected).isZero();
        }

        /** Rows in the tables and states that {@code id} made possible. */
        private void seedAfter(SoftAssertions softly, String id) throws SQLException {
            switch (id) {
                case "005-user-password-sessions" -> {
                    String session = literal();
                    sql("INSERT INTO user_sessions(id, user_id, created_at, expires_at, last_used_at) SELECT "
                            + session + ", id, now(), now() + interval '1 day', now() FROM users LIMIT 1");
                    sql("INSERT INTO user_session_refresh_tokens(id, session_id, generation, token_hash, issued_at, "
                            + "expires_at) VALUES (" + literal() + ", " + session + ", 0, '" + "a".repeat(64)
                            + "', now(), now() + interval '1 day')");
                }
                case "010-staff-bootstrap-and-audit" -> {
                    UUID twoRoles = OrderRows.user(db, "CUSTOMER");
                    db.update("INSERT INTO user_roles(user_id, role) VALUES (?, 'DELIVERY_PERSON')", twoRoles);
                    db.update("INSERT INTO staff_bootstrap(id, super_admin_user_id, provisioned_at) "
                            + "VALUES (1, ?, now())", twoRoles);
                    db.update("INSERT INTO security_audit_events(id, occurred_at, event_type, subject_user_id) "
                            + "VALUES (?, now(), 'SYNTHETIC_EVENT', ?)", UUID.randomUUID(), twoRoles);
                }
                case "011-staff-role-changes" -> {
                    for (String role : List.of("MODERATOR", "ADMIN", "DELIVERY_PERSON")) {
                        users.put(role, OrderRows.user(db, role));
                    }
                    db.update("INSERT INTO user_role_changes(id, occurred_at, actor_user_id, target_user_id, old_role, "
                            + "new_role) VALUES (?, now(), ?, ?, 'CUSTOMER', 'MODERATOR')", UUID.randomUUID(),
                            users.get("ADMIN"), users.get("MODERATOR"));
                }
                case "012-user-profile" -> {
                    users.put("CUSTOMER", OrderRows.user(db, "CUSTOMER"));
                    db.update("UPDATE users SET full_name = 'Synthetic Person', date_of_birth = DATE '1990-01-15', "
                            + "profile_version = 3 WHERE id = ?", users.get("CUSTOMER"));
                }
                case "013-catalog" -> {
                    String category = literal();
                    sql("INSERT INTO product_categories(id, name, created_at, updated_at) VALUES (" + category
                            + ", 'Synthetic category', now(), now())");
                    ids.put("product", literal());
                    String columns = "INSERT INTO products(id, kind, name, generic_name, dosage_form, sale_unit, "
                            + "category_id, selling_price, mrp, active, created_at, updated_at) VALUES (";
                    String tail = ", '1 piece', " + category;
                    sql(columns + ids.get("product") + ", 'EQUIPMENT', 'Synthetic priced', NULL, NULL" + tail
                            + ", 123.45, 150.00, TRUE, now(), now())");
                    sql(columns + literal() + ", 'EQUIPMENT', 'Synthetic unpriced', NULL, NULL" + tail
                            + ", NULL, NULL, FALSE, now(), now())");
                    sql(columns + literal() + ", 'MEDICINE', 'Synthetic medicine', 'Synthetic generic', 'Tablet'"
                            + tail + ", 10.00, NULL, FALSE, now(), now())");
                    sql("INSERT INTO product_changes(id, product_id, occurred_at, change_type, new_selling_price, "
                            + "new_mrp) VALUES (" + literal() + ", " + ids.get("product")
                            + ", now(), 'CREATED', 123.45, 150.00)");
                }
                case "015-product-images" -> {
                    String image = literal();
                    String product = ids.get("product");
                    sql("INSERT INTO product_images(id, product_id, object_key, content_type, byte_size, width, "
                            + "height, sha256, alt_text, display_order, created_at, updated_at) VALUES (" + image + ", "
                            + product + ", 'products/' || " + product + " || '/' || " + image + " || '.png', "
                            + "'image/png', 100, 10, 10, '" + "a".repeat(64) + "', 'Synthetic image', 0, now(), now())");
                    sql("INSERT INTO retired_product_image_ids(id, retired_at) VALUES (" + literal() + ", now())");
                }
                case "016-discounts" -> {
                    String discount = literal();
                    sql("INSERT INTO discounts(id, target_type, product_id, kind, percent, starts_on, created_at, "
                            + "updated_at) VALUES (" + discount + ", 'PRODUCT', " + ids.get("product")
                            + ", 'PERCENTAGE', 10, DATE '2020-01-15', now(), now())");
                    sql("INSERT INTO discount_changes(id, discount_id, occurred_at, change_type, kind, percent, "
                            + "starts_on) VALUES (" + literal() + ", " + discount
                            + ", now(), 'CREATED', 'PERCENTAGE', 10, DATE '2020-01-15')");
                }
                case "017-saved-addresses" -> {
                    db.update("INSERT INTO saved_addresses(user_id, id, recipient_name, mobile, address_line, city, "
                            + "created_at, updated_at) VALUES (?, ?, 'Recipient', '01700000009', 'House 1', 'City', "
                            + "now(), now())", users.get("CUSTOMER"), UUID.randomUUID());
                    db.update("INSERT INTO saved_address_changes(id, user_id, changed_at) VALUES (?, ?, now())",
                            UUID.randomUUID(), users.get("CUSTOMER"));
                }
                case "019-current-password-attempt-limits" -> db.update("INSERT INTO current_password_attempt_limits("
                        + "user_id, window_started_at, attempts) VALUES (?, now(), 2)", users.get("CUSTOMER"));
                case "020-admin-profile-access" -> {
                    db.update("INSERT INTO admin_profile_access_events(id, occurred_at, actor_user_id, "
                            + "subject_user_id, kind, data_groups) VALUES (?, now(), ?, ?, 'PROFILE_VIEW', "
                            + "'PROFILE,ADDRESSES')", UUID.randomUUID(), users.get("ADMIN"), users.get("CUSTOMER"));
                    db.update("INSERT INTO admin_profile_access_events(id, occurred_at, actor_user_id, kind, "
                            + "data_groups, filter_kind, result_count) VALUES (?, now(), ?, 'PROFILE_SEARCH', "
                            + "'SUMMARY', 'MOBILE', 1)", UUID.randomUUID(), users.get("ADMIN"));
                }
                case "021-catalog-imports" -> db.update("INSERT INTO catalog_imports(id, file_sha256, occurred_at, "
                        + "actor_user_id, created_count, updated_count, unchanged_count, price_cells_ignored) "
                        + "VALUES (?, ?, now(), ?, 1, 2, 3, 1)", UUID.randomUUID(), "b".repeat(64),
                        users.get("ADMIN"));
                case "023-account-cart" -> {
                    sql("INSERT INTO cart_lines(user_id, product_id, quantity, position, seen_price, created_at, "
                            + "updated_at) VALUES (" + user("CUSTOMER") + ", " + ids.get("product")
                            + ", 2, 1, 123.45, now(), now())");
                    sql("INSERT INTO cart_merges(user_id, merge_id, outcome, applied_at) VALUES (" + user("CUSTOMER")
                            + ", " + literal() + ", '{}', now())");
                }
                case "024-account-recovery" -> db.update("INSERT INTO account_recovery_checks(id, command_id, "
                        + "occurred_at, actor_user_id, target_user_id, method, outcome, code_hash, code_expires_at) "
                        + "VALUES (?, ?, now(), ?, ?, 'VIDEO_CALL', 'VERIFIED', ?, now() + interval '1 hour')",
                        UUID.randomUUID(), UUID.randomUUID(), users.get("ADMIN"), users.get("CUSTOMER"),
                        "c".repeat(64));
                case "025-orders" -> {
                    order("guest", OrderRows.guest(), true);
                    order("account", OrderRows.account(users.get("CUSTOMER")), false);
                }
                case "026-notification-deliveries" -> seedDeliveries();
                case "027-guest-order-credential-version" -> {
                    order("late", OrderRows.guest(), false);
                    softly.assertThat(db.single("SELECT guest_credential_version FROM orders WHERE id = "
                            + ids.get("late"), Integer.class))
                            .as(id + " an insert without the column reads 1").isOne();
                }
                case "034-order-confirmation" -> move("account", "CONFIRMED", "");
                case "045-guest-password-regeneration" -> db.update("INSERT INTO guest_password_regenerations(id, "
                        + "order_id, actor_user_id, methods, outcome, note, expected_version, credential_version, "
                        + "occurred_at) VALUES (?, " + ids.get("guest") + ", ?, 'CALLBACK', 'VERIFIED', "
                        + "'Synthetic note', 1, 2, now())", UUID.randomUUID(), users.get("MODERATOR"));
                case "032-guest-password-email" -> {
                    sql("INSERT INTO guest_password_emails(id, order_id, credential_version, message_id, state, "
                            + "requested_at) VALUES (" + literal() + ", " + ids.get("guest") + ", 2, '"
                            + "M".repeat(20) + "', 'SENDING', now())");
                    // Settings that are not the defaults, so that a later change set cannot reset them unseen.
                    sql("UPDATE store_settings SET guest_password_email_enabled = TRUE, updated_at = now(), "
                            + "updated_by = " + user("MODERATOR"));
                }
                case "037-manual-order-review" -> {
                    review("account", "APPROVED", "NULL");
                    order("rejected", OrderRows.guest(), false);
                    move("rejected", "CANCELLED", "");
                    review("rejected", "REJECTED", "'Synthetic reason'");
                    event("rejected", "ORDER_REJECTED");
                }
                case "054-environment-identity" ->
                        sql("INSERT INTO environment_identity(id, environment) VALUES (1, 'testing')");
                case "040-dispatch" -> {
                    for (String order : List.of("ready", "out", "failed", "delivered", "returned")) {
                        order(order, OrderRows.guest(), false);
                        move(order, "CONFIRMED", "");
                        ready(order);
                    }
                    for (String order : List.of("out", "failed", "delivered", "returned")) {
                        move(order, "OUT_FOR_DELIVERY", "");
                    }
                }
                case "041-delivery-outcomes" -> {
                    for (String order : List.of("failed", "returned")) move(order, "FAILED_DELIVERY", "");
                    // A second dispatch and failure repeat the two event types that an Order may have more than once.
                    move("failed", "OUT_FOR_DELIVERY", "");
                    move("failed", "FAILED_DELIVERY", "");
                    move("delivered", "DELIVERED", "");
                    move("returned", "RETURNED", "");
                }
                case "052-notification-follow-up" -> db.update("UPDATE notification_deliveries SET followed_up_at = "
                        + "now(), followed_up_by = ? WHERE id = (SELECT id FROM notification_deliveries "
                        + "WHERE state = 'FAILED' LIMIT 1)", users.get("MODERATOR"));
                case "042-cod-collections" -> {
                    var voided = OrderRows.collection(ids.get("delivered"));
                    voided.put("voided_at", "now()");
                    voided.put("void_reason", "'Synthetic reason'");
                    voided.put("void_order_version", "5");
                    OrderRows.insert(db, "cod_collections", voided);
                    var active = OrderRows.collection(ids.get("delivered"));
                    active.put("order_version", "6");
                    OrderRows.insert(db, "cod_collections", active);
                }
                case "038-cancel-policy" -> {
                    sql("UPDATE store_settings SET cancellation_cutoff = 'CONFIRMED'");
                    sql("INSERT INTO cancellation_cutoff_changes(id, old_cutoff, new_cutoff, occurred_at) VALUES ("
                            + literal() + ", 'READY_FOR_DELIVERY', 'CONFIRMED', now())");
                    order("cancelled", OrderRows.account(users.get("CUSTOMER")), false);
                    move("cancelled", "CANCELLED", ", by_customer");
                }
                case "035-refund-requests" -> {
                    // The guest Order has the events of two requests: a rejected one and a pending one.
                    refundRequest("guest", "REJECTED");
                    refundRequest("guest", "PENDING_REVIEW");
                    refundRequest("account", "APPROVED");
                    refundRequest("late", "REJECTED");
                    refundRequest("cancelled", "WITHDRAWN");
                }
                case "039-order-revisions" -> {
                    OrderRows.insert(db, "order_revisions", OrderRows.revision(ids.get("account")));
                    sql("INSERT INTO order_revision_lines(order_id, revision_number, line_number, previous_quantity, "
                            + "quantity, line_total) VALUES (" + ids.get("account") + ", 2, 1, 2, 1, 50.00)");
                    event("account", "ORDER_REVISED");
                }
                case "036-refund-records" -> {
                    String request = refundRequest("delivered", "COMPLETED");
                    OrderRows.insert(db, "refunds", OrderRows.refund(ids.get("delivered"), request));
                }
                case "043-cancellation-requests" -> {
                    OrderRows.insert(db, "cancellation_requests", OrderRows.cancellationRequest(ids.get("ready")));
                    sql("INSERT INTO cancellation_request_notes(id, order_id, note, order_version, noted_at) VALUES ("
                            + literal() + ", " + ids.get("ready") + ", 'Synthetic coordination note', 6, now())");
                    // Closing before 046 adds the time of the request.
                    db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                            OrderRows.user(db, "CUSTOMER"));
                }
                case "046-account-closure-requested-at" -> db.update("UPDATE users SET account_state = "
                        + "'CLOSURE_REQUESTED', closure_requested_at = now() WHERE id = ?",
                        OrderRows.user(db, "CUSTOMER"));
                case "047-account-closed" -> sql("WITH u AS (INSERT INTO users(id, username, password_hash, "
                        + "created_at, account_state, closed_at) VALUES (" + literal() + ", 'closed_user', '!closed', "
                        + "now(), 'CLOSED', now()) RETURNING id) INSERT INTO user_roles(user_id, role) "
                        + "SELECT id, 'CUSTOMER' FROM u");
                case "049-most-sold" -> sql("INSERT INTO most_sold_products(product_id, units) VALUES ("
                        + ids.get("product") + ", 6)");
                default -> {
                }
            }
        }

        /** An Order with one line and the event of its placement. */
        private void order(String name, Map<String, String> row, boolean requireValidation) throws SQLException {
            ids.put(name, row.get("id"));
            OrderRows.insert(db, "orders", row);
            var line = OrderRows.line(row.get("id"), 1);
            line.put("require_validation", Boolean.toString(requireValidation));
            OrderRows.insert(db, "order_lines", line);
            event(name, "ORDER_PLACED");
        }

        private String event(String name, String type) throws SQLException {
            var event = OrderRows.outbox(ids.get(name), type);
            OrderRows.insert(db, "outbox_events", event);
            return event.get("id");
        }

        /** Moves an Order one status on, with its status change and event; {@code by} is a column set to true. */
        private void move(String name, String to, String by) throws SQLException {
            String order = ids.get(name);
            var current = db.query("SELECT status, version FROM orders WHERE id = " + order,
                    row -> new Object[]{row.getString(1), row.getLong(2)}).getFirst();
            long version = (long) current[1] + 1;
            var change = OrderRows.statusChange(order, (String) current[0], to, version);
            if (!by.isEmpty()) change.put("by_customer", "true");
            if (to.equals("FAILED_DELIVERY")) change.put("note", "'Synthetic note'");
            sql("UPDATE orders SET status = '" + to + "', version = " + version
                    + (to.equals("OUT_FOR_DELIVERY") ? ", dispatched_contents_revision = 1, dispatched_at = now()" : "")
                    + " WHERE id = " + order);
            OrderRows.insert(db, "order_status_changes", change);
            String type = switch (to) {
                case "CONFIRMED" -> "ORDER_CONFIRMED";
                case "OUT_FOR_DELIVERY" -> "ORDER_OUT_FOR_DELIVERY";
                case "FAILED_DELIVERY" -> "ORDER_DELIVERY_FAILED";
                case "DELIVERED" -> "ORDER_DELIVERED";
                case "RETURNED" -> "ORDER_RETURNED";
                default -> null;
            };
            // A rejection has its own event, added with its review; a Cancelled event exists from 038.
            if (to.equals("CANCELLED") && !by.isEmpty()) type = "ORDER_CANCELLED";
            if (type != null) event(name, type);
        }

        private void ready(String name) throws SQLException {
            String order = ids.get(name);
            long version = db.single("SELECT version FROM orders WHERE id = " + order, Long.class) + 1;
            sql("UPDATE orders SET status = 'READY_FOR_DELIVERY', version = " + version
                    + ", delivery_person_user_id = " + user("DELIVERY_PERSON") + " WHERE id = " + order);
            OrderRows.insert(db, "order_status_changes",
                    OrderRows.statusChange(order, "CONFIRMED", "READY_FOR_DELIVERY", version));
            OrderRows.insert(db, "order_assignments",
                    OrderRows.assignment(order, users.get("DELIVERY_PERSON"), version));
        }

        private void review(String name, String decision, String reason) throws SQLException {
            sql("INSERT INTO order_reviews(id, order_id, decision, contents_revision, order_version, reason, "
                    + "actor_user_id, occurred_at) VALUES (" + literal() + ", " + ids.get(name) + ", '" + decision
                    + "', 1, 1, " + reason + ", " + user("MODERATOR") + ", now())");
        }

        /** A refund request in {@code state} with the events that led there; returns its id. */
        private String refundRequest(String name, String state) throws SQLException {
            var request = OrderRows.refundRequest(ids.get(name));
            request.put("state", "'" + state + "'");
            if (state.equals("WITHDRAWN")) {
                request.put("source", "'COLLECTION_EXCESS'");
                request.put("customer_reason", "NULL");
            }
            if (!state.equals("PENDING_REVIEW")) {
                request.put("decided_at", "now()");
                request.put("decided_order_version", "6");
                request.put("decided_by_user_id", user("MODERATOR"));
            }
            if (state.equals("APPROVED") || state.equals("COMPLETED")) request.put("approved_amount", "100.00");
            if (!state.equals("PENDING_REVIEW") && !state.equals("WITHDRAWN")) {
                request.put("decision_reason", "'Synthetic decision'");
            }
            OrderRows.insert(db, "refund_requests", request);
            var types = switch (state) {
                case "APPROVED" -> List.of("REFUND_REQUESTED", "REFUND_APPROVED");
                case "REJECTED" -> List.of("REFUND_REQUESTED", "REFUND_REJECTED");
                case "COMPLETED" -> List.of("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_COMPLETED");
                case "PENDING_REVIEW" -> List.of("REFUND_REQUESTED");
                default -> List.<String>of();
            };
            for (String type : types) {
                var event = OrderRows.outbox(ids.get(name), type);
                event.put("refund_request_id", request.get("id"));
                OrderRows.insert(db, "outbox_events", event);
            }
            return request.get("id");
        }

        /** Ten deliveries, one in every state and outcome that the {@code 026} shape check allows. */
        private void seedDeliveries() throws SQLException {
            var shapes = List.of(
                    new String[]{"PENDING", "NULL", "0", "now()", "NULL"},
                    new String[]{"PENDING", "'PROVIDER_UNAVAILABLE'", "1", "now() + interval '1 minute'", "NULL"},
                    new String[]{"SENDING", "NULL", "1", "NULL", "now() + interval '1 minute'"},
                    new String[]{"SENT", "NULL", "1", "NULL", "NULL"},
                    new String[]{"FAILED", "'REJECTED'", "1", "NULL", "NULL"},
                    new String[]{"FAILED", "'NO_RECIPIENT'", "0", "NULL", "NULL"},
                    new String[]{"FAILED", "'LOCAL_FAILURE'", "1", "NULL", "NULL"},
                    new String[]{"FAILED", "'PROVIDER_UNAVAILABLE'", "5", "NULL", "NULL"},
                    new String[]{"UNKNOWN", "'PROVIDER_UNKNOWN'", "1", "NULL", "NULL"},
                    new String[]{"UNKNOWN", "'INTERRUPTED'", "1", "NULL", "NULL"});
            var events = new ArrayList<String>(db.query("SELECT id::text FROM outbox_events",
                    row -> "'" + row.getString(1) + "'"));
            for (int i = events.size(); i < shapes.size(); i++) {
                var row = OrderRows.guest();
                ids.put("delivery" + i, row.get("id"));
                OrderRows.insert(db, "orders", row);
                OrderRows.insert(db, "order_lines", OrderRows.line(row.get("id"), 1));
                events.add(event("delivery" + i, "ORDER_PLACED"));
            }
            for (int i = 0; i < shapes.size(); i++) {
                var shape = shapes.get(i);
                var delivery = OrderRows.delivery(events.get(i));
                delivery.put("state", "'" + shape[0] + "'");
                delivery.put("outcome", shape[1]);
                delivery.put("attempts", shape[2]);
                delivery.put("next_attempt_at", shape[3]);
                delivery.put("claimed_until", shape[4]);
                OrderRows.insert(db, "notification_deliveries", delivery);
            }
        }

        private String user(String role) {
            return OrderRows.literal(users.get(role));
        }

        private static String literal() {
            return OrderRows.literal(UUID.randomUUID());
        }

        private void sql(String sql) throws SQLException {
            db.update(sql);
        }
    }
}
