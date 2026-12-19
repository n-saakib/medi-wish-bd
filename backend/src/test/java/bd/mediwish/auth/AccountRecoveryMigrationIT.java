package bd.mediwish.auth;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Changeset 024: fresh install, upgrade from the changeset before it, every constraint and the live-code index. */
@Tag("integration") @Tag("migration")
class AccountRecoveryMigrationIT {
    private static final String CHANGESET = "024-account-recovery";
    private static final String HASH = "a".repeat(64);

    @Test
    void theCompleteChangelogInstallsOnAnEmptySchema() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id=?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM account_recovery_checks", Long.class)).isZero();
        }
    }

    @Test
    void upgradeFromImmediatelyBefore024PreservesEveryExistingFixtureRow() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id=?", Long.class, CHANGESET)).isZero();
            UUID user = user(db, "01700000001"), session = UUID.randomUUID();
            db.update("INSERT INTO user_sessions(id,user_id,created_at,expires_at,last_used_at) VALUES(?,?,now(),now()+interval '30 days',now())", session, user);
            db.update("INSERT INTO current_password_attempt_limits(user_id,window_started_at,attempts) VALUES(?,now(),1)", user);
            db.update("INSERT INTO security_audit_events(id,occurred_at,event_type,subject_user_id) VALUES(?,now(),'CURRENT_PASSWORD_FAILED',?)", UUID.randomUUID(), user);
            var tables = List.of("users", "user_roles", "user_sessions", "current_password_attempt_limits", "security_audit_events");
            var before = new HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));
            migrate(db, false);
            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM account_recovery_checks", Long.class)).isZero();
        }
    }

    @Test
    void constraintsBoundEveryCheckShapeAndTheLiveCodeIndexAllowsOnePerTarget() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID actor = user(db, "01700000001"), target = user(db, "01700000002");
            Map<String, String> verified = row(actor, target);
            insert(db, verified);
            insert(db, with(row(actor, target), Map.of("outcome", "'NOT_VERIFIED'", "code_hash", "NULL", "code_expires_at", "NULL")));
            insert(db, with(row(actor, target), Map.of("code_hash", "NULL", "completed_at", "now()+interval '1 minute'")));

            check(db, with(verified, Map.of("method", "'PHONE_CALL'")), "ck_account_recovery_checks_method");
            check(db, with(verified, Map.of("outcome", "'MAYBE'")), "ck_account_recovery_checks_outcome");
            check(db, with(verified, Map.of("code_hash", "'" + "A".repeat(64) + "'")), "ck_account_recovery_checks_hash");
            for (String count : List.of("-1", "6")) check(db, with(verified, Map.of("wrong_codes", count, "code_hash", "NULL")), "ck_account_recovery_checks_wrong");
            check(db, with(verified, Map.of("target_user_id", "'" + actor + "'", "code_hash", "NULL")), "ck_account_recovery_checks_not_self");
            for (var change : List.of(Map.of("code_expires_at", "NULL"), Map.of("code_expires_at", "NULL", "code_hash", "NULL", "wrong_codes", "1"),
                    Map.of("code_hash", "NULL", "code_expires_at", "NULL", "completed_at", "now()")))
                check(db, with(verified, with(change, Map.of("outcome", "'NOT_VERIFIED'"))), "ck_account_recovery_checks_unverified");
            check(db, with(verified, Map.of("code_expires_at", "NULL", "code_hash", "NULL")), "ck_account_recovery_checks_verified");
            check(db, with(verified, Map.of("code_expires_at", "now()-interval '1 minute'", "code_hash", "NULL")), "ck_account_recovery_checks_verified");
            check(db, with(verified, Map.of("completed_at", "now()+interval '1 minute'")), "ck_account_recovery_checks_completed");
            check(db, with(verified, Map.of("code_hash", "NULL", "completed_at", "now()-interval '1 minute'")), "ck_account_recovery_checks_completed");

            unique(db, row(actor, target), "uq_account_recovery_checks_live_code");
            var reused = with(row(actor, target), Map.of("code_hash", "NULL", "command_id", "'" + verified.get("command_id").replace("'", "") + "'"));
            unique(db, reused, "uq_account_recovery_checks_command");
            insert(db, with(row(actor, user(db, "01700000003")), Map.of()));

            db.update("DELETE FROM users WHERE id=?", target);
            assertThat(db.single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id IS NULL AND actor_user_id=?", Long.class, actor)).isEqualTo(3);
            db.update("DELETE FROM users WHERE id=?", actor);
            assertThat(db.single("SELECT count(*) FROM account_recovery_checks WHERE actor_user_id IS NULL", Long.class)).isEqualTo(4);
        }
    }

    private static Map<String, String> row(UUID actor, UUID target) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("command_id", "'" + UUID.randomUUID() + "'");
        row.put("occurred_at", "now()");
        row.put("actor_user_id", "'" + actor + "'");
        row.put("target_user_id", "'" + target + "'");
        row.put("method", "'VIDEO_CALL'");
        row.put("outcome", "'VERIFIED'");
        row.put("request_id", "'migration-check'");
        row.put("code_hash", "'" + HASH + "'");
        row.put("code_expires_at", "now()+interval '30 minutes'");
        row.put("wrong_codes", "0");
        row.put("completed_at", "NULL");
        return row;
    }

    /** A copy with changes and fresh ids, so only the changed values can fail. */
    private static Map<String, String> with(Map<String, String> base, Map<String, String> changes) {
        var row = new LinkedHashMap<>(base);
        if (base.containsKey("id")) {
            row.put("id", "'" + UUID.randomUUID() + "'");
            row.put("command_id", "'" + UUID.randomUUID() + "'");
        }
        row.putAll(changes);
        return row;
    }

    private static void insert(TestDatabase db, Map<String, String> row) throws SQLException {
        db.update("INSERT INTO account_recovery_checks(" + String.join(",", row.keySet()) + ") VALUES("
                + String.join(",", row.values()) + ")");
    }

    private static void check(TestDatabase db, Map<String, String> row, String constraint) {
        failure(db, row, "23514", constraint);
    }

    private static void unique(TestDatabase db, Map<String, String> row, String constraint) {
        failure(db, row, "23505", constraint);
    }

    private static void failure(TestDatabase db, Map<String, String> row, String state, String constraint) {
        assertThatThrownBy(() -> insert(db, row)).as(constraint).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }

    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        String row = table.equals("users") ? "(to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text" : "r::text";
        return db.query("SELECT " + row + " FROM " + table + " r ORDER BY 1", r -> r.getString(1));
    }

    private static UUID user(TestDatabase db, String mobile) throws Exception {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id,username,mobile,password_hash,created_at) VALUES(?,?,?,'synthetic-verifier',now()) RETURNING id) INSERT INTO user_roles(user_id,role) SELECT id,'CUSTOMER' FROM u",
                id, "migration_" + id, mobile);
        return id;
    }

    /** {@code beforeChangeset} stops just before 024 without naming the changeset before it, which may vary by merge order. */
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
