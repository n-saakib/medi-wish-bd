package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Ticket 07 support-assisted recovery through the real API and PostgreSQL: recorded checks, the one-time code, the
 * public completion, the frozen contract, restart durability and the cross-story journeys (Tickets 03, 08, 11, 13, 24).
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AccountRecoveryIT {
    static final String[] RESULT = {"checkId", "recordedAt", "method", "outcome", "username", "recoveryCode",
            "codeExpiresAt", "replayed"};
    static final String[] OVERVIEW = {"eligibility", "pendingCodeExpiresAt", "checks"};
    static final String[] HISTORY = {"checkId", "recordedAt", "actorUsername", "method", "outcome", "completedAt"};
    static final String CODE = "[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}";

    private final AuthApi api = AuthApi.start();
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
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);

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

    @Test
    void i1_03_and_04_completionChangesOnlyThePasswordEndsEverySessionAndWorksOnce() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        var other = api.registered();
        UUID id = api.userId(customer);
        var first = api.signIn(customer);
        var second = api.signIn(customer);
        var otherSession = api.signIn(other);
        String code = api.issueRecoveryCode(admin, customer);
        String contacts = contactRow(api, customer);
        String password = api.newPassword();

        var completed = api.completeAccountRecovery(customer.username(), code.toLowerCase(), password);

        assertThat(completed.statusCode()).isEqualTo(204);
        assertThat(completed.body()).isEmpty();
        assertThat(completed.headers().allValues("Set-Cookie")).isEmpty();
        assertError(api.login(customer.username(), customer.password()), 401, "AUTHENTICATION_FAILED");
        var recovered = new AuthApi.User(customer.username(), customer.mobile(), customer.email(), password);
        assertThat(api.signIn(recovered).user()).containsEntry("role", "CUSTOMER");
        for (var old : List.of(first, second)) {
            assertError(api.profile(old.accessToken()), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.refresh(old.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        }
        assertThat(api.revoked(customer, RevocationReason.ACCOUNT_RECOVERY)).isEqualTo(2);
        assertThat(api.profile(otherSession.accessToken()).statusCode()).isEqualTo(200);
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
    void i1_05_everyErrorRowAndSuccessShapeMatchesTheFrozenContract() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        UUID adminId = api.userId(admin.user());
        String password = admin.user().password();

        // Success shapes: eligibility labels, the 200 result and the 204 completion.
        assertThat(json(api.recoveryOverview(admin.token(), id))).containsOnlyKeys(OVERVIEW)
                .containsEntry("eligibility", "ELIGIBLE").containsEntry("pendingCodeExpiresAt", null)
                .containsEntry("checks", List.of());
        assertThat(json(api.recoveryOverview(admin.token(), adminId))).containsEntry("eligibility", "SELF");
        var moderator = api.registered();
        api.grantRole(moderator, "MODERATOR");
        assertThat(json(api.recoveryOverview(admin.token(), api.userId(moderator)))).containsEntry("eligibility", "NOT_CUSTOMER");

        // RECOVERY_REFUSED, NOT_FOUND, INVALID_REQUEST, AUTHENTICATION_REQUIRED, ACCESS_DENIED
        assertError(api.recordRecoveryCheck(admin.token(), adminId, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", password),
                409, "RECOVERY_REFUSED");
        assertError(api.recordRecoveryCheck(admin.token(), UUID.randomUUID(), UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                password), 404, "NOT_FOUND");
        assertError(api.recoveryOverview(admin.token(), UUID.randomUUID()), 404, "NOT_FOUND");
        assertError(api.recordRecoveryCheck(admin.token(), id, "{\"commandId\":\"" + UUID.randomUUID() + "\"}"),
                400, "INVALID_REQUEST");
        assertError(api.send("GET", "/api/admin/users/" + id + "/account-recovery", Map.of(), null),
                401, "AUTHENTICATION_REQUIRED");
        String customerToken = api.signIn(customer).accessToken();
        assertError(api.recoveryOverview(customerToken, id), 403, "ACCESS_DENIED");
        assertError(api.recordRecoveryCheck(customerToken, id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                customer.password()), 403, "ACCESS_DENIED");

        // ID_CONFLICT: one commandId, different data
        UUID commandId = UUID.randomUUID();
        assertThat(api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "NOT_VERIFIED", password)
                .statusCode()).isEqualTo(200);
        assertError(api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "VERIFIED", password),
                409, "ID_CONFLICT");

        // RECOVERY_CODE_INVALID, then the 204
        String code = api.issueRecoveryCode(admin, customer);
        assertError(api.completeAccountRecovery(customer.username(), wrongCode(code), api.newPassword()),
                400, "RECOVERY_CODE_INVALID");
        var completed = api.completeAccountRecovery(customer.username(), code, api.newPassword());
        assertThat(completed.statusCode()).isEqualTo(204);
        assertThat(completed.body()).isEmpty();

        // CURRENT_PASSWORD_INVALID five times, then TOO_MANY_ATTEMPTS even with the right password
        var other = api.registered();
        UUID otherId = api.userId(other);
        for (int attempt = 0; attempt < 5; attempt++) {
            assertError(api.recordRecoveryCheck(admin.token(), otherId, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                    wrong()), 400, "CURRENT_PASSWORD_INVALID");
        }
        assertError(api.recordRecoveryCheck(admin.token(), otherId, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED", password),
                429, "TOO_MANY_ATTEMPTS");
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, otherId)).isZero();
    }

    @Test
    void i1_06_aCodeAndARecordedCommandSurviveARestart(CapturedOutput output) throws Exception {
        try (var restarted = AuthApi.start()) {
            var admin = restarted.signedInAdmin();
            var customer = restarted.registered();
            var replayed = restarted.registered();
            UUID commandId = UUID.randomUUID();
            String code = restarted.issueRecoveryCode(admin, customer);
            var first = restarted.recordRecoveryCheck(admin.token(), restarted.userId(replayed), commandId, "IN_PERSON",
                    "VERIFIED", admin.user().password());
            assertThat(first.statusCode()).isEqualTo(200);
            restarted.track((String) json(first).get("recoveryCode"));

            restarted.app().restart();

            String password = restarted.newPassword();
            assertThat(restarted.completeAccountRecovery(customer.username(), code, password).statusCode()).isEqualTo(204);
            restarted.signIn(new AuthApi.User(customer.username(), customer.mobile(), customer.email(), password));
            String token = restarted.signIn(admin.user()).accessToken();
            var replay = restarted.recordRecoveryCheck(token, restarted.userId(replayed), commandId, "IN_PERSON",
                    "VERIFIED", admin.user().password());
            assertThat(replay.statusCode()).isEqualTo(200);
            assertThat(json(replay)).containsOnlyKeys(RESULT).containsEntry("replayed", true)
                    .containsEntry("recoveryCode", null).containsEntry("codeExpiresAt", null)
                    .containsEntry("checkId", json(first).get("checkId"))
                    .containsEntry("recordedAt", json(first).get("recordedAt"));
            assertThat(restarted.database().single("SELECT count(*) FROM account_recovery_checks WHERE command_id = ?",
                    Long.class, commandId)).isOne();
            restarted.assertLogsOmitSecrets(output);
        }
    }

    @Test
    @Tag("sanity")
    @Timeout(30)
    void i1_07_smokeCheckCompleteSignInAndACustomerIsRefused() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        String code = api.issueRecoveryCode(admin, customer);
        String password = api.newPassword();
        assertThat(api.completeAccountRecovery(customer.username(), code, password).statusCode()).isEqualTo(204);
        var session = api.signIn(new AuthApi.User(customer.username(), customer.mobile(), customer.email(), password));
        assertError(api.recordRecoveryCheck(session.accessToken(), api.userId(customer), UUID.randomUUID(), "VIDEO_CALL",
                "VERIFIED", password), 403, "ACCESS_DENIED");
    }

    @Test
    void x_03_aRotatedRefreshTokenStopsWorkingAfterCompletion() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        var original = api.signIn(customer);
        var rotated = api.session(api.refresh(original.refreshToken()));
        String code = api.issueRecoveryCode(admin, customer);

        assertThat(api.completeAccountRecovery(customer.username(), code, api.newPassword()).statusCode()).isEqualTo(204);

        var refused = api.refresh(rotated.refreshToken());
        assertError(refused, 401, "AUTHENTICATION_REQUIRED");
        AuthApi.assertRefreshCookieCleared(refused);
        assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.revoked(customer, RevocationReason.ACCOUNT_RECOVERY)).isOne();
    }

    @Test
    void x_08_aPromotedCustomerCannotUseTheCodeAndAModeratorIsDenied() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        assertThat(api.putRole(admin.token(), id, "DELIVERY_PERSON", 0).statusCode()).isEqualTo(200);

        assertError(api.completeAccountRecovery(customer.username(), code, api.newPassword()), 400, "RECOVERY_CODE_INVALID");
        assertThat(api.login(customer.username(), customer.password()).statusCode()).isEqualTo(200);
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isZero();
        assertThat(json(api.recoveryOverview(admin.token(), id))).containsEntry("eligibility", "NOT_CUSTOMER");

        var moderator = api.registered();
        api.grantRole(moderator, "MODERATOR");
        String token = api.signIn(moderator).accessToken();
        var target = api.registered();
        assertError(api.recoveryOverview(token, api.userId(target)), 403, "ACCESS_DENIED");
        assertError(api.recordRecoveryCheck(token, api.userId(target), UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                moderator.password()), 403, "ACCESS_DENIED");
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, api.userId(target))).isZero();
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
    void x_24_theAccountCartIsUnchangedByRecovery() throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        String token = api.signIn(customer).accessToken();
        UUID category = UUID.randomUUID();
        assertThat(api.send("POST", "/api/staff/categories", bearerJson(admin.token()),
                "{\"id\":\"%s\",\"name\":\"Recovery cart %s\"}".formatted(category, category)).statusCode())
                .isEqualTo(201);
        String first = listedProduct(admin, category, "25.00");
        String second = listedProduct(admin, category, "40.00");
        for (var line : List.of(Map.entry(second, 3), Map.entry(first, 2))) {
            assertThat(api.send("PUT", "/api/user/me/cart/lines/" + line.getKey(), bearerJson(token),
                    "{\"quantity\":" + line.getValue() + "}").statusCode()).isEqualTo(200);
        }
        var before = cartLines(token);
        assertThat(before).containsExactly(second + "x3", first + "x2");
        String rows = api.database().single("SELECT string_agg(c::text, '|' ORDER BY position) FROM cart_lines c "
                + "WHERE user_id = ?", String.class, api.userId(customer));

        String password = api.newPassword();
        assertThat(api.completeAccountRecovery(customer.username(), api.issueRecoveryCode(admin, customer), password)
                .statusCode()).isEqualTo(204);

        String recovered = api.signIn(new AuthApi.User(customer.username(), customer.mobile(), customer.email(),
                password)).accessToken();
        assertThat(cartLines(recovered)).as("same Products, quantities and order").isEqualTo(before);
        assertThat(api.database().single("SELECT string_agg(c::text, '|' ORDER BY position) FROM cart_lines c "
                + "WHERE user_id = ?", String.class, api.userId(customer))).isEqualTo(rows);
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

    /** The account cart's lines as {@code productId x quantity}, in stored order. */
    @SuppressWarnings("unchecked")
    private List<String> cartLines(String token) throws Exception {
        var response = api.send("GET", "/api/user/me/cart", Map.of("Authorization", "Bearer " + token), null);
        assertThat(response.statusCode()).isEqualTo(200);
        var cart = (Map<String, Object>) json(response).get("cart");
        return ((List<Map<String, Object>>) cart.get("lines")).stream()
                .map(line -> line.get("productId") + "x" + line.get("quantity")).toList();
    }

    private static Map<String, String> bearerJson(String token) {
        return Map.of("Authorization", "Bearer " + token, "Content-Type", "application/json");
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
