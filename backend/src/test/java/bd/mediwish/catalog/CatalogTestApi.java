package bd.mediwish.catalog;

import bd.mediwish.environment.DeploymentEnvironment;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.time.Duration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Real HTTP catalog fixture with run-owned PostgreSQL and password-signed-in sessions for every role. */
final class CatalogTestApi implements AutoCloseable {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final List<String> CATALOG_FIELDS = List.of("name", "brandName", "genericName", "manufacturer",
            "dosageForm", "saleUnit", "description", "categoryId", "requireValidation");

    private final TestDatabase database;
    private final TestApplication application;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();

    private CatalogTestApi(TestDatabase database, TestApplication application) {
        this.database = database;
        this.application = application;
    }

    static CatalogTestApi start() throws Exception {
        return start(3);
    }

    static CatalogTestApi start(Class<?>... testConfigurations) throws Exception {
        return start(3, testConfigurations);
    }

    /** Concurrency fixtures keep the JDBC read timeout beyond their bounded lock-observation deadline. */
    static CatalogTestApi start(int socketTimeoutSeconds) throws Exception {
        return start(socketTimeoutSeconds, new Class<?>[0]);
    }

    static CatalogTestApi start(int socketTimeoutSeconds, Class<?>... testConfigurations) throws Exception {
        return start(DeploymentEnvironment.TESTING, socketTimeoutSeconds, testConfigurations);
    }

    /** Ticket 54: an instance under one deployment identity, on its own schema, namespace and capture directory. */
    static CatalogTestApi start(DeploymentEnvironment environment, int socketTimeoutSeconds,
                                Class<?>... testConfigurations) throws Exception {
        TestDatabase database = TestDatabase.create();
        try {
            return new CatalogTestApi(database, TestApplication.start(
                    applicationProperties(database.applicationProperties(environment), socketTimeoutSeconds),
                    testConfigurations));
        } catch (Exception failure) {
            database.close();
            throw failure;
        }
    }

    static Map<String, Object> applicationProperties(Map<String, Object> source, int socketTimeoutSeconds) {
        if (socketTimeoutSeconds < 1) throw new IllegalArgumentException("Socket timeout must be positive");
        Map<String, Object> properties = new HashMap<>(source);
        String url = (String) source.get("spring.datasource.url");
        properties.put("spring.datasource.url",
                url.replaceAll("(?<=[?&]socketTimeout=)[0-9]+", Integer.toString(socketTimeoutSeconds)));
        return properties;
    }

    TestDatabase database() { return database; }
    TestApplication application() { return application; }

    record Actor(UUID userId, String username, String token, String role) {}

    /** Registers a synthetic User, gives them one role, and signs in through the real API. */
    Actor actor(String role) throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String username = "catalog_" + suffix;
        String mobile = "017" + String.format("%08d", RANDOM.nextInt(100_000_000));
        String password = "Synthetic-" + suffix + "-1";
        var registration = send("POST", "/api/auth/register", (String) null,
                Map.of("username", username, "mobile", mobile, "email", "catalog." + suffix + "@example.test",
                        "password", password));
        assertThat(registration.statusCode()).isEqualTo(201);
        UUID userId = database.single("SELECT id FROM users WHERE username = ?", UUID.class, username);
        if (!"CUSTOMER".equals(role)) {
            assertThat(database.update("UPDATE user_roles SET role = ? WHERE user_id = ?", role, userId)).isOne();
        }
        var login = send("POST", "/api/auth/login", (String) null,
                Map.of("identifier", username, "password", password));
        assertThat(login.statusCode()).isEqualTo(200);
        Map<String, Object> session = json(login);
        assertThat(session).containsOnlyKeys("accessToken", "tokenType", "expiresIn", "user");
        assertThat(session.get("user")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP)
                .containsOnlyKeys("username", "mobile", "email", "role").containsEntry("role", role);
        String token = (String) session.get("accessToken");
        return new Actor(userId, username, token, role);
    }

    HttpResponse<String> send(String method, String path, Actor actor, Object body) throws Exception {
        return send(method, path, actor == null ? null : actor.token(), body);
    }

    HttpResponse<String> send(String method, String path, String token, Object body) throws Exception {
        Map<String, String> headers = new HashMap<>();
        if (token != null) headers.put("Authorization", "Bearer " + token);
        String encoded = null;
        if (body != null) {
            headers.put("Content-Type", "application/json");
            encoded = body instanceof String raw ? raw : JSON.writeValueAsString(body);
        }
        return application.send(method, path, headers, encoded);
    }

    /** GET with byte body (file downloads); asserts the shared no-store and server request-ID contract itself. */
    HttpResponse<byte[]> download(Actor actor, String pathAndQuery) throws Exception {
        var request = HttpRequest.newBuilder(application.uri(pathAndQuery)).timeout(Duration.ofSeconds(30)).GET();
        if (actor != null) request.header("Authorization", "Bearer " + actor.token());
        var response = client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("X-Request-ID")).singleElement().asString()
                .matches(TestApplication.UUID_PATTERN);
        return response;
    }

    Map<String, Object> category(Actor actor, String name) throws Exception {
        var response = send("POST", "/api/staff/categories", actor, Map.of("id", UUID.randomUUID(), "name", name));
        assertThat(response.statusCode()).isEqualTo(201);
        return json(response);
    }

    Map<String, Object> medicine(Actor actor, UUID categoryId) throws Exception {
        return createProduct(actor, draft("MEDICINE", categoryId));
    }

    Map<String, Object> equipment(Actor actor, UUID categoryId) throws Exception {
        return createProduct(actor, draft("EQUIPMENT", categoryId));
    }

    Map<String, Object> createProduct(Actor actor, Map<String, Object> draft) throws Exception {
        var response = send("POST", "/api/staff/products", actor, draft);
        assertThat(response.statusCode()).isEqualTo(201);
        return json(response);
    }

    static Map<String, Object> draft(String kind, UUID categoryId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("id", UUID.randomUUID());
        body.put("kind", kind);
        body.put("name", kind.equals("MEDICINE") ? "Synthetic medicine " + UUID.randomUUID()
                : "Synthetic equipment " + UUID.randomUUID());
        body.put("brandName", null);
        body.put("genericName", kind.equals("MEDICINE") ? "Synthetic generic" : null);
        body.put("manufacturer", null);
        body.put("dosageForm", kind.equals("MEDICINE") ? "Tablet 500 mg" : null);
        body.put("saleUnit", kind.equals("MEDICINE") ? "Strip of 10 tablets" : "1 piece");
        body.put("description", null);
        body.put("categoryId", categoryId);
        body.put("requireValidation", false);
        return body;
    }

    static Map<String, Object> catalogBody(Map<String, Object> product, Map<String, Object> changes) {
        Map<String, Object> body = new LinkedHashMap<>();
        for (String field : CATALOG_FIELDS) body.put(field, product.get(field));
        body.put("active", product.get("active"));
        body.put("version", product.get("version"));
        body.putAll(changes);
        return body;
    }

    Map<String, Object> price(Actor actor, Map<String, Object> product, String sellingPrice, String mrp)
            throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("sellingPrice", sellingPrice);
        body.put("mrp", mrp);
        body.put("version", product.get("version"));
        var response = send("PUT", "/api/staff/products/" + product.get("id") + "/pricing", actor, body);
        assertThat(response.statusCode()).isEqualTo(200);
        return json(response);
    }

    Map<String, Object> edit(Actor actor, Map<String, Object> product, Map<String, Object> changes) throws Exception {
        var response = send("PUT", "/api/staff/products/" + product.get("id"), actor, catalogBody(product, changes));
        assertThat(response.statusCode()).isEqualTo(200);
        return json(response);
    }

    Map<String, Object> get(Actor actor, Object id) throws Exception {
        var response = send("GET", "/api/staff/products/" + id, actor, null);
        assertThat(response.statusCode()).isEqualTo(200);
        return json(response);
    }

    /** One MD5 per table of the run's schema, to prove that requests wrote nothing; {@code skip} names tables left out. */
    Map<String, String> tableHashes(List<String> skip) throws SQLException {
        var hashes = new LinkedHashMap<String, String>();
        var tables = database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_type = 'BASE TABLE' ORDER BY table_name", row -> row.getString(1), database.schema());
        for (String table : tables) {
            if (!table.matches("[a-z][a-z0-9_]{0,62}")) throw new IllegalStateException("Unexpected table name");
            if (skip.contains(table)) continue;
            hashes.put(table, database.single("SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) "
                    + "FROM \"" + table + "\" r", String.class));
        }
        return hashes;
    }

    void replaceRole(Actor actor, String role) throws SQLException {
        assertThat(database.update("UPDATE user_roles SET role = ? WHERE user_id = ?", role, actor.userId())).isOne();
    }

    @Override
    public void close() throws Exception {
        try {
            client.close();
        } finally {
            try {
                application.close();
            } finally {
                database.close();
            }
        }
    }
}
