package bd.mediwish.health;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import jakarta.persistence.EntityManagerFactory;
import liquibase.integration.spring.SpringLiquibase;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.MAP;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * The public probes, the bounded answer to a refused request and the protected diagnostics over real HTTP and
 * PostgreSQL, on one application. The monitor is off ({@code TestDatabase}), so health shows {@code operations}
 * {@code UNKNOWN}. Callers, roles, methods and tooling paths are in {@code RouteAccessIT}.
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class HealthIT {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final List<String> DIAGNOSTICS =
            List.of("/actuator/health", "/actuator/metrics", "/actuator/metrics/http.server.requests");

    private TestDatabase database;
    private TestApplication application;

    record Actor(UUID id, String token) {}

    @BeforeAll
    void start() throws Exception {
        database = TestDatabase.create();
        application = TestApplication.start(database.applicationProperties());
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (application != null) application.close();
        } finally {
            if (database != null) database.close();
        }
    }

    /** Every response of {@code TestApplication.send} is {@code no-store} with a new request ID, never the sent one. */
    @Test
    @Tag("sanity")
    @Tag("contract")
    @Tag("regression")
    void theProbesAreMinimalAndTheDatabaseIsMigrated() throws Exception {
        String admin = signIn("ADMIN").token();
        for (String group : List.of("liveness", "readiness")) {
            String path = "/actuator/health/" + group;
            for (String token : new String[] {null, admin}) {
                String row = group + (token == null ? " without a token" : " as an Admin");
                var response = get("GET", path, token, null);
                assertThat(response.statusCode()).as(row).isEqualTo(200);
                assertThat(json(response)).as(row).isEqualTo(Map.of("status", "UP"));
                assertThat(response.headers().firstValue("Content-Type").orElse("")).as(row)
                        .contains("application/").contains("json");
            }
            var head = get("HEAD", path, null, null);
            assertThat(head.statusCode()).as("HEAD " + group).isEqualTo(200);
            assertThat(head.body()).as("HEAD " + group).isEmpty();
        }
        assertThat(application.bean(EntityManagerFactory.class).isOpen()).isTrue();
        assertThat(application.bean(SpringLiquibase.class)).isNotNull();
        assertThat(database.single("SELECT count(*) FROM databasechangelog", Long.class)).isPositive();
    }

    /**
     * A refused request gets a short error with a new request ID and one log line with that ID; path, query, header and
     * body stay out of the answer and the log. CSRF is checked before authorization.
     */
    @Test
    @Tag("security")
    @Tag("regression")
    void errorsAndRequestIdsAreBoundedAndPrivate(CapturedOutput output) throws Exception {
        String secret = "PRIVATE_password_OTP_token_medicine_search_9f7";
        List<String> sentIds = new ArrayList<>(List.of("private-value!".repeat(20)));
        for (int i = 1; i < 8; i++) sentIds.add("privacy-check-0" + i);
        List<String> paths = List.of("/actuator/env", "/actuator/health", "/v3/api-docs", "/missing/" + secret);

        var responses = new ArrayList<HttpResponse<String>>();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (int i = 0; i < sentIds.size(); i++) {
                String path = paths.get(i / 2) + "?search=" + secret;
                String sentId = sentIds.get(i);
                futures.add(executor.submit(() -> application.send("GET", path, Map.of("X-Request-ID", sentId), null)));
            }
            for (var future : futures) responses.add(future.get(10, TimeUnit.SECONDS));
        }
        var denied = application.send("POST", "/actuator/health/liveness",
                Map.of("X-Request-ID", "post-health-01"), secret);
        var bootstrap = application.send("GET", "/api/auth/csrf", Map.of(), null);
        String csrf = String.valueOf(json(bootstrap).get("csrfToken"));
        var challenged = application.send("POST", "/actuator/health/liveness",
                Map.of("Cookie", "XSRF-TOKEN=" + csrf, "X-XSRF-TOKEN", csrf), null);

        List<String> ids = responses.stream()
                .map(response -> response.headers().firstValue("X-Request-ID").orElseThrow()).toList();
        assertAll(
                () -> {
                    for (var response : responses) {
                        String route = "answer to " + response.uri().getPath();
                        assertThat(response.statusCode()).as(route).isEqualTo(401);
                        assertThat(json(response).keySet()).as(route)
                                .containsExactlyInAnyOrder("code", "message", "requestId");
                        assertThat(json(response).get("message")).as(route).isInstanceOf(String.class);
                        assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).as(route).isLessThan(512);
                        assertThat(response.body()).as(route).doesNotContain(secret, "Exception", "jdbc:", "password=");
                    }
                },
                () -> {
                    for (int i = 0; i < responses.size(); i++) {
                        assertThat(ids.get(i)).as("request ID").matches(TestApplication.UUID_PATTERN)
                                .isNotEqualTo(sentIds.get(i)).isEqualTo(json(responses.get(i)).get("requestId"));
                    }
                    assertThat(ids).as("request ID").doesNotHaveDuplicates().hasSize(8)
                            .doesNotContain(denied.headers().firstValue("X-Request-ID").orElseThrow());
                },
                () -> {
                    for (String id : ids) {
                        assertThat(responseLog(output, 401, id)).as("log of request " + id).singleElement()
                                .satisfies(line -> assertLogLine(line, 401, id));
                    }
                    assertThat(output.getAll()).as("log")
                            .doesNotContain("privacy-check-0", "post-health-01", sentIds.getFirst(), secret);
                },
                () -> {
                    assertError(denied, 403, "ACCESS_DENIED");
                    assertThat(denied.body()).as("POST on a probe")
                            .doesNotContain(secret, "Exception", "jdbc:", "password=");
                    String deniedId = denied.headers().firstValue("X-Request-ID").orElseThrow();
                    assertThat(responseLog(output, 403, deniedId)).as("POST on a probe, its log line").singleElement()
                            .satisfies(line -> assertLogLine(line, 403, deniedId));
                    assertError(challenged, 401, "AUTHENTICATION_REQUIRED");
                    assertThat(challenged.body()).as("POST on a probe with a CSRF token").doesNotContain(csrf);
                });
    }

    @Test
    @Tag("security")
    @DisplayName("IT-53-11 @cross-08-53 @cross-03-53 only Admin and Moderator read the diagnostics; others are refused")
    void aForgedExpiredRevokedOrDemotedTokenReadsNoDiagnostics() throws Exception {
        var admin = signIn("ADMIN");
        var revoked = signIn("ADMIN");
        database.update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE user_id = ?",
                revoked.id());
        var expired = signIn("ADMIN");
        database.update("UPDATE user_sessions SET expires_at = now() - interval '1 day' WHERE user_id = ?", expired.id());
        // A plain Admin may change only non-Admin roles (RoleChangePolicy), so the demoted reader is a Moderator.
        var demoted = signIn("MODERATOR");
        assertThat(get("PUT", "/api/admin/users/" + demoted.id() + "/roles", admin.token(),
                "{\"role\":\"CUSTOMER\",\"rolesVersion\":0}").statusCode()).as("demoted through the role API").isEqualTo(200);
        var refused = Map.of("forged", "forged.token.value", "expired", expired.token(), "revoked", revoked.token(),
                "demoted", demoted.token());
        var moderator = signIn("MODERATOR").token();

        for (String path : DIAGNOSTICS) {
            for (var entry : refused.entrySet()) {
                var response = get("GET", path, entry.getValue(), null);
                assertThat(response.statusCode()).as("%s with a %s token", path, entry.getKey()).isEqualTo(401);
                assertError(response, 401, "AUTHENTICATION_REQUIRED");
            }
            for (String reader : List.of(moderator, admin.token())) {
                var read = get("GET", path, reader, null);
                if (path.equals("/actuator/health")) {
                    assertThat(read.statusCode()).as(path).isIn(200, 503);
                    assertThat(json(read).get("components")).asInstanceOf(MAP).containsKey("operations");
                } else {
                    assertThat(read.statusCode()).as(path).isEqualTo(200);
                }
            }
        }
    }

    @Test
    @Tag("security")
    @DisplayName("IT-53-11 @cross-08-53 unknown metrics and malformed tags answer Actuator errors without echo")
    void unknownMetricsAndMalformedTagsAnswerWithoutEcho() throws Exception {
        String token = signIn("ADMIN").token();
        String longValue = "v".repeat(1000) + "Echo7f3";
        for (String path : List.of("/actuator/metrics/mediwish.no.such.meter",
                "/actuator/metrics/http.server.requests?tag=unknownKey:x",
                "/actuator/metrics/http.server.requests?tag=uri:" + longValue)) {
            var response = get("GET", path, token, null);
            assertThat(response.statusCode()).as(path).isEqualTo(404);
            assertThat(response.body()).doesNotContain("Echo7f3");
        }
        for (String tag : List.of("x", longValue)) {
            var response = get("GET", "/actuator/metrics/http.server.requests?tag=" + tag, token, null);
            assertThat(response.statusCode()).as("tag without a colon").isEqualTo(400);
            assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).isLessThan(512);
            assertThat(response.body()).doesNotContain("Echo7f3");
        }
    }

    private static List<String> responseLog(CapturedOutput output, int status, String requestId) {
        return output.getAll().lines()
                .filter(line -> line.contains("\"logger\":\"bd.mediwish.web.RequestCorrelationFilter\""))
                .filter(line -> line.contains("\"message\":\"HTTP response status=" + status + "\""))
                .filter(line -> line.contains("\"requestId\":\"" + requestId + "\""))
                .toList();
    }

    private static void assertLogLine(String line, int status, String requestId) {
        Map<?, ?> log = JSON.readValue(line, Map.class);
        assertThat(log.get("requestId")).isEqualTo(requestId);
        assertThat(log.get("message")).isEqualTo("HTTP response status=" + status);
    }

    private HttpResponse<String> get(String method, String path, String token, String body) throws Exception {
        var headers = new HashMap<String, String>();
        if (token != null) headers.put("Authorization", "Bearer " + token);
        if (body != null) headers.put("Content-Type", "application/json");
        return application.send(method, path, headers, body);
    }

    /** Registers a synthetic User, gives them {@code role} by SQL and signs in. */
    private Actor signIn(String role) throws Exception {
        String suffix = Long.toString(ThreadLocalRandom.current().nextLong(1L << 40), 36);
        String username = "diag_" + suffix;
        String password = "Synthetic-" + suffix + "-1";
        String mobile = "017" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
        var headers = Map.of("Content-Type", "application/json");
        assertThat(application.send("POST", "/api/auth/register", headers, JSON.writeValueAsString(Map.of(
                "username", username, "mobile", mobile, "password", password))).statusCode()).isEqualTo(201);
        UUID id = database.single("SELECT id FROM users WHERE username = ?", UUID.class, username);
        assertThat(database.update("UPDATE user_roles SET role = ? WHERE user_id = ?", role, id)).isOne();
        var login = application.send("POST", "/api/auth/login", headers,
                JSON.writeValueAsString(Map.of("identifier", username, "password", password)));
        assertThat(login.statusCode()).isEqualTo(200);
        return new Actor(id, (String) json(login).get("accessToken"));
    }
}
