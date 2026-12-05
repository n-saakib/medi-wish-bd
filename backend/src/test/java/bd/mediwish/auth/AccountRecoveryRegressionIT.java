package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.auth.AccountRecoveryIT.audits;
import static bd.mediwish.auth.AccountRecoveryIT.wrongCode;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Ticket 07 authorization and secret-handling regressions: who may record a check, which targets are refused before
 * any password work, stale Admin sessions, malformed input that counts nothing, and the wrong-code limit.
 */
@Tag("integration")
@Tag("regression")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AccountRecoveryRegressionIT {
    private final AuthApi api = AuthApi.start();
    private AuthApi.StaffSession superAdmin;
    @BeforeAll void provision() throws Exception { superAdmin = api.signedInSuperAdmin(); }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void logsOmitSecrets(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void r1_01_nonAdminRolesAreDeniedOnEveryRecoveryRoute() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        for (String role : List.of("MODERATOR", "DELIVERY_PERSON", "CUSTOMER")) {
            var user = api.registered();
            if (!role.equals("CUSTOMER")) api.grantRole(user, role);
            String token = api.signIn(user).accessToken();
            assertError(api.recoveryOverview(token, id), 403, "ACCESS_DENIED");
            assertError(api.recordRecoveryCheck(token, id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", user.password()),
                    403, "ACCESS_DENIED");
            assertThat(api.attemptLimits(user)).as("a denied caller's password is never checked").isEmpty();
        }
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isZero();
    }

    @Test
    void r1_01_theSuperAdminActsAsAnAdmin() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        var overview = api.recoveryOverview(superAdmin.token(), id);
        assertThat(overview.statusCode()).isEqualTo(200);
        assertThat(json(overview)).containsEntry("eligibility", "ELIGIBLE");
        assertThat(api.recordRecoveryCheck(superAdmin.token(), id, UUID.randomUUID(), "IN_PERSON", "NOT_VERIFIED",
                superAdmin.user().password()).statusCode()).isEqualTo(200);
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND actor_user_id = ?", Long.class, id, api.userId(superAdmin.user()))).isOne();
    }

    @Test
    void r1_02_staffAndSelfTargetsAreRefusedBeforeThePasswordIsChecked() throws Exception {
        var admin = api.signedInAdmin();
        var moderator = api.registered();
        api.grantRole(moderator, "MODERATOR");
        var otherAdmin = api.signedInAdmin();
        var targets = Map.of(
                "moderator", moderator,
                "admin", otherAdmin.user(),
                "super admin", superAdmin.user(),
                "self", admin.user());
        var moderatorSession = api.signIn(moderator);
        for (var entry : targets.entrySet()) {
            UUID id = api.userId(entry.getValue());
            String before = AccountRecoveryIT.userRow(api, entry.getValue());
            for (String password : List.of(admin.user().password(), wrong())) {
                assertError(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", password),
                        409, "RECOVERY_REFUSED");
            }
            assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                    Long.class, id)).as(entry.getKey()).isZero();
            assertThat(AccountRecoveryIT.userRow(api, entry.getValue())).as(entry.getKey()).isEqualTo(before);
        }
        assertThat(api.attemptLimits(admin.user())).as("refused targets never move the Admin's counter").isEmpty();
        assertThat(audits(api, admin.user(), "CURRENT_PASSWORD_FAILED")).isZero();
        assertThat(api.database().single("SELECT count(*) FROM user_sessions WHERE revoked_at IS NOT NULL AND user_id IN (?, ?, ?)",
                Long.class, api.userId(moderator), api.userId(otherAdmin.user()), api.userId(superAdmin.user()))).isZero();
        assertThat(api.staffMe(moderatorSession.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.staffMe(otherAdmin.token()).statusCode()).isEqualTo(200);
    }

    @Test
    void s_01_aCodeForOneCustomerFailsWithAnotherUsername() throws Exception {
        var admin = api.signedInAdmin();
        var owner = api.registered();
        var other = api.registered();
        String code = api.issueRecoveryCode(admin, owner);
        String otherBefore = AccountRecoveryIT.userRow(api, other);

        assertError(api.completeAccountRecovery(other.username(), code, api.newPassword()), 400, "RECOVERY_CODE_INVALID");

        assertThat(AccountRecoveryIT.userRow(api, other)).isEqualTo(otherBefore);
        assertThat(api.login(other.username(), other.password()).statusCode()).isEqualTo(200);
        assertThat(api.database().single("SELECT wrong_codes FROM account_recovery_checks WHERE target_user_id = ?",
                Integer.class, api.userId(owner))).isZero();
        assertThat(api.completeAccountRecovery(owner.username(), code, api.newPassword()).statusCode()).isEqualTo(204);
    }

    @Test
    void s_02_staleAdminSessionsAreRefused() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);

        var expired = api.signedInAdmin();
        assertThat(api.database().update("UPDATE user_sessions SET expires_at = now() - interval '1 day' WHERE user_id = ?",
                api.userId(expired.user()))).isOne();
        assertRecoveryRoutes(expired, id, 401, "AUTHENTICATION_REQUIRED");

        var loggedOut = api.signedInAdmin();
        assertThat(api.logout(loggedOut.session().refreshToken()).statusCode()).isEqualTo(204);
        assertRecoveryRoutes(loggedOut, id, 401, "AUTHENTICATION_REQUIRED");

        var removed = api.signedInAdmin();
        api.removeRole(removed.user(), "ADMIN");
        assertRecoveryRoutes(removed, id, 403, "ACCESS_DENIED");

        var demoted = api.signedInAdmin();
        assertThat(api.putRole(superAdmin.token(), api.userId(demoted.user()), "CUSTOMER", 0).statusCode()).isEqualTo(200);
        assertRecoveryRoutes(demoted, id, 401, "AUTHENTICATION_REQUIRED");
        var again = new AuthApi.StaffSession(demoted.user(), api.signIn(demoted.user()));
        assertRecoveryRoutes(again, id, 403, "ACCESS_DENIED");

        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isZero();
    }

    @Test
    void s_03_malformedAndOversizedInputsCountNothing() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String wrong = wrong();
        String commandId = "\"" + UUID.randomUUID() + "\"";
        String path = "/api/admin/users/" + id + "/account-recovery";
        var headers = Map.of("Authorization", "Bearer " + admin.token(), "Content-Type", "application/json");

        for (String body : List.of(
                "{\"commandId\":" + commandId + ",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\"}",
                "{\"commandId\":" + commandId + ",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\",\"password\":\"" + wrong + "\",\"extra\":1}",
                "{\"commandId\":" + commandId + ",\"method\":\"video_call\",\"outcome\":\"VERIFIED\",\"password\":\"" + wrong + "\"}",
                "{\"commandId\":" + commandId + ",\"method\":\"VIDEO_CALL\",\"outcome\":true,\"password\":\"" + wrong + "\"}",
                "{\"commandId\":\"not-a-uuid\",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\",\"password\":\"" + wrong + "\"}",
                "{\"commandId\":" + commandId + ",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\",\"password\":\" \"}",
                "{\"commandId\":" + commandId + ",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\",\"password\":\"" + "p".repeat(129) + "\"}",
                "[]", "{", "x".repeat(17 * 1024))) {
            assertError(api.post(path, headers, body), 400, "INVALID_REQUEST");
        }
        assertError(api.post(path, Map.of("Authorization", "Bearer " + admin.token(), "Content-Type", "text/plain"),
                AuthApi.recoveryCheck(UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", wrong)), 400, "INVALID_REQUEST");
        assertError(api.post("/api/admin/users/not-a-uuid/account-recovery", headers,
                AuthApi.recoveryCheck(UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", wrong)), 400, "INVALID_REQUEST");
        assertError(api.send("GET", "/api/admin/users/not-a-uuid/account-recovery",
                Map.of("Authorization", "Bearer " + admin.token()), null), 400, "INVALID_REQUEST");

        String password = api.newPassword();
        for (String body : List.of(
                completion(customer.username(), "ABCD-EFGH-JKMU", password),
                completion(customer.username(), code.substring(0, 9), password),
                completion(customer.username(), code + "0", password),
                completion(customer.username(), code, "short"),
                completion(customer.username(), code, "p".repeat(31)),
                completion(" ", code, password),
                completion("u".repeat(51), code, password),
                completion("user\\u0000name", code, password),
                "{\"username\":\"" + customer.username() + "\",\"recoveryCode\":\"" + code + "\"}",
                "{\"username\":\"" + customer.username() + "\",\"recoveryCode\":\"" + code + "\",\"newPassword\":\""
                        + password + "\",\"extra\":\"x\"}",
                "{\"username\":\"" + customer.username() + "\",\"recoveryCode\":12,\"newPassword\":\"" + password + "\"}",
                "x".repeat(17 * 1024))) {
            assertError(api.completeAccountRecovery(body), 400, "INVALID_REQUEST");
        }

        assertThat(api.database().single("SELECT wrong_codes FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND code_hash IS NOT NULL", Integer.class, id)).isZero();
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_CODE_FAILED")).isZero();
        assertThat(api.attemptLimits(admin.user())).isEmpty();
        assertThat(audits(api, admin.user(), "CURRENT_PASSWORD_FAILED")).isZero();
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isOne();
        assertThat(api.completeAccountRecovery(customer.username(), code, password).statusCode()).isEqualTo(204);
    }

    @Test
    void s_04_noSecretReachesLogsAuditRowsOrReplays() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        api.signIn(customer);
        assertThat(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "IN_PERSON", "NOT_VERIFIED",
                admin.user().password()).statusCode()).isEqualTo(200);
        UUID commandId = UUID.randomUUID();
        var issued = api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "VERIFIED", admin.user().password());
        String code = api.track((String) json(issued).get("recoveryCode"));
        String normalized = api.track(code.replace("-", ""));
        assertError(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", wrong()),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(api.completeAccountRecovery(customer.username(), wrongCode(code), api.newPassword()),
                400, "RECOVERY_CODE_INVALID");
        var replay = api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "VERIFIED", admin.user().password());
        String password = api.newPassword();
        assertThat(api.completeAccountRecovery(customer.username(), code, password).statusCode()).isEqualTo(204);
        api.signIn(new AuthApi.User(customer.username(), customer.mobile(), customer.email(), password));
        var overview = api.recoveryOverview(admin.token(), id);

        assertThat(json(replay)).containsEntry("replayed", true).containsEntry("recoveryCode", null);
        var forbidden = List.of(code, normalized, customer.password(), password, admin.user().password(),
                customer.mobile(), customer.email());
        assertOmits(replay, forbidden);
        assertOmits(overview, forbidden);
        var stored = List.of(code, normalized, customer.password(), password, admin.user().password(), customer.mobile(),
                customer.email(), customer.username(), admin.user().username());
        for (String table : List.of("account_recovery_checks", "security_audit_events", "current_password_attempt_limits")) {
            assertOmits(table, api.rowsText(table), stored);
        }
        assertThat(api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? AND event_type "
                + "IN ('ACCOUNT_RECOVERY_CODE_FAILED','ACCOUNT_RECOVERY_COMPLETED')", Long.class, id)).isEqualTo(2);
    }

    @Test
    void s_05_fiveWrongCodesVoidTheCode() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String before = AccountRecoveryIT.userRow(api, customer);
        for (int attempt = 0; attempt < 5; attempt++) {
            assertError(api.completeAccountRecovery(customer.username(), wrongCode(code), api.newPassword()),
                    400, "RECOVERY_CODE_INVALID");
        }

        assertError(api.completeAccountRecovery(customer.username(), code, api.newPassword()), 400, "RECOVERY_CODE_INVALID");

        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_CODE_FAILED")).isEqualTo(5);
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isZero();
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND wrong_codes = 5 AND code_hash IS NULL AND completed_at IS NULL", Long.class, id)).isOne();
        assertThat(AccountRecoveryIT.userRow(api, customer)).isEqualTo(before);
        assertThat(json(api.recoveryOverview(admin.token(), id))).containsEntry("pendingCodeExpiresAt", null);
    }

    @Test
    void s_05_anExpiredCodeIsEndedAndRefused() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        assertThat(api.database().update("UPDATE account_recovery_checks SET occurred_at = now() - interval '2 hours', "
                + "code_expires_at = now() - interval '1 minute' WHERE target_user_id = ?", id)).isOne();
        assertThat(json(api.recoveryOverview(admin.token(), id))).containsEntry("pendingCodeExpiresAt", null);

        assertError(api.completeAccountRecovery(customer.username(), code, api.newPassword()), 400, "RECOVERY_CODE_INVALID");

        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND code_hash IS NULL AND completed_at IS NULL AND wrong_codes = 0", Long.class, id)).isOne();
        assertThat(api.login(customer.username(), customer.password()).statusCode()).isEqualTo(200);
    }

    private void assertRecoveryRoutes(AuthApi.StaffSession admin, UUID target, int status, String code) throws Exception {
        assertError(api.recoveryOverview(admin.token(), target), status, code);
        assertError(api.recordRecoveryCheck(admin.token(), target, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                admin.user().password()), status, code);
    }

    private static String completion(String username, String code, String password) {
        return "{\"username\":\"" + username + "\",\"recoveryCode\":\"" + code + "\",\"newPassword\":\"" + password + "\"}";
    }

    private String wrong() {
        return api.track("incorrect-" + UUID.randomUUID().toString().substring(0, 12));
    }
}
