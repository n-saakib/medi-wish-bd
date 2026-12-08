package bd.mediwish.order;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 27 IT-27-07 (C25): changeset {@code 027-online-payment-start} on an empty schema with a no-op rerun; as an
 * upgrade from immediately before it with COD Orders seeded by SQL, whose guest row carries the pre-027 golden COD
 * fingerprint (V9: the upgraded application replays it {@code 200 COD}, and its initiation is
 * {@code 409 PAYMENT_CHANGED}); the widened {@code ck_orders_payment}; and every {@code payment_attempts} constraint by
 * name, one violating insert each. Forward fix only.
 */
@Tag("integration")
@Tag("migration")
class PaymentAttemptMigrationIT {
    private static final String CHANGESET = "027-online-payment-start";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final SecureRandom RANDOM = new SecureRandom();

    // IT-27-07 empty schema
    @Test
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM payment_attempts", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            var order = guest(UUID.randomUUID(), "f".repeat(64), "a".repeat(64));
            insert(db, "orders", order);
            insert(db, "payment_attempts", attempt(order.get("id"), "'NOT_OPENED'", "NULL"));
            var before = rows(db, "payment_attempts");
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(rows(db, "payment_attempts")).isEqualTo(before);
        }
    }

    // IT-27-07 upgrade (V9)
    @Test
    void anUpgradeKeepsCodOrdersAndTheirPre027FingerprintReplays() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isZero();
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name = 'payment_attempts'", Long.class, db.schema())).isZero();

            String binding = binding();
            UUID product = UUID.randomUUID();
            UUID placement = UUID.randomUUID();
            String recipient = "Recipient " + suffix();
            String mobile = "017" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
            String addressLine = "House " + suffix();
            String city = "City " + suffix();
            String golden = sha256("v1|GUEST|COD|35.25|lines=1|" + product + "x2|manual"
                    + "|" + recipient.length() + ":" + recipient + "|" + mobile.length() + ":" + mobile
                    + "|" + addressLine.length() + ":" + addressLine + "|" + city.length() + ":" + city);
            var guest = guest(placement, golden, sha256(binding));
            guest.put("recipient_name", "'" + recipient + "'");
            guest.put("mobile", "'" + mobile + "'");
            guest.put("address_line", "'" + addressLine + "'");
            guest.put("city", "'" + city + "'");
            insert(db, "orders", guest);
            insert(db, "order_lines", line(guest.get("id"), product));
            var account = account(user(db));
            insert(db, "orders", account);
            insert(db, "order_lines", line(account.get("id"), UUID.randomUUID()));
            var tables = List.of("orders", "order_lines", "users", "user_roles");
            var before = new HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));

            migrate(db, false);
            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            insert(db, "orders", with(account, Map.of("payment_method", "'ONLINE'")));
            failure(db, "orders", with(account, Map.of("payment_method", "'CARD'")), "23514", "ck_orders_payment");

            try (var app = TestApplication.start(db.applicationProperties())) {
                var bootstrap = app.send("GET", "/api/auth/csrf", Map.of(), null);
                assertThat(bootstrap.statusCode()).isEqualTo(200);
                String csrf = (String) json(bootstrap).get("csrfToken");
                var headers = new HashMap<String, String>();
                headers.put("Cookie", "XSRF-TOKEN=" + csrf + "; MW_GUEST_CHECKOUT=" + binding);
                headers.put("X-XSRF-TOKEN", csrf);
                headers.put("Content-Type", "application/json");
                String body = "{\"placementId\":\"" + placement + "\",\"paymentMethod\":\"COD\",\"lines\":[{\"productId\":\""
                        + product + "\",\"quantity\":2}],\"address\":{\"recipientName\":\"" + recipient
                        + "\",\"mobile\":\"" + mobile + "\",\"addressLine\":\"" + addressLine + "\",\"city\":\"" + city
                        + "\"},\"expectedTotal\":\"35.25\"}";
                var replay = app.send("POST", "/api/checkout/guest-orders", headers, body);
                assertThat(replay.statusCode()).as("the pre-027 COD fingerprint still replays").isEqualTo(200);
                @SuppressWarnings("unchecked")
                var order = (Map<String, Object>) json(replay).get("order");
                assertThat(order).containsEntry("paymentMethod", "COD").containsEntry("status", "PLACED");
                String tracking = guest.get("tracking_number").replace("'", "");
                assertThat(tracking.equals(order.get("trackingNumber"))).as("replay names the seeded Order").isTrue();

                assertError(app.send("POST", "/api/checkout/guest-orders/payment-attempts", headers,
                        "{\"trackingNumber\":\"" + tracking + "\",\"attemptKey\":\"" + UUID.randomUUID()
                                + "\",\"expectedAmount\":\"35.25\"}"), 409, "PAYMENT_CHANGED");
            }
            assertThat(db.single("SELECT count(*) FROM payment_attempts", Long.class)).isZero();
            assertThat(rows(db, "order_lines")).isEqualTo(before.get("order_lines"));
        }
    }

    // IT-27-07 constraints by name
    @Test
    void everyPaymentAttemptConstraintRefusesItsViolation() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            var x = guest(UUID.randomUUID(), "f".repeat(64), "a".repeat(64));
            var y = account(user(db));
            insert(db, "orders", x);
            insert(db, "orders", y);
            String orderX = x.get("id");
            String orderY = y.get("id");

            var live = attempt(orderX, "'INITIATING'", "NULL");
            insert(db, "payment_attempts", live);
            var notOpened = attempt(orderX, "'NOT_OPENED'", "NULL");
            insert(db, "payment_attempts", notOpened);

            failure(db, "payment_attempts", with(notOpened, Map.of("amount", "0.00")), "23514", "ck_payment_attempts_amount");
            failure(db, "payment_attempts", with(notOpened, Map.of("currency", "'USD'")), "23514",
                    "ck_payment_attempts_currency");
            failure(db, "payment_attempts", with(notOpened, Map.of("state", "'FAILED'")), "23514",
                    "ck_payment_attempts_state");
            failure(db, "payment_attempts", attempt(orderY, "'OPEN'", "NULL"), "23514", "ck_payment_attempts_open");
            insert(db, "payment_attempts", attempt(orderX, "'NOT_OPENED'", "'http://gateway.mediwish.test/gateway/k'"));
            failure(db, "payment_attempts", with(notOpened, Map.of("merchant_reference", notOpened.get("merchant_reference"))),
                    "23505", "uk_payment_attempts_reference");
            failure(db, "payment_attempts", with(notOpened, Map.of("attempt_key", notOpened.get("attempt_key"))), "23505",
                    "uk_payment_attempts_key");
            failure(db, "payment_attempts", attempt("'" + UUID.randomUUID() + "'", "'NOT_OPENED'", "NULL"), "23503",
                    "fk_payment_attempts_order");
            failure(db, "payment_attempts", attempt(orderX, "'UNKNOWN'", "NULL"), "23505", "uk_payment_attempts_live");
            failure(db, "payment_attempts", attempt(orderX, "'OPEN'", "'http://gateway.mediwish.test/gateway/k'"), "23505",
                    "uk_payment_attempts_live");

            insert(db, "payment_attempts", attempt(orderY, "'OPEN'", "'http://gateway.mediwish.test/gateway/y'"));
            insert(db, "payment_attempts", attempt(orderY, "'NOT_OPENED'", "NULL"));
            assertThat(db.single("SELECT count(*) FROM payment_attempts WHERE order_id = ?::uuid", Long.class,
                    orderY.replace("'", ""))).isEqualTo(2L);
        }
    }

    private static Map<String, String> account(UUID user) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("tracking_number", tracking());
        row.put("status", "'PLACED'");
        row.put("payment_method", "'COD'");
        row.put("customer_user_id", "'" + user + "'");
        row.put("guest_binding_hash", "NULL");
        row.put("guest_password_verifier", "NULL");
        row.put("placement_id", "'" + UUID.randomUUID() + "'");
        row.put("request_fingerprint", "'" + "f".repeat(64) + "'");
        row.put("recipient_name", "'Recipient'");
        row.put("mobile", "'01700000009'");
        row.put("address_line", "'House 1'");
        row.put("city", "'City'");
        row.put("items_total", "18.00");
        row.put("saving_total", "2.00");
        row.put("delivery_fee", "17.25");
        row.put("original_total", "35.25");
        row.put("priced_on", "DATE '2020-01-15'");
        row.put("placed_at", "now()");
        return row;
    }

    private static Map<String, String> guest(UUID placement, String fingerprint, String bindingHash) {
        var row = account(UUID.randomUUID());
        row.put("customer_user_id", "NULL");
        row.put("guest_binding_hash", "'" + bindingHash + "'");
        row.put("guest_password_verifier", VERIFIER);
        row.put("placement_id", "'" + placement + "'");
        row.put("request_fingerprint", "'" + fingerprint + "'");
        return row;
    }

    private static Map<String, String> line(String order, UUID product) {
        var row = new LinkedHashMap<String, String>();
        row.put("order_id", order);
        row.put("line_number", "1");
        row.put("item_type", "'PRODUCT'");
        row.put("item_id", "'" + product + "'");
        row.put("name", "'Synthetic Product'");
        row.put("generic_name", "'Synthetic generic'");
        row.put("sale_unit", "'1 piece'");
        row.put("require_validation", "false");
        row.put("quantity", "2");
        row.put("selling_price", "10.00");
        row.put("mrp", "12.00");
        row.put("unit_price", "9.00");
        row.put("unit_saving", "1.00");
        row.put("discount_id", "'" + UUID.randomUUID() + "'");
        row.put("discount_target_type", "'PRODUCT'");
        row.put("discount_kind", "'PERCENTAGE'");
        row.put("discount_value", "10.00");
        row.put("line_total", "18.00");
        return row;
    }

    /** A {@code payment_attempts} row per impl section 5 with a fresh id, key and reference. */
    private static Map<String, String> attempt(String order, String state, String gatewayUrl) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("order_id", order);
        row.put("attempt_key", "'" + UUID.randomUUID() + "'");
        row.put("request_fingerprint", "'" + "e".repeat(64) + "'");
        row.put("merchant_reference", "'MWP" + crockford(20) + "'");
        row.put("amount", "35.25");
        row.put("currency", "'BDT'");
        row.put("state", state);
        row.put("gateway_url", gatewayUrl);
        row.put("gateway_session", "NULL");
        row.put("created_at", "now()");
        row.put("updated_at", "now()");
        return row;
    }

    /** A copy with a fresh id, Tracking Number or reference and key, then the changes, so only they can fail. */
    private static Map<String, String> with(Map<String, String> base, Map<String, String> changes) {
        var row = new LinkedHashMap<>(base);
        row.put("id", "'" + UUID.randomUUID() + "'");
        if (base.containsKey("tracking_number")) {
            row.put("tracking_number", tracking());
            row.put("placement_id", "'" + UUID.randomUUID() + "'");
        } else {
            row.put("merchant_reference", "'MWP" + crockford(20) + "'");
            row.put("attempt_key", "'" + UUID.randomUUID() + "'");
        }
        row.putAll(changes);
        return row;
    }

    private static String tracking() {
        return "'MW-" + crockford(4) + "-" + crockford(4) + "'";
    }

    private static String crockford(int length) {
        String alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        var symbols = new StringBuilder();
        for (int i = 0; i < length; i++) symbols.append(alphabet.charAt(ThreadLocalRandom.current().nextInt(alphabet.length())));
        return symbols.toString();
    }

    private static String suffix() { return crockford(8); }

    /** A synthetic binding value: 32 random bytes as 43 Base64url characters (Ticket 25's cookie shape). */
    private static String binding() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** Lower-case SHA-256 hex of the UTF-8 bytes, computed here so the golden value does not depend on main code. */
    private static String sha256(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    private static void insert(TestDatabase db, String table, Map<String, String> row) throws SQLException {
        db.update("INSERT INTO " + table + "(" + String.join(",", row.keySet()) + ") VALUES("
                + String.join(",", row.values()) + ")");
    }

    private static void failure(TestDatabase db, String table, Map<String, String> row, String state, String constraint) {
        assertThatThrownBy(() -> insert(db, table, row)).as(constraint).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }

    /** Every row as text, without Ticket 32's {@code orders.guest_email}, which the later 032 upgrade adds as null. */
    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT (to_jsonb(r) - 'guest_email')::text FROM " + table + " r ORDER BY 1",
                r -> r.getString(1));
    }

    private static UUID user(TestDatabase db) throws Exception {
        UUID id = UUID.randomUUID();
        String mobile = "017" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
        db.update("WITH u AS (INSERT INTO users(id,username,mobile,password_hash,created_at) VALUES(?,?,?,'synthetic-verifier',now()) "
                + "RETURNING id) INSERT INTO user_roles(user_id,role) SELECT id,'CUSTOMER' FROM u", id, "migration_" + id, mobile);
        return id;
    }

    /** {@code beforeChangeset} stops just before 027 by its own id, as {@code OrderMigrationIT} does for 025. */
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
                    assertThat(index).as("changeset " + CHANGESET + " exists").isLessThan(changes.size());
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
