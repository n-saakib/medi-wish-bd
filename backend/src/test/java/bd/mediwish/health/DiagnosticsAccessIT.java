package bd.mediwish.health;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.MAP;

/**
 * Ticket 53 access to the protected diagnostics over real HTTP and PostgreSQL: IT-53-11 (4.1 matrix, OQ1 = Admin and
 * Moderator read), R-53-02 (tooling never public, Admin included) and S-53-03. Access-only, so one application per
 * class; the monitor is off ({@code TestDatabase}), so health shows {@code operations} {@code UNKNOWN}.
 */
@Tag("integration")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DiagnosticsAccessIT {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final List<String> DIAGNOSTICS =
            List.of("/actuator/health", "/actuator/metrics", "/actuator/metrics/http.server.requests");
    private static final List<String> TOOLING = List.of("/actuator", "/actuator/health/db",
            "/actuator/health/readiness/db", "/actuator/prometheus", "/actuator/env", "/actuator/configprops",
            "/actuator/info", "/actuator/loggers", "/actuator/heapdump", "/actuator/threaddump", "/actuator/mappings",
            "/actuator/beans", "/actuator/scheduledtasks", "/v3/api-docs", "/dashboard", "/jobrunr");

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

    @Test
    @DisplayName("IT-53-11 @cross-08-53 @cross-03-53 only Admin and Moderator read the diagnostics; others are refused")
    void onlyAdminAndModeratorReadTheDiagnostics() throws Exception {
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
        var unauthenticated = new HashMap<String, String>();
        unauthenticated.put("anonymous", null);
        unauthenticated.put("forged", "forged.token.value");
        unauthenticated.put("expired", expired.token());
        unauthenticated.put("revoked", revoked.token());
        unauthenticated.put("demoted", demoted.token());
        var customer = signIn("CUSTOMER").token();
        var deliveryPerson = signIn("DELIVERY_PERSON").token();
        var moderator = signIn("MODERATOR").token();

        for (String path : DIAGNOSTICS) {
            for (var entry : unauthenticated.entrySet()) {
                assertError(get("GET", path, entry.getValue(), null), 401, "AUTHENTICATION_REQUIRED");
            }
            for (String refused : List.of(customer, deliveryPerson)) {
                assertError(get("GET", path, refused, null), 403, "ACCESS_DENIED");
            }
            for (String reader : List.of(moderator, admin.token())) {
                var read = get("GET", path, reader, null);
                if (path.equals("/actuator/health")) {
                    assertThat(read.statusCode()).isIn(200, 503);
                    assertThat(json(read).get("components")).asInstanceOf(MAP).containsKey("operations");
                } else {
                    assertThat(read.statusCode()).as(path).isEqualTo(200);
                }
            }
            for (String method : List.of("POST", "DELETE")) {
                int status = get(method, path, admin.token(), null).statusCode();
                assertThat(status).as("%s %s", method, path).isIn(401, 403);
            }
        }
    }

    @Test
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

    @Test
    @Tag("regression")
    @DisplayName("R-53-02 @cross-08-53 tooling endpoints stay denied for everyone, Admin included")
    void toolingEndpointsStayDeniedForEveryone() throws Exception {
        var tokens = new java.util.ArrayList<String>();
        tokens.add(null);
        for (String role : List.of("CUSTOMER", "MODERATOR", "ADMIN")) tokens.add(signIn(role).token());
        for (String path : TOOLING) {
            for (String token : tokens) {
                assertThat(get("GET", path, token, null).statusCode()).as(path).isEqualTo(401);
            }
        }
    }

    @Test
    @Tag("sanity")
    @DisplayName("S-53-03 @cross-01-53 health refuses anonymous and Customer with bounded envelopes; a Moderator reads it")
    void healthRefusesAnonymousAndCustomerAndAModeratorReadsIt() throws Exception {
        assertError(get("GET", "/actuator/health", null, null), 401, "AUTHENTICATION_REQUIRED");
        assertError(get("GET", "/actuator/health", signIn("CUSTOMER").token(), null), 403, "ACCESS_DENIED");
        var moderator = get("GET", "/actuator/health", signIn("MODERATOR").token(), null);
        assertThat(moderator.statusCode()).isIn(200, 503);
        assertThat(json(moderator).get("components")).asInstanceOf(MAP).containsKey("operations");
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
