package bd.mediwish.auth;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.ParameterContext;
import org.junit.jupiter.api.extension.ParameterResolver;
import org.springframework.boot.test.system.CapturedOutput;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Calls the auth API as the storefront does and reads the rows it changes. Every credential and contact value it
 * creates or receives is tracked, and every error or 204 response is checked to contain none of them.
 */
final class AuthApi implements AutoCloseable {
    static final String ALLOWED_ORIGIN = "http://127.0.0.1:3000";
    static final Map<String, String> JSON_CONTENT = Map.of("Content-Type", "application/json");
    static final String CLEARED_REFRESH_COOKIE =
            "MW_REFRESH=; Path=/api/auth; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax";
    private static final Pattern REFRESH_COOKIE = Pattern.compile(
            "MW_REFRESH=([A-Za-z0-9_-]{43}); Path=/api/auth; Max-Age=(\\d+); Expires=[^;]+; HttpOnly; SameSite=Lax");
    static final long REFRESH_LIFETIME_SECONDS = 30L * 24 * 60 * 60;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final TestDatabase database;
    private final TestApplication app;
    private final Set<String> secrets = ConcurrentHashMap.newKeySet();
    private String csrf;

    private AuthApi(TestDatabase database, TestApplication app) {
        this.database = database;
        this.app = app;
    }

    /** A new schema and application; the caller closes both through {@link #close()}. */
    static AuthApi start(Class<?>... testConfigurations) {
        return start(Map.of(), testConfigurations);
    }

    static AuthApi start(Map<String, Object> properties, Class<?>... testConfigurations) {
        TestDatabase database;
        try {
            database = TestDatabase.create();
        } catch (SQLException exception) {
            throw new IllegalStateException("Could not create the integration test schema", exception);
        }
        try {
            var settings = new HashMap<String, Object>(database.applicationProperties());
            settings.putAll(properties);
            return new AuthApi(database, TestApplication.start(settings, testConfigurations));
        } catch (RuntimeException exception) {
            try {
                database.close();
            } catch (SQLException closing) {
                exception.addSuppressed(closing);
            }
            throw exception;
        }
    }

    TestDatabase database() {
        return database;
    }

    TestApplication app() {
        return app;
    }

    record User(String username, String mobile, String email, String password) {
        /** The registration response: the identifiers only. */
        Map<String, Object> profile() {
            var profile = new HashMap<String, Object>();
            profile.put("username", username);
            profile.put("mobile", mobile);
            profile.put("email", email);
            return profile;
        }

        /** The session and {@code /api/user/me} projection: the identifiers plus the one current role. */
        Map<String, Object> profile(String role) {
            var profile = profile();
            profile.put("role", role);
            return profile;
        }
    }

    record Session(String accessToken, String refreshToken, Map<String, Object> user) {}

    record Generation(long number, boolean consumed) {}

    /** Unique synthetic values; the mobile is digits only, like a real one. */
    User newUser() {
        String suffix = random(6);
        return new User(track("user_" + suffix), track("017" + String.format("%08d", RANDOM.nextInt(100_000_000))),
                track("user." + suffix + "@example.test"), track("synthetic-pw-" + random(8)));
    }

    User newUserWithoutEmail() {
        User user = newUser();
        return new User(user.username(), user.mobile(), null, user.password());
    }

    User registered() throws Exception {
        return register(newUser());
    }

    User register(User user) throws Exception {
        var response = post("/api/auth/register", JSON_CONTENT, registration(user));
        assertThat(response.statusCode()).isEqualTo(201);
        assertThat(json(response)).isEqualTo(user.profile());
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return user;
    }

    static String registration(User user) {
        var fields = new LinkedHashMap<String, String>();
        fields.put("username", user.username());
        fields.put("mobile", user.mobile());
        if (user.email() != null) fields.put("email", user.email());
        fields.put("password", user.password());
        return JSON.writeValueAsString(fields);
    }

    HttpResponse<String> login(String identifier, String password) throws Exception {
        return post("/api/auth/login", JSON_CONTENT,
                JSON.writeValueAsString(Map.of("identifier", identifier, "password", password)));
    }

    Session signIn(User user) throws Exception {
        return session(login(user.username(), user.password()));
    }

    /** The 200 session contract: a 15-minute Bearer token, the profile, and a 30-day HttpOnly refresh cookie. */
    Session session(HttpResponse<String> response) {
        return session(response, REFRESH_LIFETIME_SECONDS);
    }

    /** The session contract for a session with about {@code lifetime} seconds left. */
    Session session(HttpResponse<String> response, long lifetime) {
        assertThat(response.statusCode()).isEqualTo(200);
        Map<String, Object> body = json(response);
        assertThat(body).containsOnlyKeys("accessToken", "tokenType", "expiresIn", "user")
                .containsEntry("tokenType", "Bearer");
        if (lifetime < 900) {
            assertThat(((Number) body.get("expiresIn")).longValue()).isBetween(lifetime - 60, lifetime);
        } else {
            assertThat(body).containsEntry("expiresIn", 900);
        }
        @SuppressWarnings("unchecked") var user = (Map<String, Object>) body.get("user");
        assertThat(user).containsOnlyKeys("username", "mobile", "email", "role");
        assertThat(user.get("role")).isIn("CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN");
        var cookies = response.headers().allValues("Set-Cookie").stream()
                .filter(cookie -> cookie.startsWith("MW_REFRESH=")).toList();
        assertThat(cookies).hasSize(1);
        var cookie = REFRESH_COOKIE.matcher(cookies.getFirst());
        assertThat(cookie.matches()).as("the refresh cookie value and attributes").isTrue();
        assertThat(Long.parseLong(cookie.group(2))).isBetween(lifetime - 60, lifetime);
        String refreshToken = track(cookie.group(1));
        assertOmits("session body", response.body(), List.of(refreshToken));
        return new Session(track((String) body.get("accessToken")), refreshToken, user);
    }

    /** A 401 that tells the browser to drop its refresh cookie. */
    static void assertRefreshCookieCleared(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Set-Cookie")).containsExactly(CLEARED_REFRESH_COOKIE);
    }

    /** The server-issued CSRF token, read once from the bootstrap body and its cookie. */
    synchronized String csrf() throws Exception {
        if (csrf == null) {
            var response = send("GET", "/api/auth/csrf", Map.of(), null);
            assertThat(response.statusCode()).isEqualTo(200);
            String token = (String) json(response).get("csrfToken");
            assertThat(response.headers().allValues("Set-Cookie")).anyMatch(cookie ->
                    cookie.startsWith("XSRF-TOKEN=" + token + ";"));
            csrf = track(token);
        }
        return csrf;
    }

    HttpResponse<String> refresh(String... refreshTokens) throws Exception {
        return post("/api/auth/refresh", protectedHeaders(refreshTokens), null);
    }

    HttpResponse<String> logout(String... refreshTokens) throws Exception {
        return post("/api/auth/logout", protectedHeaders(refreshTokens), null);
    }

    /** What the storefront sends to a CSRF-protected route: the refresh cookies, the CSRF pair and its Origin. */
    Map<String, String> protectedHeaders(String... refreshTokens) throws Exception {
        String token = csrf();
        String cookies = Arrays.stream(refreshTokens).map(value -> "MW_REFRESH=" + value + "; ")
                .collect(Collectors.joining()) + "XSRF-TOKEN=" + token;
        return Map.of("Cookie", cookies, "X-XSRF-TOKEN", token, "Origin", ALLOWED_ORIGIN);
    }

    HttpResponse<String> profile(String accessToken) throws Exception {
        return send("GET", "/api/user/me", Map.of("Authorization", "Bearer " + accessToken), null);
    }


    /** The full owner-only profile resource, separate from the session's stable four-field projection. */
    HttpResponse<String> profileOf(String accessToken) throws Exception {
        return send("GET", "/api/user/me/profile", bearer(accessToken), null);
    }

    HttpResponse<String> putProfile(String accessToken, String body) throws Exception {
        return send("PUT", "/api/user/me/profile", bearerJson(accessToken), body);
    }

    /** Raw five-key profile body, including nulls that clear optional fields; deliberately omits currentPassword. */
    static String profileBody(long version, String fullName, String email, String mobile, String dateOfBirth) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("fullName", fullName);
        fields.put("email", email);
        fields.put("mobile", mobile);
        fields.put("dateOfBirth", dateOfBirth);
        fields.put("version", version);
        return JSON.writeValueAsString(fields);
    }

    /** The five profile keys plus an explicit, possibly null or wrong, currentPassword. */
    static String profileBody(long version, String fullName, String email, String mobile, String dateOfBirth,
                              String currentPassword) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("fullName", fullName); fields.put("email", email); fields.put("mobile", mobile);
        fields.put("dateOfBirth", dateOfBirth); fields.put("version", version);
        fields.put("currentPassword", currentPassword);
        return JSON.writeValueAsString(fields);
    }

    /** Owner-aware profile edit that keeps the stored email and mobile, so no current password is needed. */
    String profileEdit(User owner, long version, String fullName, String dateOfBirth) throws SQLException {
        return profileEdit(owner, version, fullName, storedEmail(owner), dateOfBirth);
    }

    /** Keeps the stored mobile; supplies the owner's password only when the email changes. */
    String profileEdit(User owner, long version, String fullName, String email, String dateOfBirth) throws SQLException {
        String normalized = new bd.mediwish.user.UserIdentifierNormalizer().email(email);
        String mobile = storedMobile(owner);
        return java.util.Objects.equals(normalized, storedEmail(owner))
                ? profileBody(version, fullName, email, mobile, dateOfBirth)
                : profileBody(version, fullName, email, mobile, dateOfBirth, owner.password());
    }

    String storedMobile(User owner) throws SQLException {
        return database.single("SELECT mobile FROM users WHERE id = ?", String.class, userId(owner));
    }

    private String storedEmail(User owner) throws SQLException {
        return database.single("SELECT email FROM users WHERE id = ?", String.class, userId(owner));
    }

    HttpResponse<String> putProfileWithPassword(String token, long version, String name, String email, String mobile,
                                                String dateOfBirth, String password) throws Exception {
        if (password != null && !password.isEmpty()) secrets.add(password);
        return putProfile(token, profileBody(version, name, email, mobile, dateOfBirth, password));
    }

    record AttemptLimit(Instant windowStartedAt, int attempts) {}

    /** The User's current-password attempt counter; empty after a correct password or before any wrong one. */
    List<AttemptLimit> attemptLimits(User user) throws SQLException {
        return database.query("SELECT window_started_at, attempts FROM current_password_attempt_limits WHERE user_id = ?",
                row -> new AttemptLimit(row.getTimestamp(1).toInstant(), row.getInt(2)), userId(user));
    }

    /** Moves every attempt window back, as the passing of time would. */
    void ageAttemptLimits(java.time.Duration age) throws SQLException {
        database.update("UPDATE current_password_attempt_limits SET window_started_at = window_started_at "
                + "- (? * interval '1 second')", age.toSeconds());
    }

    void accountState(User user, String state) throws SQLException {
        assertThat(database.update("UPDATE users SET account_state = ? WHERE username = ?", state, user.username()))
                .isOne();
    }

    record Address(String label, String recipientName, String mobile, String addressLine, String city) {}

    Address newAddress() {
        return new Address(track("Label-" + random(4)), track("Recipient-" + random(4)),
                track("017" + String.format("%08d", RANDOM.nextInt(100_000_000))),
                track("Road-" + random(4)), track("City-" + random(4)));
    }

    static String addressBody(UUID id, Address address, boolean isDefault) {
        var fields = addressFields(address, isDefault);
        fields.put("id", id.toString());
        return JSON.writeValueAsString(fields);
    }

    static String addressEdit(Address address, boolean isDefault, long version) {
        var fields = addressFields(address, isDefault);
        fields.put("version", version);
        return JSON.writeValueAsString(fields);
    }

    private static Map<String, Object> addressFields(Address address, boolean isDefault) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("label", address.label()); fields.put("recipientName", address.recipientName());
        fields.put("mobile", address.mobile()); fields.put("addressLine", address.addressLine());
        fields.put("city", address.city()); fields.put("isDefault", isDefault);
        return fields;
    }

    HttpResponse<String> addresses(String token) throws Exception {
        return send("GET", "/api/user/me/addresses", bearer(token), null);
    }

    HttpResponse<String> postAddress(String token, String body) throws Exception {
        return send("POST", "/api/user/me/addresses", bearerJson(token), body);
    }

    HttpResponse<String> putAddress(String token, UUID id, String body) throws Exception {
        return send("PUT", "/api/user/me/addresses/" + id, bearerJson(token), body);
    }

    HttpResponse<String> deleteAddress(String token, UUID id, long version) throws Exception {
        return send("DELETE", "/api/user/me/addresses/" + id + "?version=" + version, bearer(token), null);
    }

    long changeRows(User user) throws SQLException {
        return database.single("SELECT count(*) FROM saved_address_changes WHERE user_id = ?", Long.class, userId(user));
    }

    List<Instant> changeTimes(User user) throws SQLException {
        return database.query("SELECT changed_at FROM saved_address_changes WHERE user_id = ? ORDER BY changed_at",
                row -> row.getTimestamp(1).toInstant(), userId(user));
    }

    HttpResponse<String> staffMe(String accessToken) throws Exception {
        return send("GET", "/api/staff/me", bearer(accessToken), null);
    }

    void grantRole(User user, String role) throws SQLException {
        assertThat(database.update("UPDATE user_roles SET role = ? WHERE user_id = ?", role, userId(user))).isOne();
    }

    void removeRole(User user, String role) throws SQLException {
        assertThat(database.update("UPDATE user_roles SET role = 'CUSTOMER' WHERE user_id = ? AND role = ?", userId(user), role)).isOne();
    }

    /** Admin read/command routes use a Bearer token only; filters stay in the JSON body. */
    HttpResponse<String> adminUsers(String token, Map<String, Object> filter) throws Exception {
        return post("/api/admin/users/search", bearerJson(token), JSON.writeValueAsString(filter));
    }

    HttpResponse<String> adminUser(String token, UUID id) throws Exception {
        return send("GET", "/api/admin/users/" + id, bearer(token), null);
    }

    /** Admin profile filters stay in JSON; no search value enters a path or query string. */
    HttpResponse<String> profileSearch(String token, Map<String, Object> body) throws Exception {
        return profileSearch(token, JSON.writeValueAsString(body));
    }

    HttpResponse<String> profileSearch(String token, String rawJson) throws Exception {
        return post("/api/admin/users/profile-search", bearerJson(token), rawJson);
    }

    HttpResponse<String> adminProfile(String token, UUID id) throws Exception {
        return send("GET", "/api/admin/users/" + id + "/profile", bearer(token), null);
    }
    HttpResponse<String> putRole(String token, UUID id, String role, long version) throws Exception {
        return send("PUT", "/api/admin/users/" + id + "/roles", bearerJson(token),
                JSON.writeValueAsString(Map.of("role", role, "rolesVersion", version)));
    }

    /** Ticket 07: the Admin recovery card read; no password, no code. */
    HttpResponse<String> recoveryOverview(String token, UUID id) throws Exception {
        return send("GET", "/api/admin/users/" + id + "/account-recovery", bearer(token), null);
    }

    /** The exact four-key recovery command body. */
    static String recoveryCheck(UUID commandId, String method, String outcome, String password) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("commandId", commandId.toString()); fields.put("method", method);
        fields.put("outcome", outcome); fields.put("password", password);
        return JSON.writeValueAsString(fields);
    }

    HttpResponse<String> recordRecoveryCheck(String token, UUID id, String body) throws Exception {
        return post("/api/admin/users/" + id + "/account-recovery", bearerJson(token), body);
    }

    HttpResponse<String> recordRecoveryCheck(String token, UUID id, UUID commandId, String method, String outcome,
                                             String password) throws Exception {
        return recordRecoveryCheck(token, id, recoveryCheck(commandId, method, outcome, password));
    }

    /**
     * A confirmed check by {@code admin}; returns the displayed code. Both it and the server's normalized form are
     * tracked, so neither can leak elsewhere.
     */
    String issueRecoveryCode(StaffSession admin, User customer) throws Exception {
        var response = recordRecoveryCheck(admin.token(), userId(customer), UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                admin.user().password());
        assertThat(response.statusCode()).isEqualTo(200);
        String code = track((String) json(response).get("recoveryCode"));
        track(code.replace("-", ""));
        return code;
    }

    /** The public completion route: CSRF-exempt like sign-in, so JSON only. */
    HttpResponse<String> completeAccountRecovery(String body) throws Exception {
        return post("/api/auth/account-recovery/complete", JSON_CONTENT, body);
    }

    HttpResponse<String> completeAccountRecovery(String username, String code, String newPassword) throws Exception {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("username", username); fields.put("recoveryCode", code); fields.put("newPassword", newPassword);
        return completeAccountRecovery(JSON.writeValueAsString(fields));
    }

    /** A tracked synthetic password inside registration's 6–30 rule. */
    String newPassword() {
        return track("recovered-pw-" + random(4));
    }

    /** Every row of a table as text, to scan stored values for secrets. */
    String rowsText(String table) throws SQLException {
        return database.single("SELECT coalesce(string_agg(t::text, '|'), '') FROM " + table + " t", String.class);
    }

    /** One hash per table of the run's schema, to prove that a command wrote nothing outside {@code written}. */
    Map<String, String> tableHashes(String... written) throws SQLException {
        var hashes = new LinkedHashMap<String, String>();
        for (String table : database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_type = 'BASE TABLE' ORDER BY table_name", row -> row.getString(1), database.schema())) {
            if (!table.matches("[a-z][a-z0-9_]{0,62}")) throw new IllegalStateException("Unexpected table name");
            if (List.of(written).contains(table)) continue;
            hashes.put(table, database.single("SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) "
                    + "FROM \"" + table + "\" r", String.class));
        }
        return hashes;
    }

    record StaffSession(User user, Session session) {
        String token() { return session.accessToken(); }
    }

    /** A registered User given ADMIN directly in the database, then signed in with their password. */
    StaffSession signedInAdmin() throws Exception {
        User user = registered();
        grantRole(user, "ADMIN");
        var session = signIn(user);
        assertThat(session.user()).containsEntry("role", "ADMIN");
        return new StaffSession(user, session);
    }

    /** Uses the real provisioning transaction, once per owned schema, then a password sign-in. */
    StaffSession signedInSuperAdmin() throws Exception {
        User user = registered();
        assertThat(app.bean(FirstAdminProvisioningService.class).provision(user.username()))
                .isEqualTo(FirstAdminProvisioningService.Outcome.PROVISIONED);
        var session = signIn(user);
        assertThat(session.user()).containsEntry("role", "ADMIN");
        return new StaffSession(user, session);
    }

    private static Map<String, String> bearer(String accessToken) {
        return Map.of("Authorization", "Bearer " + accessToken);
    }

    private static Map<String, String> bearerJson(String accessToken) {
        return Map.of("Authorization", "Bearer " + accessToken, "Content-Type", "application/json");
    }

    HttpResponse<String> post(String path, Map<String, String> headers, String body) throws Exception {
        return send("POST", path, headers, body);
    }

    HttpResponse<String> send(String method, String path, Map<String, String> headers, String body)
            throws IOException, InterruptedException {
        var response = app.send(method, path, headers, body);
        if (response.statusCode() == 204 || response.statusCode() >= 400) {
            assertOmits(response, secrets);
        }
        return response;
    }

    /** Requests were logged, and no tracked value reached the captured output. */
    void assertLogsOmitSecrets(CapturedOutput output) {
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), secrets);
    }

    String track(String secret) {
        assertThat(secret).hasSizeGreaterThanOrEqualTo(8);
        secrets.add(secret);
        return secret;
    }

    UUID userId(User user) throws SQLException {
        return database.single("SELECT id FROM users WHERE username = ?", UUID.class, user.username());
    }

    UUID sessionId(User user) throws SQLException {
        return database.single("SELECT s.id FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE u.mobile = ?",
                UUID.class, user.mobile());
    }

    long sessions(User user) throws SQLException {
        return database.single("SELECT count(*) FROM user_sessions s JOIN users u ON u.id = s.user_id "
                + "WHERE u.mobile = ?", Long.class, user.mobile());
    }

    long revoked(User user, RevocationReason reason) throws SQLException {
        return database.single("SELECT count(*) FROM user_sessions s JOIN users u ON u.id = s.user_id "
                + "WHERE u.mobile = ? AND s.revoked_at IS NOT NULL AND s.revoked_reason = ?",
                Long.class, user.mobile(), reason.code);
    }

    List<Generation> generations(User user) throws SQLException {
        return database.query("SELECT t.generation, t.consumed_at IS NOT NULL FROM user_session_refresh_tokens t "
                        + "JOIN user_sessions s ON s.id = t.session_id JOIN users u ON u.id = s.user_id "
                        + "WHERE u.mobile = ? ORDER BY s.created_at, t.generation",
                row -> new Generation(row.getLong(1), row.getBoolean(2)), user.mobile());
    }

    /**
     * Makes every transaction that changes a matching {@code table} row fail at commit, after the service has
     * returned, until the result is closed. The failure text is tracked, so it must never reach a response or log.
     */
    AutoCloseable failCommitsWhere(String table, String event, String condition) throws SQLException {
        String failure = track("synthetic-commit-failure-" + random(4));
        database.update("CREATE FUNCTION fail_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF " + condition
                + " THEN RAISE EXCEPTION '" + failure + "'; END IF; RETURN NEW; END $$");
        database.update("CREATE CONSTRAINT TRIGGER fail_commit AFTER " + event + " ON " + table
                + " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_commit()");
        return () -> {
            database.update("DROP TRIGGER fail_commit ON " + table);
            database.update("DROP FUNCTION fail_commit()");
        };
    }

    /** Releases both requests at once and returns their responses in argument order. */
    static List<HttpResponse<String>> race(Callable<HttpResponse<String>> first,
                                           Callable<HttpResponse<String>> second) throws Exception {
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = Stream.of(first, second).map(request -> executor.submit(() -> {
                start.await();
                return request.call();
            })).toList();
            start.countDown();
            return List.of(futures.get(0).get(20, TimeUnit.SECONDS), futures.get(1).get(20, TimeUnit.SECONDS));
        }
    }

    private static String random(int bytes) {
        byte[] value = new byte[bytes];
        RANDOM.nextBytes(value);
        return HexFormat.of().formatHex(value);
    }

    @Override
    public void close() throws SQLException {
        try {
            app.close();
        } finally {
            database.close();
        }
    }

    /** Resolves the one AuthApi that the auth integration tests of a run share; JUnit closes it when the run ends. */
    static final class Shared implements ParameterResolver {
        @Override
        public boolean supportsParameter(ParameterContext parameter, ExtensionContext context) {
            return parameter.getParameter().getType() == AuthApi.class;
        }

        @Override
        public Object resolveParameter(ParameterContext parameter, ExtensionContext context) {
            return context.getRoot().getStore(ExtensionContext.Namespace.create(AuthApi.class))
                    .computeIfAbsent(AuthApi.class, type -> start(), AuthApi.class);
        }
    }
}
