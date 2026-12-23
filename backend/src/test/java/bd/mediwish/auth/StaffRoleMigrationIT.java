package bd.mediwish.auth;

import bd.mediwish.testsupport.Migrations;
import bd.mediwish.testsupport.OrderRows;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static bd.mediwish.testsupport.Migrations.refused;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Users across the changelog: the upgrade of real old rows, the commit-time exactly-one-role invariant, and what the
 * database refuses for a User and the rows that point at one. All tests but the first share one migrated schema and
 * create their own Users.
 */
@Tag("integration")
@Tag("regression")
@Tag("migration")
class StaffRoleMigrationIT {
    private static final String CUSTOMER_REFRESH = "staff-role-migration-customer-refresh-synthetic";
    private static final String ADMIN_REFRESH = "staff-role-migration-admin-refresh-synthetic";
    private static final String PASSWORD = "Legacy-Migration-Only-9!";
    private static final String CODE_HASH = "a".repeat(64);

    private static TestDatabase shared;

    @BeforeAll
    static void migrateTheSharedSchema() throws Exception {
        shared = TestDatabase.create();
        Migrations.applyAll(shared);
    }

    @AfterAll
    static void dropTheSharedSchema() throws SQLException {
        if (shared != null) shared.close();
    }

    /** A {@code 003} Customer and the identifier it signs in with after the upgrade. */
    private record Customer(UUID id, String username, String mobile, String email, String identifier) {
    }

    @Test
    void existingUsersKeepTheirHighestRoleWithoutChangingBootstrapSessionsOrAudit() throws Exception {
        try (var db = TestDatabase.create()) {
            String hash = Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8().encode(PASSWORD);
            Migrations.applyThrough(db, "003-customer-java-owned-values");
            var customers = List.of(
                    new Customer(UUID.randomUUID(), "legacy_migration_customer", "+8801700001234",
                            "legacy-customer@example.invalid", "legacy-customer@example.invalid"),
                    new Customer(UUID.randomUUID(), "legacy_migration_customer_two", "+8801700001235", null,
                            "legacy_migration_customer_two"),
                    new Customer(UUID.randomUUID(), "legacy_migration_customer_three", "+8801700001236",
                            "Legacy.Case.Customer@Example.Invalid", "legacy.case.customer@example.invalid"));
            var identities = new ArrayList<String>();
            int day = 3;
            for (var customer : customers) {
                db.update("INSERT INTO customers(id, username, mobile, email, password_hash, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?)", customer.id(), customer.username(), customer.mobile(),
                        customer.email(), hash, OffsetDateTime.of(2024, 2, day++, 4, 5, 6, 0, ZoneOffset.UTC));
                identities.add(identity(db, "customers", customer.id()));
            }

            Migrations.applyBefore(db, "010-staff-bootstrap-and-audit");
            signedIn(db, customers.getFirst().id(), CUSTOMER_REFRESH);

            Migrations.applyBefore(db, "011-staff-role-changes");
            var roles = List.of(List.of("CUSTOMER"), List.of("CUSTOMER", "DELIVERY_PERSON"),
                    List.of("CUSTOMER", "MODERATOR", "DELIVERY_PERSON"), List.of("DELIVERY_PERSON", "MODERATOR"),
                    List.of("CUSTOMER", "ADMIN"), List.of("CUSTOMER", "MODERATOR", "ADMIN"), List.<String>of());
            var expected = List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "MODERATOR", "ADMIN", "ADMIN",
                    "CUSTOMER");
            var ids = new ArrayList<UUID>();
            for (int i = 0; i < roles.size(); i++) {
                UUID id = UUID.randomUUID();
                ids.add(id);
                db.update("INSERT INTO users(id, username, mobile, password_hash, created_at) VALUES (?, ?, ?, ?, now())",
                        id, "upgrade_role_" + i, "0170000910" + i, hash);
                for (var role : roles.get(i)) db.update("INSERT INTO user_roles(user_id, role) VALUES (?, ?)", id, role);
            }
            UUID admin = ids.get(4);
            db.update("INSERT INTO staff_bootstrap(id, super_admin_user_id, provisioned_at) VALUES (1, ?, now())", admin);
            signedIn(db, admin, ADMIN_REFRESH);
            db.update("INSERT INTO security_audit_events(id, occurred_at, event_type, subject_user_id) "
                    + "VALUES (?, now(), 'FIRST_ADMIN_PROVISIONED', ?)", UUID.randomUUID(), admin);
            var untouched = Migrations.columns(db);
            untouched.keySet().retainAll(Set.of("staff_bootstrap", "user_sessions", "user_session_refresh_tokens",
                    "security_audit_events"));
            var before = Migrations.rows(db, untouched);

            try (var app = TestApplication.start(db.applicationProperties())) {
                var softly = new SoftAssertions();
                softly.assertThat(Migrations.rows(db, untouched)).as("bootstrap, sessions, tokens and audit")
                        .isEqualTo(before);
                for (int i = 0; i < customers.size(); i++) {
                    var customer = customers.get(i);
                    softly.assertThat(identity(db, "users", customer.id()))
                            .as("%s keeps its identity, verifier and time", customer.username())
                            .isEqualTo(identities.get(i));
                    softly.assertThat(rolesOf(db, customer.id())).as("role of %s", customer.username())
                            .containsExactly("CUSTOMER");
                }
                for (int i = 0; i < ids.size(); i++) {
                    softly.assertThat(rolesOf(db, ids.get(i))).as("role of a User who had %s", roles.get(i))
                            .containsExactly(expected.get(i));
                    softly.assertThat(db.single("SELECT roles_version FROM users WHERE id = ?", Long.class, ids.get(i)))
                            .as("roles_version of a User who had %s", roles.get(i)).isZero();
                }
                softly.assertThat(db.single("SELECT count(*) FROM user_role_changes", Long.class))
                        .as("role changes written by the upgrade").isZero();
                softly.assertThat(db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? "
                                + "AND tablename = 'users' AND indexdef LIKE '%email%'", row -> row.getString(1),
                                db.schema())).as("one unique case-insensitive email index serves the rule and the lookup")
                        .singleElement().asString().startsWith("CREATE UNIQUE INDEX uk_users_email_upper ON")
                        .endsWith("USING btree (upper((email)::text))");
                softly.assertAll();

                for (var customer : customers) {
                    var login = app.send("POST", "/api/auth/login", Map.of("Content-Type", "application/json"),
                            "{\"identifier\":\"%s\",\"password\":\"%s\"}".formatted(customer.identifier(), PASSWORD));
                    assertThat(login.statusCode()).as("login of %s", customer.username()).isEqualTo(200);
                    assertThat(json(login).get("tokenType")).isEqualTo("Bearer");
                    assertThat(login.headers().allValues("Set-Cookie")).as("refresh cookie of %s", customer.username())
                            .anySatisfy(cookie -> assertThat(cookie).startsWith("MW_REFRESH=")
                                    .contains("Path=/api/auth", "HttpOnly", "SameSite=Lax"));
                    var own = app.send("GET", "/api/user/me",
                            Map.of("Authorization", "Bearer " + json(login).get("accessToken")), null);
                    assertThat(own.statusCode()).as("own data of %s", customer.username()).isEqualTo(200);
                    assertThat(json(own)).as("own data of %s", customer.username())
                            .containsOnlyKeys("username", "mobile", "email", "role")
                            .containsEntry("username", customer.username()).containsEntry("mobile", customer.mobile())
                            .containsEntry("email", customer.email()).containsEntry("role", "CUSTOMER");
                }

                renew(app, "the Customer", CUSTOMER_REFRESH);
                assertThat(db.single("SELECT consumed_at IS NOT NULL FROM user_session_refresh_tokens "
                        + "WHERE token_hash = ?", Boolean.class, RefreshTokenHasher.hash(CUSTOMER_REFRESH)))
                        .as("the Customer's old token is consumed").isTrue();
                String adminToken = renew(app, "the Admin", ADMIN_REFRESH);
                app.restart();
                var staff = app.send("GET", "/api/staff/me", Map.of("Authorization", "Bearer " + adminToken), null);
                assertThat(staff.statusCode()).as("the Admin's staff profile").isEqualTo(200);
                assertThat(json(staff)).containsEntry("roles", List.of("ADMIN")).containsEntry("superAdmin", true);
            }
        }
    }

    @Test
    void everyCommittedUserHasOneRoleIncludingAfterDeletingAndRekeying() throws Exception {
        var db = shared;
        assertThatThrownBy(() -> transaction(db, "INSERT INTO users(id,username,mobile,password_hash,created_at) "
                + "VALUES ('" + UUID.randomUUID() + "','no_role','01700009001','synthetic',now())"))
                .isInstanceOf(SQLException.class).hasMessageContaining("user_role_required");
        UUID id = UUID.randomUUID();
        transaction(db, "INSERT INTO users(id,username,mobile,password_hash,created_at) "
                + "VALUES ('" + id + "','one_role','01700009002','synthetic',now())",
                "INSERT INTO user_roles(user_id,role) VALUES ('" + id + "','CUSTOMER')");
        assertThatThrownBy(() -> transaction(db, "DELETE FROM user_roles WHERE user_id='" + id + "'"))
                .isInstanceOf(SQLException.class).hasMessageContaining("user_role_required");
        assertThatThrownBy(() -> transaction(db, "DELETE FROM user_roles WHERE user_id='" + id + "'",
                "UPDATE users SET id='" + UUID.randomUUID() + "' WHERE id='" + id + "'"))
                .isInstanceOf(SQLException.class).hasMessageContaining("user_role_required");
        assertThatThrownBy(() -> transaction(db,
                "UPDATE users SET id='" + UUID.randomUUID() + "' WHERE id='" + id + "'"))
                .isInstanceOf(SQLException.class).hasMessageNotContaining("user_role_required");
        transaction(db, "DELETE FROM user_roles WHERE user_id='" + id + "'",
                "INSERT INTO user_roles(user_id,role) VALUES ('" + id + "','MODERATOR')");
        assertThatThrownBy(() -> db.update("INSERT INTO user_roles(user_id,role) VALUES (?,'ADMIN')", id))
                .isInstanceOf(SQLException.class).hasMessageContaining("pk_user_roles");
        assertThatThrownBy(() -> db.update("UPDATE user_roles SET role='UNKNOWN' WHERE user_id=?", id))
                .isInstanceOf(SQLException.class).hasMessageContaining("ck_user_roles_role");
        db.update("DELETE FROM users WHERE id=?", id);
        assertThat(db.single("SELECT count(*) FROM user_roles WHERE user_id=?", Long.class, id)).isZero();
    }

    /** An operator's SQL session need not have the application's schema on its search path (fixed forward by 014). */
    @Test
    void theRoleCheckReadsItsOwnSchemaWhateverTheSessionSearchPath() throws Exception {
        var db = shared;
        String schema = db.schema(), elsewhere = "SET search_path TO pg_catalog";
        assertThatThrownBy(() -> transaction(db, elsewhere, "INSERT INTO " + schema + ".users(id,username,mobile,"
                + "password_hash,created_at) VALUES ('" + UUID.randomUUID() + "','path_no_role',"
                + "'01700009003','synthetic',now())"))
                .isInstanceOf(SQLException.class).hasMessageContaining("every User needs a role")
                .extracting(error -> ((SQLException) error).getSQLState()).isEqualTo("23514");
        UUID id = UUID.randomUUID();
        transaction(db, elsewhere, "INSERT INTO " + schema + ".users(id,username,mobile,password_hash,"
                + "created_at) VALUES ('" + id + "','path_role','01700009004','synthetic',now())",
                "INSERT INTO " + schema + ".user_roles(user_id,role) VALUES ('" + id + "','CUSTOMER')");
        transaction(db, elsewhere, "DELETE FROM " + schema + ".user_roles WHERE user_id='" + id + "'",
                "INSERT INTO " + schema + ".user_roles(user_id,role) VALUES ('" + id + "','MODERATOR')");
        assertThat(db.single("SELECT role FROM user_roles WHERE user_id=?", String.class, id)).isEqualTo("MODERATOR");
        assertThatThrownBy(() -> transaction(db, elsewhere,
                "DELETE FROM " + schema + ".user_roles WHERE user_id='" + id + "'"))
                .isInstanceOf(SQLException.class).hasMessageContaining("every User needs a role");
        assertThat(db.single("SELECT array_to_string(proconfig,';') FROM pg_proc WHERE oid=to_regprocedure(?)",
                String.class, schema + ".user_role_required()")).isEqualTo("search_path=" + schema + ", pg_temp");
    }

    @Test
    void profileAttemptLimitAndAddressConstraintsRefuseInvalidRows() throws Exception {
        var db = shared;
        UUID first = OrderRows.user(db, "CUSTOMER"), second = OrderRows.user(db, "CUSTOMER");
        var softly = new SoftAssertions();
        softly.assertThat(db.single("SELECT account_state || ' ' || profile_version FROM users WHERE id = ?",
                String.class, first)).as("a new User's state and profile version").isEqualTo("ACTIVE 0");
        refused(softly, "an unknown account state",
                () -> db.update("UPDATE users SET account_state = 'UNKNOWN' WHERE id = ?", first),
                "23514", "ck_users_account_state");
        refused(softly, "a null profile version",
                () -> db.update("UPDATE users SET profile_version = NULL WHERE id = ?", first),
                "23502", "profile_version");

        String counter = "INSERT INTO current_password_attempt_limits(user_id, window_started_at, attempts) "
                + "VALUES (?, now(), ?)";
        refused(softly, "a counter at zero", () -> db.update(counter, first, 0),
                "23514", "ck_current_password_attempt_limits_attempts");
        refused(softly, "a counter for an unknown User", () -> db.update(counter, UUID.randomUUID(), 1),
                "23503", "current_password_attempt_limits_user_id_fkey");
        softly.assertThat(db.update(counter, first, 1)).as("a first counter").isOne();
        refused(softly, "a second counter", () -> db.update(counter, first, 2),
                "23505", "current_password_attempt_limits_pkey");

        UUID address = UUID.randomUUID();
        softly.assertThat(insertAddress(db, first, address, true)).as("a default address").isOne();
        softly.assertThat(insertAddress(db, second, address, true)).as("the same address id for another User").isOne();
        refused(softly, "a second default address", () -> insertAddress(db, first, UUID.randomUUID(), true),
                "23505", "uq_saved_addresses_default");
        refused(softly, "the same address id again", () -> insertAddress(db, first, address, false),
                "23505", "pk_saved_addresses");
        refused(softly, "an address for an unknown User",
                () -> insertAddress(db, UUID.randomUUID(), UUID.randomUUID(), false),
                "23503", "fk_saved_addresses_user");

        var invalid = new LinkedHashMap<String, String>();
        invalid.put("mobile = '0170000000'", "ck_saved_addresses_mobile");
        invalid.put("mobile = '০১৭১১০০০০০০'", "ck_saved_addresses_mobile");
        invalid.put("recipient_name = ' '", "ck_saved_addresses_recipient_name");
        invalid.put("address_line = ' '", "ck_saved_addresses_address_line");
        invalid.put("city = ' '", "ck_saved_addresses_city");
        invalid.put("version = -1", "ck_saved_addresses_version");
        for (var change : invalid.entrySet()) {
            refused(softly, "an address with " + change.getKey(), () -> updateAddress(db, first, change.getKey()),
                    "23514", change.getValue());
        }
        for (var change : List.of("label = repeat('x', 41)", "recipient_name = repeat('x', 101)",
                "address_line = repeat('x', 201)", "city = repeat('x', 61)", "mobile = repeat('1', 12)")) {
            refused(softly, "an address with " + change, () -> updateAddress(db, first, change), "22001", null);
        }
        for (var column : List.of("user_id", "id", "recipient_name", "mobile", "address_line", "city", "is_default",
                "version", "created_at", "updated_at")) {
            refused(softly, "an address without " + column, () -> updateAddress(db, first, column + " = NULL"),
                    "23502", column);
        }
        UUID defaulted = UUID.randomUUID();
        db.update("INSERT INTO saved_addresses(user_id, id, recipient_name, mobile, address_line, city, created_at, "
                + "updated_at) VALUES (?, ?, 'Synthetic Recipient', '01700000000', 'Synthetic Road', 'Synthetic City', "
                + "now(), now())", second, defaulted);
        softly.assertThat(db.single("SELECT is_default::text || ' ' || version FROM saved_addresses "
                + "WHERE user_id = ? AND id = ?", String.class, second, defaulted))
                .as("is_default and version of an address that names neither").isEqualTo("false 0");

        refused(softly, "an address change without a User",
                () -> db.update("INSERT INTO saved_address_changes(id, changed_at) VALUES (?, now())",
                        UUID.randomUUID()), "23502", "user_id");
        refused(softly, "an address change without a time",
                () -> db.update("INSERT INTO saved_address_changes(id, user_id) VALUES (?, ?)", UUID.randomUUID(),
                        first), "23502", "changed_at");
        refused(softly, "an address inserted without an id", () -> db.update("INSERT INTO saved_addresses(user_id, "
                + "recipient_name, mobile, address_line, city, created_at, updated_at) VALUES (?, "
                + "'Synthetic Recipient', '01700000000', 'Synthetic Road', 'Synthetic City', now(), now())", second),
                "23502", "\"id\"");
        softly.assertThat(updateAddress(db, first, "label = repeat('x', 40), recipient_name = repeat('x', 100), "
                + "address_line = repeat('x', 200), city = repeat('x', 60), version = 9223372036854775807"))
                .as("the longest texts and the highest version").isOne();
        // One default per User, whatever the labels and versions of the two rows.
        for (String[] pair : new String[][]{{"'Edited default'", "3", "'Other default'", "7"},
                {"NULL", "0", "'Other default'", "7"}, {"'Edited default'", "3", "NULL", "0"}}) {
            softly.assertThat(updateAddress(db, first, "label = " + pair[0] + ", version = " + pair[1])).isOne();
            refused(softly, "a second default labelled " + pair[2] + " beside one labelled " + pair[0],
                    () -> db.update("INSERT INTO saved_addresses(user_id, id, label, recipient_name, mobile, "
                            + "address_line, city, is_default, version, created_at, updated_at) VALUES (?, "
                            + "gen_random_uuid(), " + pair[2] + ", 'Synthetic Recipient', '01700000000', "
                            + "'Synthetic Road', 'Synthetic City', TRUE, " + pair[3] + ", now(), now())", first),
                    "23505", "uq_saved_addresses_default");
        }
        UUID change = UUID.randomUUID();
        String insertChange = "INSERT INTO saved_address_changes(id, user_id, changed_at) VALUES (?, ?, now())";
        db.update(insertChange, change, first);
        refused(softly, "a second address change with the same id",
                () -> db.update(insertChange, change, first), "23505", "pk_saved_address_changes");
        refused(softly, "an address change of an unknown User",
                () -> db.update(insertChange, UUID.randomUUID(), UUID.randomUUID()), "23503",
                "fk_saved_address_changes_user");
        softly.assertAll();
    }

    @Test
    void closureConstraintsRefuseInvalidRows() throws Exception {
        var db = shared;
        UUID active = OrderRows.user(db, "CUSTOMER"), withTime = OrderRows.user(db, "CUSTOMER"),
                withoutTime = OrderRows.user(db, "CUSTOMER"), closed = closedUser(db);
        var softly = new SoftAssertions();
        softly.assertThat(db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED', closure_requested_at = now() "
                + "WHERE id = ?", withTime)).as("a closing row with a time").isOne();
        softly.assertThat(db.update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?", withoutTime))
                .as("a closing row without a time").isOne();

        refused(softly, "a request time on an Active row",
                () -> db.update("UPDATE users SET closure_requested_at = now() WHERE id = ?", active),
                "23514", "ck_users_closure_requested");
        refused(softly, "a closing row made Active with its time",
                () -> db.update("UPDATE users SET account_state = 'ACTIVE', closure_requested_at = now() WHERE id = ?",
                        withTime), "23514", "ck_users_closure_requested");
        refused(softly, "a new Active row with a request time",
                () -> db.update("INSERT INTO users(id, username, mobile, password_hash, created_at, account_state, "
                        + "closure_requested_at) VALUES (?, ?, '01700000009', 'synthetic-verifier', now(), 'ACTIVE', "
                        + "now())", UUID.randomUUID(), "migration_" + UUID.randomUUID()),
                "23514", "ck_users_closure_requested");

        refused(softly, "a closing time on an Active row",
                () -> db.update("UPDATE users SET closed_at = now() WHERE id = ?", active),
                "23514", "ck_users_closed_at");
        refused(softly, "a closing time on a closing row",
                () -> db.update("UPDATE users SET closed_at = now() WHERE id = ?", withTime),
                "23514", "ck_users_closed_at");
        refused(softly, "a Closed row without its closing time",
                () -> db.update("UPDATE users SET closed_at = NULL WHERE id = ?", closed),
                "23514", "ck_users_closed_at");

        refused(softly, "an Active row without a mobile",
                () -> db.update("UPDATE users SET mobile = NULL WHERE id = ?", active),
                "23514", "ck_users_mobile_present");
        refused(softly, "a closing row without a mobile",
                () -> db.update("UPDATE users SET mobile = NULL WHERE id = ?", withTime),
                "23514", "ck_users_mobile_present");
        refused(softly, "a new row without a mobile",
                () -> db.update("INSERT INTO users(id, username, password_hash, created_at) "
                        + "VALUES (?, ?, 'synthetic-verifier', now())", UUID.randomUUID(),
                        "migration_" + UUID.randomUUID()), "23514", "ck_users_mobile_present");

        for (var change : List.of("mobile = '01700000077'", "email = 'closed.probe@example.test'",
                "full_name = 'Synthetic Name'", "date_of_birth = DATE '1990-05-17'",
                "password_hash = 'synthetic-verifier'")) {
            refused(softly, "a Closed row given " + change.substring(0, change.indexOf(' ')),
                    () -> db.update("UPDATE users SET " + change + " WHERE id = ?", closed),
                    "23514", "ck_users_closed_profile");
        }
        softly.assertThat(db.single("SELECT password_hash FROM users WHERE id = ?", String.class, closed))
                .as("the refused probes changed nothing").isEqualTo("!closed");

        refused(softly, "an unknown account state",
                () -> db.update("UPDATE users SET account_state = 'DELETED' WHERE id = ?", active),
                "23514", "ck_users_account_state");

        db.update("UPDATE users SET closure_requested_at = TIMESTAMPTZ '2026-12-16 10:11:12.123456+00' WHERE id = ?",
                withTime);
        softly.assertThat(db.single("SELECT to_char(closure_requested_at AT TIME ZONE 'UTC', "
                + "'YYYY-MM-DD HH24:MI:SS.US') FROM users WHERE id = ?", String.class, withTime))
                .as("the request time to the microsecond").isEqualTo("2026-12-16 10:11:12.123456");
        softly.assertThat(db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND tablename = 'users' "
                        + "AND indexname = 'ix_users_closing'", row -> row.getString(1), db.schema()))
                .as("the partial index on waiting accounts").singleElement().asString()
                .contains("(id)", "WHERE", "account_state", "CLOSURE_REQUESTED");
        softly.assertAll();
    }

    @Test
    void recoveryCheckConstraintsRefuseInvalidRows() throws Exception {
        var db = shared;
        UUID actor = OrderRows.user(db, "ADMIN"), target = OrderRows.user(db, "CUSTOMER");
        var softly = new SoftAssertions();
        var verified = check(actor, target);
        softly.assertThat(recorded(db, verified)).as("a verified check").isOne();
        softly.assertThat(recorded(db, with(check(actor, target),
                Map.of("outcome", "'NOT_VERIFIED'", "code_hash", "NULL", "code_expires_at", "NULL"))))
                .as("a check that did not verify").isOne();
        softly.assertThat(recorded(db, with(check(actor, target),
                Map.of("code_hash", "NULL", "completed_at", "now()+interval '1 minute'"))))
                .as("a completed check").isOne();

        refusedCheck(softly, db, with(verified, Map.of("method", "'PHONE_CALL'")), "ck_account_recovery_checks_method");
        refusedCheck(softly, db, with(verified, Map.of("outcome", "'MAYBE'")), "ck_account_recovery_checks_outcome");
        refusedCheck(softly, db, with(verified, Map.of("code_hash", "'" + "A".repeat(64) + "'")),
                "ck_account_recovery_checks_hash");
        for (String count : List.of("-1", "6")) {
            refusedCheck(softly, db, with(verified, Map.of("wrong_codes", count, "code_hash", "NULL")),
                    "ck_account_recovery_checks_wrong");
        }
        refusedCheck(softly, db, with(verified, Map.of("target_user_id", "'" + actor + "'", "code_hash", "NULL")),
                "ck_account_recovery_checks_not_self");
        for (var change : List.of(Map.of("code_expires_at", "NULL"),
                Map.of("code_expires_at", "NULL", "code_hash", "NULL", "wrong_codes", "1"),
                Map.of("code_hash", "NULL", "code_expires_at", "NULL", "completed_at", "now()"))) {
            refusedCheck(softly, db, with(with(verified, change), Map.of("outcome", "'NOT_VERIFIED'")),
                    "ck_account_recovery_checks_unverified");
        }
        refusedCheck(softly, db, with(verified, Map.of("code_expires_at", "NULL", "code_hash", "NULL")),
                "ck_account_recovery_checks_verified");
        refusedCheck(softly, db,
                with(verified, Map.of("code_expires_at", "now()-interval '1 minute'", "code_hash", "NULL")),
                "ck_account_recovery_checks_verified");
        refusedCheck(softly, db, with(verified, Map.of("completed_at", "now()+interval '1 minute'")),
                "ck_account_recovery_checks_completed");
        refusedCheck(softly, db,
                with(verified, Map.of("code_hash", "NULL", "completed_at", "now()-interval '1 minute'")),
                "ck_account_recovery_checks_completed");

        refused(softly, "a second live code for one target", () -> recorded(db, check(actor, target)),
                "23505", "uq_account_recovery_checks_live_code");
        var reused = with(check(actor, target), Map.of("code_hash", "NULL"));
        reused.put("command_id", verified.get("command_id"));
        refused(softly, "a reused command id", () -> recorded(db, reused),
                "23505", "uq_account_recovery_checks_command");
        softly.assertThat(recorded(db, check(actor, OrderRows.user(db, "CUSTOMER"))))
                .as("a check for another target").isOne();
        softly.assertAll();
    }

    @Test
    void adminAccessAndAuditConstraintsRefuseInvalidRows() throws Exception {
        var db = shared;
        UUID actor = OrderRows.user(db, "ADMIN"), subject = OrderRows.user(db, "CUSTOMER");
        var softly = new SoftAssertions();
        UUID view = view(db, actor, subject), search = UUID.randomUUID();
        db.update("INSERT INTO admin_profile_access_events(id,occurred_at,actor_user_id,kind,data_groups,result_count,"
                + "filter_kind,request_id) VALUES(?,now(),?,'PROFILE_SEARCH','SUMMARY',1,'USERNAME',"
                + "'migration-search')", search, actor);

        refused(softly, "an access event of an unknown kind", () -> copy(db, view, "kind", "'UNKNOWN'"),
                "23514", "ck_admin_profile_access_kind");
        for (var change : Map.of("filter_kind", "'USERNAME'", "data_groups", "'SUMMARY'", "result_count", "1")
                .entrySet()) {
            refused(softly, "a view with " + change.getKey() + " " + change.getValue(),
                    () -> copy(db, view, change.getKey(), change.getValue()), "23514", "ck_admin_profile_access_view");
        }
        refused(softly, "a search with a subject", () -> copy(db, search, "subject_user_id", "'" + subject + "'::uuid"),
                "23514", "ck_admin_profile_access_search");
        for (String count : List.of("NULL", "-1", "51")) {
            refused(softly, "a search with result_count " + count, () -> copy(db, search, "result_count", count),
                    "23514", "ck_admin_profile_access_search");
        }
        refused(softly, "a search by an unknown filter", () -> copy(db, search, "filter_kind", "'UNKNOWN'"),
                "23514", "ck_admin_profile_access_search");
        refused(softly, "a search with a view's data groups",
                () -> copy(db, search, "data_groups", "'PROFILE,ADDRESSES'"),
                "23514", "ck_admin_profile_access_search");

        refused(softly, "an audit event for an unknown User",
                () -> db.update("INSERT INTO security_audit_events(id, occurred_at, event_type, subject_user_id) "
                        + "VALUES (?, now(), 'EMAIL_CHANGED', ?)", UUID.randomUUID(), UUID.randomUUID()),
                "23503", "fk_security_audit_events_subject");

        String change = "INSERT INTO user_role_changes(id, occurred_at, actor_user_id, target_user_id, old_role, "
                + "new_role) VALUES (?, now(), ?, ?, ?, ?)";
        softly.assertThat(db.update(change, UUID.randomUUID(), actor, subject, "CUSTOMER", "MODERATOR"))
                .as("Customer to Moderator").isOne();
        softly.assertThat(db.update(change, UUID.randomUUID(), actor, subject, "ADMIN", "CUSTOMER"))
                .as("Admin to Customer").isOne();
        refused(softly, "a change to an unknown role",
                () -> db.update(change, UUID.randomUUID(), actor, subject, "CUSTOMER", "SUPER_ADMIN"),
                "23514", "ck_user_role_changes_new_role");
        refused(softly, "a change from an unknown role",
                () -> db.update(change, UUID.randomUUID(), actor, subject, "OWNER", "CUSTOMER"),
                "23514", "ck_user_role_changes_old_role");
        refused(softly, "a change to the same role",
                () -> db.update(change, UUID.randomUUID(), actor, subject, "MODERATOR", "MODERATOR"),
                "23514", "ck_user_role_changes_changed");
        softly.assertAll();
    }

    @Test
    void deletingAUserKeepsTheEvidenceWithoutTheUser() throws Exception {
        var db = shared;
        UUID gone = OrderRows.user(db, "ADMIN"), other = OrderRows.user(db, "CUSTOMER");
        db.update("INSERT INTO staff_bootstrap(id, super_admin_user_id, provisioned_at) VALUES (1, ?, now())", gone);
        UUID audit = UUID.randomUUID();
        db.update("INSERT INTO security_audit_events(id, occurred_at, event_type, subject_user_id) "
                + "VALUES (?, now(), 'FIRST_ADMIN_PROVISIONED', ?)", audit, gone);
        UUID asSubject = view(db, other, gone), asActor = view(db, gone, other);
        var ofGone = check(other, gone);
        var byGone = check(gone, other);
        recorded(db, ofGone);
        recorded(db, byGone);
        UUID category = UUID.randomUUID(), product = UUID.randomUUID(), image = UUID.randomUUID();
        db.update("INSERT INTO product_categories(id, name, created_at, updated_at) "
                + "VALUES (?, 'Role migration category', now(), now())", category);
        db.update("INSERT INTO products(id, kind, name, sale_unit, category_id, created_at, updated_at) "
                + "VALUES (?, 'EQUIPMENT', 'Role migration product', '1 piece', ?, now(), now())", product, category);
        db.update("INSERT INTO product_images(id, product_id, object_key, content_type, byte_size, width, height, "
                + "sha256, display_order, created_at, updated_at, created_by, updated_by) "
                + "VALUES (?, ?, ?, 'image/jpeg', 100, 10, 10, ?, 0, now(), now(), ?, ?)", image, product,
                "products/" + product + "/" + image + ".jpg", CODE_HASH, gone, gone);
        insertAddress(db, gone, UUID.randomUUID(), true);
        insertAddress(db, other, UUID.randomUUID(), true);
        db.update("INSERT INTO saved_address_changes(id, user_id, changed_at) VALUES (?, ?, now())",
                UUID.randomUUID(), gone);
        db.update("INSERT INTO current_password_attempt_limits(user_id, window_started_at, attempts) "
                + "VALUES (?, now(), 1)", gone);

        db.update("DELETE FROM users WHERE id = ?", gone);

        var softly = new SoftAssertions();
        softly.assertThat(count(db, "staff_bootstrap WHERE id = 1 AND super_admin_user_id IS NULL"))
                .as("the bootstrap row stays without the User").isOne();
        softly.assertThat(count(db, "security_audit_events WHERE id = ? AND subject_user_id IS NULL", audit))
                .as("the audit event stays without the User").isOne();
        softly.assertThat(count(db, "admin_profile_access_events WHERE (id = ? AND subject_user_id IS NULL "
                        + "AND actor_user_id = ?) OR (id = ? AND actor_user_id IS NULL AND subject_user_id = ?)",
                asSubject, other, asActor, other)).as("both access events stay without the User").isEqualTo(2);
        softly.assertThat(count(db, "account_recovery_checks WHERE (command_id = " + ofGone.get("command_id")
                        + " AND target_user_id IS NULL AND actor_user_id = ?) OR (command_id = "
                        + byGone.get("command_id") + " AND actor_user_id IS NULL AND target_user_id = ?)",
                other, other)).as("both recovery checks stay without the User").isEqualTo(2);
        softly.assertThat(count(db, "product_images WHERE id = ? AND created_by IS NULL AND updated_by IS NULL", image))
                .as("the image stays without the User").isOne();
        softly.assertThat(count(db, "saved_addresses WHERE user_id = ?", gone)).as("the User's addresses").isZero();
        softly.assertThat(count(db, "saved_address_changes WHERE user_id = ?", gone))
                .as("the User's address changes").isZero();
        softly.assertThat(count(db, "current_password_attempt_limits WHERE user_id = ?", gone))
                .as("the User's attempt counter").isZero();
        softly.assertThat(count(db, "saved_addresses WHERE user_id = ?", other)).as("another User's address").isOne();
        softly.assertAll();
    }

    /** A session with one refresh token, as a signed-in User has it before the upgrade. */
    private static void signedIn(TestDatabase db, UUID user, String refreshToken) throws SQLException {
        UUID session = UUID.randomUUID();
        db.update("INSERT INTO user_sessions(id, user_id, created_at, expires_at, last_used_at) "
                + "VALUES (?, ?, now(), now() + interval '30 days', now())", session, user);
        db.update("INSERT INTO user_session_refresh_tokens(id, session_id, generation, token_hash, issued_at, "
                + "expires_at) VALUES (?, ?, 0, ?, now(), now() + interval '30 days')", UUID.randomUUID(), session,
                RefreshTokenHasher.hash(refreshToken));
    }

    /** Renews the session of an old refresh token and returns the new access token. */
    private static String renew(TestApplication app, String who, String refreshToken) throws Exception {
        String csrf = (String) json(app.send("GET", "/api/auth/csrf", Map.of(), null)).get("csrfToken");
        var renewed = app.send("POST", "/api/auth/refresh", Map.of(
                "Cookie", "MW_REFRESH=" + refreshToken + "; XSRF-TOKEN=" + csrf,
                "X-XSRF-TOKEN", csrf, "Origin", AuthApi.ALLOWED_ORIGIN), null);
        assertThat(renewed.statusCode()).as("%s's old token renews", who).isEqualTo(200);
        assertThat(json(renewed)).containsOnlyKeys("accessToken", "tokenType", "expiresIn", "user");
        return (String) json(renewed).get("accessToken");
    }

    private static String identity(TestDatabase db, String table, UUID id) throws SQLException {
        return db.single("SELECT ROW(id, username, mobile, email, password_hash, created_at)::text FROM " + table
                + " WHERE id = ?", String.class, id);
    }

    private static List<String> rolesOf(TestDatabase db, UUID user) throws SQLException {
        return db.query("SELECT role FROM user_roles WHERE user_id = ?", row -> row.getString(1), user);
    }

    private static int insertAddress(TestDatabase db, UUID user, UUID id, boolean isDefault) throws SQLException {
        return db.update("INSERT INTO saved_addresses(user_id,id,recipient_name,mobile,address_line,city,is_default,"
                + "created_at,updated_at) VALUES(?,?,'Synthetic Recipient','01700000000','Synthetic Road',"
                + "'Synthetic City',?,now(),now())", user, id, isDefault);
    }

    private static int updateAddress(TestDatabase db, UUID user, String assignment) throws SQLException {
        return db.update("UPDATE saved_addresses SET " + assignment + " WHERE user_id = ?", user);
    }

    private static UUID closedUser(TestDatabase db) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at, account_state, "
                + "closure_requested_at, closed_at) VALUES (?, ?, NULL, '!closed', now(), 'CLOSED', now(), now()) "
                + "RETURNING id) INSERT INTO user_roles(user_id, role) SELECT id, 'CUSTOMER' FROM u",
                id, "closed:" + id.toString().replace("-", ""));
        return id;
    }

    /** A verified recovery check with a live code, as SQL literals. */
    private static Map<String, String> check(UUID actor, UUID target) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("command_id", "'" + UUID.randomUUID() + "'");
        row.put("occurred_at", "now()");
        row.put("actor_user_id", "'" + actor + "'");
        row.put("target_user_id", "'" + target + "'");
        row.put("method", "'VIDEO_CALL'");
        row.put("outcome", "'VERIFIED'");
        row.put("request_id", "'migration-check'");
        row.put("code_hash", "'" + CODE_HASH + "'");
        row.put("code_expires_at", "now()+interval '30 minutes'");
        row.put("wrong_codes", "0");
        row.put("completed_at", "NULL");
        return row;
    }

    /** A copy with changes and fresh ids, so only the changed values can fail. */
    private static Map<String, String> with(Map<String, String> base, Map<String, String> changes) {
        var row = new LinkedHashMap<>(base);
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("command_id", "'" + UUID.randomUUID() + "'");
        row.putAll(changes);
        return row;
    }

    private static int recorded(TestDatabase db, Map<String, String> check) throws SQLException {
        return OrderRows.insert(db, "account_recovery_checks", check);
    }

    private static void refusedCheck(SoftAssertions softly, TestDatabase db, Map<String, String> check,
            String constraint) {
        refused(softly, "a recovery check against " + constraint, () -> recorded(db, check), "23514", constraint);
    }

    private static UUID view(TestDatabase db, UUID actor, UUID subject) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO admin_profile_access_events(id,occurred_at,actor_user_id,subject_user_id,kind,"
                + "data_groups,request_id) VALUES(?,now(),?,?,'PROFILE_VIEW','PROFILE,ADDRESSES','migration-view')",
                id, actor, subject);
        return id;
    }

    /** Inserts a copy of an access event with one column changed. */
    private static int copy(TestDatabase db, UUID source, String column, String value) throws SQLException {
        var columns = List.of("occurred_at", "actor_user_id", "subject_user_id", "kind", "data_groups", "filter_kind",
                "result_count", "request_id");
        var expressions = columns.stream().map(name -> name.equals(column) ? value : name).toList();
        return db.update("INSERT INTO admin_profile_access_events(id," + String.join(",", columns) + ") SELECT ?,"
                + String.join(",", expressions) + " FROM admin_profile_access_events WHERE id=?",
                UUID.randomUUID(), source);
    }

    private static long count(TestDatabase db, String from, Object... parameters) throws SQLException {
        return db.single("SELECT count(*) FROM " + from, Long.class, parameters);
    }

    private static void transaction(TestDatabase db, String... sql) throws SQLException {
        try (var connection = db.connect()) {
            connection.setAutoCommit(false);
            try (var statement = connection.createStatement()) {
                for (var command : sql) statement.execute(command);
            }
            connection.commit();
        }
    }
}
