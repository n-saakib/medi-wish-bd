package bd.mediwish.auth;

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
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Changeset 010 (first-Admin bootstrap and security audit) on a database with a signed-in customer (Ticket 06). */
@Tag("integration")
@Tag("regression")
class StaffBootstrapMigrationIT {
    private static final int CHANGESETS_BEFORE_STAFF_BOOTSTRAP = 9;
    private static final String REFRESH_TOKEN = "migration-refresh-token-synthetic-000000000";

    @Test
    void anExistingCustomerSessionSurvivesAndTheNewConstraintsHold() throws Exception {
        try (var database = TestDatabase.create()) {
            update(database, CHANGESETS_BEFORE_STAFF_BOOTSTRAP);
            UUID userId = UUID.randomUUID();
            UUID sessionId = UUID.randomUUID();
            database.update("INSERT INTO users (id, username, mobile, email, password_hash, "
                    + "created_at) VALUES (?, 'migration_customer', '01700009999', NULL, ?, now())", userId,
                    Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8().encode("Migration-Only-Password-1"));
            database.update("INSERT INTO user_roles (user_id, role) VALUES (?, 'CUSTOMER')", userId);
            database.update("INSERT INTO user_sessions (id, user_id, created_at, expires_at, last_used_at) "
                    + "VALUES (?, ?, now(), now() + interval '30 days', now())", sessionId, userId);
            database.update("INSERT INTO user_session_refresh_tokens (id, session_id, generation, token_hash, "
                    + "issued_at, expires_at) VALUES (?, ?, 0, ?, now(), now() + interval '30 days')",
                    UUID.randomUUID(), sessionId, RefreshTokenHasher.hash(REFRESH_TOKEN));

            try (var app = TestApplication.start(database.applicationProperties())) {
                var csrf = app.send("GET", "/api/auth/csrf", Map.of(), null);
                String token = (String) json(csrf).get("csrfToken");
                var response = app.send("POST", "/api/auth/refresh", Map.of(
                        "Cookie", "MW_REFRESH=" + REFRESH_TOKEN + "; XSRF-TOKEN=" + token,
                        "X-XSRF-TOKEN", token, "Origin", AuthApi.ALLOWED_ORIGIN), null);
                assertThat(response.statusCode()).isEqualTo(200);
                assertThat(json(response)).containsOnlyKeys("accessToken", "tokenType", "expiresIn", "user");
            }
            assertRejected(database, "INSERT INTO staff_bootstrap (id, super_admin_user_id, provisioned_at) "
                    + "VALUES (2, NULL, now())");
            database.update("INSERT INTO staff_bootstrap (id, super_admin_user_id, provisioned_at) "
                    + "VALUES (1, ?, now())", userId);
            assertRejected(database, "INSERT INTO staff_bootstrap (id, super_admin_user_id, provisioned_at) "
                    + "VALUES (1, NULL, now())");
            database.update("INSERT INTO security_audit_events (id, occurred_at, event_type, subject_user_id) "
                    + "VALUES (?, now(), 'FIRST_ADMIN_PROVISIONED', ?)", UUID.randomUUID(), userId);
            assertRejected(database, "INSERT INTO security_audit_events (id, occurred_at, event_type, subject_user_id) "
                    + "VALUES ('" + UUID.randomUUID() + "', now(), 'EMAIL_CHANGED', '" + UUID.randomUUID() + "')");
            database.update("DELETE FROM users WHERE id = ?", userId);
            assertThat(database.single("SELECT count(*) FROM staff_bootstrap WHERE super_admin_user_id IS NULL",
                    Long.class)).isOne();
            assertThat(database.single("SELECT count(*) FROM security_audit_events WHERE subject_user_id IS NULL",
                    Long.class)).isOne();
        }
    }

    private static void assertRejected(TestDatabase database, String sql) {
        assertThatThrownBy(() -> database.update(sql)).as(sql).isInstanceOf(SQLException.class);
    }

    /** Applies the first {@code count} changesets of the master changelog directly, without the application. */
    private static void update(TestDatabase database, int count) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(Thread.currentThread().getContextClassLoader());
             Connection connection = database.connect()) {
            var liquibaseDatabase = DatabaseFactory.getInstance()
                    .findCorrectDatabaseImplementation(new JdbcConnection(connection));
            liquibaseDatabase.setDefaultSchemaName(database.schema());
            liquibaseDatabase.setLiquibaseSchemaName(database.schema());
            new Liquibase("db/changelog/db.changelog-master.yaml", resources, liquibaseDatabase)
                    .update(count, new Contexts(), new LabelExpression());
        }
    }
}
