package bd.mediwish.auth;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Ticket 07 support-assisted recovery through the real API and PostgreSQL: recorded checks, the one-time code, the
 * public completion, the refused targets and inputs, the counted failures and the cross-story journeys (Tickets 08,
 * 11, 13 and 24).
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AccountRecoveryIT {
    static final String[] RESULT = {"checkId", "recordedAt", "method", "outcome", "username", "recoveryCode",
            "codeExpiresAt", "replayed"};
    static final String[] OVERVIEW = {"eligibility", "pendingCodeExpiresAt", "checks"};
    static final String[] HISTORY = {"checkId", "recordedAt", "actorUsername", "method", "outcome", "completedAt"};
    static final String CODE = "[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}";

    private final AuthApi api = AuthApi.start();
    private AuthApi.StaffSession superAdmin;
    @BeforeAll void provision() throws Exception { superAdmin = api.signedInSuperAdmin(); }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void logsOmitSecrets(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void i1_01_anUnconfirmedCheckIsRecordedAndChangesNothingElse() throws Exception {
        var admin = api.signedInAdmin();
        var otherAdmin = api.signedInAdmin();
        var customer = api.registered();
        var other = api.registered();
        var session = api.signIn(customer);
        var otherSession = api.signIn(other);
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(otherAdmin, customer);
        String before = userRow(api, customer), otherBefore = userRow(api, other);

        var response = api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "IN_PERSON", "NOT_VERIFIED",
                admin.user().password());

        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(json(response)).containsOnlyKeys(RESULT).containsEntry("outcome", "NOT_VERIFIED")
                .containsEntry("method", "IN_PERSON").containsEntry("username", customer.username())
                .containsEntry("recoveryCode", null).containsEntry("codeExpiresAt", null).containsEntry("replayed", false);
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND outcome = 'NOT_VERIFIED' AND code_hash IS NULL AND code_expires_at IS NULL", Long.class, id)).isOne();
        assertThat(userRow(api, customer)).isEqualTo(before);
        assertThat(userRow(api, other)).isEqualTo(otherBefore);
        assertThat(api.revoked(customer, RevocationReason.ACCOUNT_RECOVERY)).isZero();
        assertThat(api.profile(session.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.profile(otherSession.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.login(customer.username(), customer.password()).statusCode()).isEqualTo(200);
        var overview = json(api.recoveryOverview(admin.token(), id));
        assertThat(overview.get("pendingCodeExpiresAt")).as("the earlier live code stays").isNotNull();
        assertThat(checks(overview)).extracting(row -> row.get("outcome")).containsExactly("NOT_VERIFIED", "VERIFIED");
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, api.userId(other))).isZero();

        assertThat(api.completeAccountRecovery(customer.username(), code, api.newPassword()).statusCode()).isEqualTo(204);
    }

    @Test
    void i1_02_aConfirmedCheckShowsTheCodeOnceAndStoresOnlyItsVerifier() throws Exception {
        var admin = superAdmin;
        var customer = api.registered();
        UUID id = api.userId(customer);
        assertThat(json(api.recoveryOverview(admin.token(), id))).as("a Customer without checks")
                .containsEntry("pendingCodeExpiresAt", null).containsEntry("checks", List.of());

        var response = api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                admin.user().password());

        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        var body = json(response);
        assertThat(body).containsOnlyKeys(RESULT).containsEntry("method", "VIDEO_CALL").containsEntry("outcome", "VERIFIED")
                .containsEntry("username", customer.username()).containsEntry("replayed", false);
        String code = api.track((String) body.get("recoveryCode"));
        assertThat(code).matches(CODE);
        Instant recordedAt = Instant.parse((String) body.get("recordedAt"));
        Instant expiresAt = Instant.parse((String) body.get("codeExpiresAt"));
        assertThat(Duration.between(recordedAt, expiresAt)).isEqualTo(Duration.ofMinutes(30));
        String normalized = code.replace("-", "");
        String hash = api.database().single("SELECT code_hash FROM account_recovery_checks WHERE id = ?", String.class,
                UUID.fromString((String) body.get("checkId")));
        assertThat(hash).matches("[0-9a-f]{64}").isEqualTo(RefreshTokenHasher.hash(normalized));
        for (String table : List.of("account_recovery_checks", "security_audit_events")) {
            assertOmits(table, api.rowsText(table), List.of(code, normalized));
        }

        var overviewResponse = api.recoveryOverview(admin.token(), id);
        assertOmits(overviewResponse, List.of(code, normalized, hash));
        var overview = json(overviewResponse);
        assertThat(overview).containsOnlyKeys(OVERVIEW).containsEntry("eligibility", "ELIGIBLE");
        assertThat(Instant.parse((String) overview.get("pendingCodeExpiresAt"))).isEqualTo(expiresAt);
        assertThat(checks(overview)).singleElement().satisfies(row -> assertThat(row).containsOnlyKeys(HISTORY)
                .containsEntry("checkId", body.get("checkId")).containsEntry("actorUsername", admin.user().username())
                .containsEntry("completedAt", null));
    }

    /** I1-03, I1-04, I1-07, X-03 and X-24. */
    @Test
    @Tag("sanity")
    void i1_03_and_04_completionChangesOnlyThePasswordEndsEverySessionAndWorksOnce() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        var other = api.registered();
        UUID id = api.userId(customer);
        var first = api.signIn(customer);
        var second = api.signIn(customer);
        var rotated = api.session(api.refresh(second.refreshToken()));
        var otherSession = api.signIn(other);
        UUID category = UUID.randomUUID();
        assertThat(api.send("POST", "/api/staff/categories", bearerJson(admin.token()),
                "{\"id\":\"%s\",\"name\":\"Recovery cart %s\"}".formatted(category, category)).statusCode())
                .isEqualTo(201);
        assertThat(api.send("PUT", "/api/user/me/cart/lines/" + listedProduct(admin, category, "25.00"),
                bearerJson(first.accessToken()), "{\"quantity\":2}").statusCode()).isEqualTo(200);
        String code = api.issueRecoveryCode(admin, customer);
        String contacts = contactRow(api, customer), otherBefore = userRow(api, other);
        // Recovery writes only these tables; the cart and every other table must stay as they were.
        String[] written = {"users", "user_sessions", "account_recovery_checks", "security_audit_events"};
        var untouched = api.tableHashes(written);
        String password = api.newPassword();

        var completed = api.completeAccountRecovery(customer.username(), code.toLowerCase(), password);

        assertThat(completed.statusCode()).isEqualTo(204);
        assertThat(completed.body()).isEmpty();
        assertThat(completed.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(api.tableHashes(written)).isEqualTo(untouched);
        assertThat(userRow(api, other)).isEqualTo(otherBefore);
        var refused = api.refresh(rotated.refreshToken());
        assertError(refused, 401, "AUTHENTICATION_REQUIRED");
        AuthApi.assertRefreshCookieCleared(refused);
        assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.profile(first.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(first.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.revoked(customer, RevocationReason.ACCOUNT_RECOVERY)).isEqualTo(2);
        assertThat(api.profile(otherSession.accessToken()).statusCode()).isEqualTo(200);
        assertError(api.login(customer.username(), customer.password()), 401, "AUTHENTICATION_FAILED");
        var recovered = new AuthApi.User(customer.username(), customer.mobile(), customer.email(), password);
        assertThat(api.signIn(recovered).user()).containsEntry("role", "CUSTOMER");
        assertThat(contactRow(api, customer)).isEqualTo(contacts);
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND completed_at IS NOT NULL AND code_hash IS NULL", Long.class, id)).isOne();
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isOne();
        var overview = json(api.recoveryOverview(admin.token(), id));
        assertThat(overview.get("pendingCodeExpiresAt")).isNull();
        assertThat(checks(overview)).singleElement().satisfies(row -> assertThat(row.get("completedAt")).isNotNull());

        // I1-04: the same code again
        assertError(api.completeAccountRecovery(customer.username(), code, api.newPassword()), 400, "RECOVERY_CODE_INVALID");
        assertThat(api.login(customer.username(), password).statusCode()).isEqualTo(200);
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isOne();
    }

    @Test
    void i1_05_fiveWrongAdminPasswordsBlockEvenTheRightPassword() throws Exception {
        var admin = api.signedInAdmin();
        UUID id = api.userId(api.registered());
        for (int attempt = 0; attempt < 5; attempt++) {
            assertError(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                    wrong()), 400, "CURRENT_PASSWORD_INVALID");
        }
        assertError(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                admin.user().password()), 429, "TOO_MANY_ATTEMPTS");
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isZero();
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
            assertThat(json(api.recoveryOverview(admin.token(), api.userId(entry.getValue())))).as(entry.getKey())
                    .containsEntry("eligibility", entry.getKey().equals("self") ? "SELF" : "NOT_CUSTOMER");
        }
        assertError(api.recoveryOverview(admin.token(), UUID.randomUUID()), 404, "NOT_FOUND");
        assertError(api.recordRecoveryCheck(admin.token(), UUID.randomUUID(), UUID.randomUUID(), "VIDEO_CALL",
                "VERIFIED", admin.user().password()), 404, "NOT_FOUND");
        for (var entry : targets.entrySet()) {
            UUID id = api.userId(entry.getValue());
            String before = userRow(api, entry.getValue());
            for (String password : List.of(admin.user().password(), wrong())) {
                assertError(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", password),
                        409, "RECOVERY_REFUSED");
            }
            assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                    Long.class, id)).as(entry.getKey()).isZero();
            assertThat(userRow(api, entry.getValue())).as(entry.getKey()).isEqualTo(before);
        }
        assertThat(api.attemptLimits(admin.user())).as("refused targets never move the Admin's counter").isEmpty();
        assertThat(audits(api, admin.user(), "CURRENT_PASSWORD_FAILED")).isZero();
        assertThat(api.database().single("SELECT count(*) FROM user_sessions WHERE revoked_at IS NOT NULL AND user_id IN (?, ?, ?)",
                Long.class, api.userId(moderator), api.userId(otherAdmin.user()), api.userId(superAdmin.user()))).isZero();
        assertThat(api.staffMe(moderatorSession.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.staffMe(otherAdmin.token()).statusCode()).isEqualTo(200);
    }

    /** S-01 and S-03, with E2E-07-24: an unusable username or input counts nothing against any code or password. */
    @Test
    void s_01_and_03_aWrongUsernameOrMalformedInputCountsNothing() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        var withoutCode = api.registered();
        var moderator = api.registered();
        api.grantRole(moderator, "MODERATOR");
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String password = api.newPassword();

        var answers = new ArrayList<Map<String, Object>>();
        for (var username : Map.of("another Customer without a code", withoutCode.username(),
                "an unknown username", "nobody_" + UUID.randomUUID().toString().substring(0, 12),
                "a Moderator", moderator.username(),
                "the Customer's mobile", customer.mobile(),
                "the Customer's email", customer.email()).entrySet()) {
            var response = api.completeAccountRecovery(username.getValue(), code, password);
            assertThat(response.statusCode()).as(username.getKey()).isEqualTo(400);
            answers.add(refusal(response));
        }
        assertThat(answers).as("one answer for every unusable username").containsOnly(answers.getFirst());

        String wrong = wrong();
        for (String body : List.of(completion(customer.username(), code.substring(0, 9), password),
                completion(customer.username(), code, "short"))) {
            assertError(api.completeAccountRecovery(body), 400, "INVALID_REQUEST");
        }
        var headers = bearerJson(admin.token());
        assertError(api.post("/api/admin/users/" + id + "/account-recovery", headers, "{\"commandId\":\""
                + UUID.randomUUID() + "\",\"method\":\"VIDEO_CALL\",\"outcome\":\"VERIFIED\",\"password\":\"" + wrong
                + "\",\"extra\":1}"), 400, "INVALID_REQUEST");
        assertError(api.post("/api/admin/users/not-a-uuid/account-recovery", headers,
                AuthApi.recoveryCheck(UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", wrong)), 400, "INVALID_REQUEST");

        assertThat(wrongCodes(id)).isZero();
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_CODE_FAILED")).isZero();
        assertThat(api.attemptLimits(admin.user())).isEmpty();
        assertThat(audits(api, admin.user(), "CURRENT_PASSWORD_FAILED")).isZero();
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isOne();

        // The one row that does count: the code of one Customer, sent for another who has a live code too.
        var second = api.registered();
        api.issueRecoveryCode(admin, second);
        String secondBefore = userRow(api, second);
        var crossed = api.completeAccountRecovery(second.username(), code, password);
        assertThat(crossed.statusCode()).isEqualTo(400);
        assertThat(refusal(crossed)).isEqualTo(answers.getFirst());
        assertThat(wrongCodes(api.userId(second))).as("the named Customer's own code counts the attempt").isOne();
        assertThat(wrongCodes(id)).as("the Customer whose code was sent").isZero();
        assertThat(userRow(api, second)).isEqualTo(secondBefore);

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
        var conflict = api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "NOT_VERIFIED",
                admin.user().password());
        assertError(conflict, 409, "ID_CONFLICT");
        assertOmits(conflict, List.of(code, normalized));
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
        String before = userRow(api, customer);
        for (int attempt = 0; attempt < 5; attempt++) {
            assertError(api.completeAccountRecovery(customer.username(), wrongCode(code), api.newPassword()),
                    400, "RECOVERY_CODE_INVALID");
        }

        assertError(api.completeAccountRecovery(customer.username(), code, api.newPassword()), 400, "RECOVERY_CODE_INVALID");

        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_CODE_FAILED")).isEqualTo(5);
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isZero();
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND wrong_codes = 5 AND code_hash IS NULL AND completed_at IS NULL", Long.class, id)).isOne();
        assertThat(userRow(api, customer)).isEqualTo(before);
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

    @Test
    void x_11_closingAccountsKeepTheirStateAndTheNewPasswordConfirmsContactChanges() throws Exception {
        var admin = api.signedInAdmin();
        var closing = api.registered();
        api.accountState(closing, "CLOSURE_REQUESTED");
        String password = api.newPassword();
        assertThat(api.completeAccountRecovery(closing.username(), api.issueRecoveryCode(admin, closing), password)
                .statusCode()).isEqualTo(204);
        assertThat(api.database().single("SELECT account_state FROM users WHERE id = ?", String.class,
                api.userId(closing))).isEqualTo("CLOSURE_REQUESTED");
        String closingToken = api.signIn(new AuthApi.User(closing.username(), closing.mobile(), closing.email(), password))
                .accessToken();
        assertError(api.putProfile(closingToken, api.profileEdit(closing, 0, "Synthetic Closing", null)),
                409, "ACCOUNT_CLOSING");

        var active = api.registered();
        String activePassword = api.newPassword();
        assertThat(api.completeAccountRecovery(active.username(), api.issueRecoveryCode(admin, active), activePassword)
                .statusCode()).isEqualTo(204);
        String token = api.signIn(new AuthApi.User(active.username(), active.mobile(), active.email(), activePassword))
                .accessToken();
        String mobile = api.newUser().mobile();
        assertError(api.putProfileWithPassword(token, 0, null, active.email(), mobile, null, active.password()),
                400, "CURRENT_PASSWORD_INVALID");
        var changed = api.putProfileWithPassword(token, 0, null, active.email(), mobile, null, activePassword);
        assertThat(changed.statusCode()).isEqualTo(200);
        assertThat(json(changed)).containsEntry("mobile", mobile);

        // The Admin's wrong recovery passwords and own profile confirmations share one counter.
        var counted = api.signedInAdmin();
        var target = api.registered();
        for (int attempt = 0; attempt < 3; attempt++) {
            assertError(api.recordRecoveryCheck(counted.token(), api.userId(target), UUID.randomUUID(), "VIDEO_CALL",
                    "VERIFIED", wrong()), 400, "CURRENT_PASSWORD_INVALID");
        }
        String adminMobile = api.newUser().mobile();
        for (int attempt = 0; attempt < 2; attempt++) {
            assertError(api.putProfileWithPassword(counted.token(), 0, null, counted.user().email(), adminMobile, null,
                    wrong()), 400, "CURRENT_PASSWORD_INVALID");
        }
        assertThat(api.attemptLimits(counted.user())).extracting(AuthApi.AttemptLimit::attempts).containsExactly(5);
        assertError(api.recordRecoveryCheck(counted.token(), api.userId(target), UUID.randomUUID(), "VIDEO_CALL",
                "VERIFIED", counted.user().password()), 429, "TOO_MANY_ATTEMPTS");
        assertError(api.putProfileWithPassword(counted.token(), 0, null, counted.user().email(), adminMobile, null,
                counted.user().password()), 429, "TOO_MANY_ATTEMPTS");
    }

    @Test
    void x_13_profileRoleAndRecoveryReadsLoadTogetherWithUnchangedTicket13Shapes() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        api.database().update("INSERT INTO account_recovery_checks(id, command_id, occurred_at, target_user_id, method, "
                + "outcome) VALUES (?, ?, now() - interval '1 minute', ?, 'IN_PERSON', 'NOT_VERIFIED')",
                UUID.randomUUID(), UUID.randomUUID(), id);
        long accessRows = api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE subject_user_id = ?",
                Long.class, id);

        var role = api.adminUser(admin.token(), id);
        var profile = api.adminProfile(admin.token(), id);
        var recovery = api.recoveryOverview(admin.token(), id);

        assertThat(role.statusCode()).isEqualTo(200);
        assertThat(json(role)).containsOnlyKeys("id", "username", "role", "superAdmin", "createdAt", "rolesVersion",
                "self", "assignableRoles", "roleChanges");
        assertThat(profile.statusCode()).isEqualTo(200);
        assertThat(json(profile)).containsOnlyKeys(AdminProfileIT.DETAIL);
        assertThat(recovery.statusCode()).isEqualTo(200);
        assertThat(json(recovery)).containsOnlyKeys(OVERVIEW);
        assertThat(checks(json(recovery))).extracting(row -> row.get("actorUsername"))
                .as("a deleted actor's check stays listed").containsExactly(admin.user().username(), null);
        for (var response : List.of(role, profile, recovery)) {
            assertOmits(response, List.of(code, code.replace("-", "")));
        }
        assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events WHERE subject_user_id = ?",
                Long.class, id)).as("only the profile read is access-audited").isEqualTo(accessRows + 1);
    }

    @Test
    @Tag("sanity")
    void theOverviewHasAConstantBoundedStatementCountAndCommandsAreObserved() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        var statistics = api.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        long oneRow, fullHistory, verifiedCheck, unverifiedCheck, completion;
        try {
            statistics.setStatisticsEnabled(true);
            oneRow = overviewStatements(statistics, admin, id, 1);

            assertThat(api.database().update("""
                    INSERT INTO account_recovery_checks(id, command_id, occurred_at, actor_user_id, target_user_id, method, outcome)
                    SELECT gen_random_uuid(), gen_random_uuid(), now() - n * interval '1 minute', ?, ?, 'IN_PERSON', 'NOT_VERIFIED'
                    FROM generate_series(1, 30) AS series(n)
                    """, api.userId(admin.user()), id)).isEqualTo(30);
            fullHistory = overviewStatements(statistics, admin, id, 20);
            assertThat(fullHistory).as("20 history rows use the statements of one").isEqualTo(oneRow);

            statistics.clear();
            var verified = api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                    admin.user().password());
            verifiedCheck = statistics.getPrepareStatementCount();
            assertThat(verified.statusCode()).isEqualTo(200);
            String latest = api.track((String) json(verified).get("recoveryCode"));
            assertThat(latest).isNotEqualTo(code);

            statistics.clear();
            assertThat(api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "IN_PERSON", "NOT_VERIFIED",
                    admin.user().password()).statusCode()).isEqualTo(200);
            unverifiedCheck = statistics.getPrepareStatementCount();

            statistics.clear();
            assertThat(api.completeAccountRecovery(customer.username(), latest, api.newPassword()).statusCode())
                    .isEqualTo(204);
            completion = statistics.getPrepareStatementCount();
            for (long count : new long[] {verifiedCheck, unverifiedCheck, completion}) {
                assertThat(count).as("command statement count").isPositive().isLessThanOrEqualTo(20);
            }
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
    }

    /** An active, priced Equipment Product created through the staff routes; returns its id. */
    private String listedProduct(AuthApi.StaffSession admin, UUID category, String price) throws Exception {
        String id = UUID.randomUUID().toString();
        String fields = "\"name\":\"Recovery cart item %s\",\"brandName\":null,\"genericName\":null,\"manufacturer\":null,"
                .formatted(id) + "\"dosageForm\":null,\"saleUnit\":\"1 piece\",\"description\":null,\"categoryId\":\""
                + category + "\",\"requireValidation\":false";
        var draft = api.send("POST", "/api/staff/products", bearerJson(admin.token()),
                "{\"id\":\"" + id + "\",\"kind\":\"EQUIPMENT\"," + fields + "}");
        assertThat(draft.statusCode()).isEqualTo(201);
        var priced = api.send("PUT", "/api/staff/products/" + id + "/pricing", bearerJson(admin.token()),
                "{\"sellingPrice\":\"%s\",\"mrp\":null,\"version\":%s}".formatted(price, json(draft).get("version")));
        assertThat(priced.statusCode()).isEqualTo(200);
        var listed = api.send("PUT", "/api/staff/products/" + id, bearerJson(admin.token()),
                "{" + fields + ",\"active\":true,\"version\":" + json(priced).get("version") + "}");
        assertThat(listed.statusCode()).isEqualTo(200);
        return id;
    }

    private static Map<String, String> bearerJson(String token) {
        return Map.of("Authorization", "Bearer " + token, "Content-Type", "application/json");
    }

    private long overviewStatements(Statistics statistics, AuthApi.StaffSession admin, UUID id, int rows) throws Exception {
        statistics.clear();
        var response = api.recoveryOverview(admin.token(), id);
        long count = statistics.getPrepareStatementCount();
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(checks(json(response))).hasSize(rows);
        assertThat(json(response).get("pendingCodeExpiresAt")).isNotNull();
        assertThat(count).as("overview statement count").isPositive().isLessThanOrEqualTo(8);
        return count;
    }

    private static String completion(String username, String code, String password) {
        return "{\"username\":\"" + username + "\",\"recoveryCode\":\"" + code + "\",\"newPassword\":\"" + password + "\"}";
    }

    /** The error envelope without the request ID, which differs between any two requests. */
    private static Map<String, Object> refusal(HttpResponse<String> response) {
        assertError(response, 400, "RECOVERY_CODE_INVALID");
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    private int wrongCodes(UUID target) throws Exception {
        return api.database().single("SELECT wrong_codes FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND code_hash IS NOT NULL", Integer.class, target);
    }

    /** The whole users row as text: password verifier, contacts, versions and state. */
    static String userRow(AuthApi api, AuthApi.User user) throws Exception {
        return api.database().single("SELECT u::text FROM users u WHERE id = ?", String.class, api.userId(user))
                + api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, api.userId(user));
    }

    /** Everything recovery must not change: contacts, role, state and versions. */
    static String contactRow(AuthApi api, AuthApi.User user) throws Exception {
        return api.database().single("SELECT concat_ws('|', u.username, u.mobile, u.email, u.full_name, u.date_of_birth, "
                + "u.account_state, u.profile_version, u.roles_version, r.role) FROM users u JOIN user_roles r "
                + "ON r.user_id = u.id WHERE u.id = ?", String.class, api.userId(user));
    }

    static long audits(AuthApi api, AuthApi.User user, String type) throws Exception {
        return api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                + "AND event_type = ?", Long.class, api.userId(user), type);
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> checks(Map<String, Object> overview) {
        return (List<Map<String, Object>>) overview.get("checks");
    }

    /** A well-formed code that differs from {@code code} in its last symbol. */
    static String wrongCode(String code) {
        char last = code.charAt(code.length() - 1);
        return code.substring(0, code.length() - 1) + (last == '0' ? '2' : '0');
    }

    private String wrong() {
        return api.track("incorrect-" + UUID.randomUUID().toString().substring(0, 12));
    }
}
