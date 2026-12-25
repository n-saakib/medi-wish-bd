package bd.mediwish.testsupport;

import bd.mediwish.environment.DeploymentEnvironment;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** Owns one disposable schema, never a database or another run's schema. */
public final class TestDatabase implements AutoCloseable {
    private static final String SYNTHETIC_JWT_SECRET = Base64.getEncoder().encodeToString(
            "medi-wish-integration-test-jwt-key-material".getBytes(StandardCharsets.UTF_8));
    private static final String[] TEST_SETTINGS = {
            "TEST_DB_HOST", "TEST_DB_PORT", "TEST_DB_NAME", "TEST_DB_USERNAME", "TEST_DB_PASSWORD"
    };
    private final String host;
    private final int port;
    private final String username;
    private final String password;
    private final String schema = "mw_it_" + UUID.randomUUID().toString().replace("-", "");
    private boolean created;
    /** Ticket 54: the non-{@code test-} namespace of the production variant, recorded once it is handed out. */
    private String productionNamespace;

    private TestDatabase() {
        var settings = loadSettings();
        host = defaulted(settings, "TEST_DB_HOST", "localhost");
        port = Integer.parseInt(defaulted(settings, "TEST_DB_PORT", "5432"));
        validateTarget(settings.get("TEST_DB_NAME"), schema);
        username = required(settings, "TEST_DB_USERNAME");
        password = required(settings, "TEST_DB_PASSWORD");
        if (!host.matches("[a-zA-Z0-9.:-]+") || port < 1 || port > 65535) {
            throw new IllegalArgumentException("Invalid test database host or port");
        }
    }

    private static Map<String, String> loadSettings() {
        Map<String, String> settings = new HashMap<>();
        locateDotEnv().ifPresent(path -> settings.putAll(readDotEnv(path)));
        for (String name : TEST_SETTINGS) {
            String environment = System.getenv(name);
            if (environment != null) {
                settings.put(name, environment);
                continue;
            }
            String systemProperty = System.getProperty(name);
            if (systemProperty != null) {
                settings.put(name, systemProperty);
            }
        }
        return settings;
    }

    private static String defaulted(Map<String, String> settings, String name, String fallback) {
        String value = settings.get(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static Optional<Path> locateDotEnv() {
        Path workingDirectory = Path.of(System.getProperty("user.dir")).toAbsolutePath().normalize();
        Path parent = workingDirectory.getParent();
        Path[] backendRoots = {
                workingDirectory,
                workingDirectory.resolve("backend"),
                parent,
                parent == null ? null : parent.resolve("backend")
        };
        for (Path backendRoot : backendRoots) {
            if (backendRoot == null || !Files.isRegularFile(backendRoot.resolve("pom.xml"))) {
                continue;
            }
            Path envFile = backendRoot.resolve(".env");
            if (Files.isRegularFile(envFile)) {
                return Optional.of(envFile);
            }
        }
        return Optional.empty();
    }

    static Map<String, String> readDotEnv(Path file) {
        Map<String, String> settings = new HashMap<>();
        if (!Files.isRegularFile(file)) {
            return settings;
        }
        try {
            for (String rawLine : Files.readAllLines(file, StandardCharsets.UTF_8)) {
                String line = rawLine.trim();
                if (line.isEmpty() || line.startsWith("#")) {
                    continue;
                }
                int separator = line.indexOf('=');
                if (separator <= 0) {
                    continue;
                }
                String name = line.substring(0, separator).trim();
                if (!name.matches("[A-Z][A-Z0-9_]*")) {
                    continue;
                }
                settings.put(name, line.substring(separator + 1).trim());
            }
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to read the local .env file", exception);
        }
        return settings;
    }

    public static TestDatabase create() throws SQLException {
        var database = new TestDatabase();
        try (var connection = database.connect(); var statement = connection.createStatement()) {
            database.verifyDatabase(connection);
            try (var extension = statement.executeQuery("SELECT n.nspname FROM pg_extension e "
                    + "JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'")) {
                validateSearchExtension(extension.next() ? extension.getString(1) : null);
            }
            statement.execute("CREATE SCHEMA " + database.schema);
            database.created = true;
            return database;
        }
    }

    static void validateTarget(String database, String schema) {
        if (!"medi_wish_test".equals(database) || schema == null
                || !schema.matches("mw_it_[a-f0-9]{32}")) {
            throw new IllegalArgumentException("Integration tests require medi_wish_test and a run-owned schema");
        }
    }

    /**
     * Product search needs {@code pg_trgm} installed once in {@code public} (run-script pre-install); a run never
     * installs it into its own schema, where dropping that schema would remove it under other runs.
     */
    static void validateSearchExtension(String extensionSchema) {
        if (!"public".equals(extensionSchema)) {
            throw new IllegalStateException(
                    "Integration tests require pg_trgm in schema public; pre-install it once as a superuser");
        }
    }

    static void validateTestDatabaseConnection(
            String database, int serverVersion, String connectedRole, String configuredRole,
            boolean superuser, boolean canCreateDatabase, boolean canCreateRoles) {
        if (!"medi_wish_test".equals(database)) {
            throw new IllegalStateException("Integration tests require medi_wish_test");
        }
        if (serverVersion / 10000 != 18) {
            throw new IllegalStateException("Integration tests require PostgreSQL 18");
        }
        if (connectedRole == null || connectedRole.isBlank() || !connectedRole.equals(configuredRole)) {
            throw new IllegalStateException("Integration tests require the configured PostgreSQL test role");
        }
        if (superuser || canCreateDatabase || canCreateRoles) {
            throw new IllegalStateException("Integration test role must not have SUPERUSER, CREATEDB, or CREATEROLE");
        }
    }

    private static String required(Map<String, String> settings, String name) {
        var value = settings.get(name);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Missing " + name + "; integration tests never fall back to development credentials");
        }
        return value;
    }

    /** A connection whose unqualified names resolve in this run's schema. */
    public Connection connect() throws SQLException {
        return DriverManager.getConnection("jdbc:postgresql://" + host + ":" + port
                + "/medi_wish_test?currentSchema=" + schema + ",public&connectTimeout=2&socketTimeout=3", username, password);
    }

    /** Runs one statement in this schema and returns its update count. */
    public int update(String sql, Object... parameters) throws SQLException {
        try (var connection = connect(); var statement = connection.prepareStatement(sql)) {
            bind(statement, parameters);
            return statement.executeUpdate();
        }
    }

    /** Maps every row a query in this schema returns. */
    public <T> List<T> query(String sql, Row<T> row, Object... parameters) throws SQLException {
        try (var connection = connect(); var statement = connection.prepareStatement(sql)) {
            bind(statement, parameters);
            try (var result = statement.executeQuery()) {
                List<T> rows = new ArrayList<>();
                while (result.next()) rows.add(row.map(result));
                return rows;
            }
        }
    }

    /** The first column of the single row a query in this schema returns. */
    public <T> T single(String sql, Class<T> type, Object... parameters) throws SQLException {
        List<T> values = query(sql, result -> result.getObject(1, type), parameters);
        if (values.size() != 1) throw new IllegalStateException("Expected one row but found " + values.size());
        return values.getFirst();
    }

    /** One MD5 per table of this schema, to prove that requests wrote nothing; {@code skip} names tables left out. */
    public Map<String, String> tableHashes(List<String> skip) throws SQLException {
        var hashes = new LinkedHashMap<String, String>();
        for (String table : query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_type = 'BASE TABLE' ORDER BY table_name", row -> row.getString(1), schema)) {
            if (!table.matches("[a-z][a-z0-9_]{0,62}")) throw new IllegalStateException("Unexpected table name");
            if (skip.contains(table)) continue;
            hashes.put(table, single("SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) "
                    + "FROM \"" + table + "\" r", String.class));
        }
        return hashes;
    }

    private static void bind(PreparedStatement statement, Object... parameters) throws SQLException {
        for (int i = 0; i < parameters.length; i++) statement.setObject(i + 1, parameters[i]);
    }

    @FunctionalInterface
    public interface Row<T> {
        T map(ResultSet result) throws SQLException;
    }

    private void verifyDatabase(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT current_database(), "
                     + "current_setting('server_version_num')::integer, current_user, "
                     + "rol.rolsuper, rol.rolcreatedb, rol.rolcreaterole "
                     + "FROM pg_roles AS rol WHERE rol.rolname = current_user")) {
            if (!result.next()) {
                throw new IllegalStateException("Integration tests could not verify the PostgreSQL test role");
            }
            validateTestDatabaseConnection(result.getString(1), result.getInt(2),
                    result.getString(3), username, result.getBoolean(4), result.getBoolean(5), result.getBoolean(6));
        }
    }

    public Map<String, Object> applicationProperties() {
        return applicationProperties(port);
    }

    /**
     * Ticket 54: this schema's properties under one deployment identity. {@code TESTING} is the default harness;
     * {@code PRODUCTION} is an in-process, locally simulated production instance: {@code app.environment=production}
     * and the non-{@code test-} namespace {@code it-prod-<schema suffix>} under the same storage root, recorded here and
     * deleted by {@link #close()} with the same confinement as the default namespace.
     */
    public Map<String, Object> applicationProperties(DeploymentEnvironment environment) {
        Map<String, Object> properties = new HashMap<>(applicationProperties());
        if (environment == DeploymentEnvironment.TESTING) return properties;
        productionNamespace = "it-prod-" + schema.substring("mw_it_".length());
        properties.put("app.environment", environment.value());
        properties.put("app.storage.namespace", productionNamespace);
        return properties;
    }

    public Map<String, Object> applicationProperties(int connectionPort) {
        Map<String, Object> properties = new HashMap<>();
        properties.put("server.port", "0");
        String connectionHost = connectionPort == port ? host : "127.0.0.1";
        properties.put("spring.datasource.url", "jdbc:postgresql://" + connectionHost + ":" + connectionPort
                + "/medi_wish_test?currentSchema=" + schema + ",public&connectTimeout=2&socketTimeout=3");
        properties.put("spring.datasource.username", username);
        properties.put("spring.datasource.password", password);
        properties.put("spring.liquibase.default-schema", schema);
        properties.put("spring.liquibase.liquibase-schema", schema);
        properties.put("spring.jpa.properties.hibernate.default_schema", schema);
        // Keeps JobRunr's tables in this schema too when the compatibility profile puts it on the classpath.
        properties.put("jobrunr.database.table-prefix", schema + ".");
        // Ticket 54: development and automated tests run as the testing environment; the production variant overrides it.
        properties.put("app.environment", "testing");
        // Ticket 65: the product default for API error text is Bangla; existing suites that read English keep it by this pin.
        // ApiLocaleIT and the other Bangla ITs restart with app.i18n.default-locale=bn.
        properties.put("app.i18n.default-locale", "en");
        properties.putAll(syntheticAuthProperties());
        properties.putAll(syntheticStorageProperties(storageNamespace()));
        // Illustrative Ticket 25 Delivery Fee; never a real-looking amount.
        properties.put("app.checkout.delivery-fee", "17.25");
        // Ticket 26: local capture adapter in this instance's own directory; ITs drive the worker with runOnce(now).
        properties.put("app.notifications.provider", "capture");
        properties.put("app.notifications.capture-directory", createCaptureDirectory().toString());
        properties.put("app.notifications.worker-enabled", "false");
        // Ticket 47: the closure sweep is driven by ClosureSweep.runOnce(), as the worker is by runOnce(now); only
        // AccountClosureCompletionSweepIT restarts the application with it on.
        properties.put("app.closure.sweep-enabled", "false");
        // Ticket 53: no scheduled monitor check; ITs call OperationalMonitor.runOnce(now) with explicit instants.
        properties.put("app.monitoring.enabled", "false");
        // Ticket 49: no scheduled Most Sold poll; ITs call MostSoldJob.runIfDue(asOf) with explicit instants.
        properties.put("app.most-sold.worker-enabled", "false");
        // Ticket 30: every request comes from 127.0.0.1, so shared-app ITs never meet the guest lookup limiter; only
        // GuestOrderLookupLimitIT and ApiLocaleIT lower these.
        properties.put("app.guest-orders.lookup-limits.per-client", "1000");
        properties.put("app.guest-orders.lookup-limits.per-tracking-number-and-client", "1000");
        // Ticket 77: likewise for sign-in, registration and recovery; only PublicAuthLimitIT lowers these.
        properties.put("app.auth.attempt-limits.sign-in-per-identifier-and-client", "1000");
        properties.put("app.auth.attempt-limits.sign-in-per-client", "1000");
        properties.put("app.auth.attempt-limits.registration-per-client", "1000");
        properties.put("app.auth.attempt-limits.recovery-per-client", "1000");
        // Ticket 78: likewise for guest placement (mobile, browser, address); only GuestOrderLookupLimitIT lowers these.
        properties.put("app.checkout.guest-placement-limits.per-mobile", "1000");
        properties.put("app.checkout.guest-placement-limits.per-browser", "1000");
        properties.put("app.checkout.guest-placement-limits.per-client", "1000");
        return properties;
    }

    /** This instance's notification capture directory, {@code target/test-notification-capture/<namespace>}. */
    public Path captureDirectory() {
        return backendRoot().resolve("target/test-notification-capture").resolve(storageNamespace())
                .toAbsolutePath().normalize();
    }

    /** The capture adapter never creates its directory, so it exists before any start. */
    private Path createCaptureDirectory() {
        try {
            return Files.createDirectories(captureDirectory());
        } catch (IOException error) { throw new IllegalStateException("Unable to create the capture directory", error); }
    }

    /** Supplies non-production auth configuration required by isolated application startups. */
    public static Map<String, Object> syntheticAuthProperties() {
        return Map.of(
                "app.auth.jwt-secret", SYNTHETIC_JWT_SECRET,
                "app.auth.cookie.secure", "false");
    }

    private String storageNamespace() { return "test-it-" + schema.substring("mw_it_".length()); }

    public static Map<String, Object> syntheticStorageProperties(String namespace) {
        if (namespace == null || !namespace.matches("test-[a-z0-9-]{1,58}"))
            throw new IllegalArgumentException("Invalid test storage namespace");
        return Map.of("app.storage.provider", "local", "app.storage.local-root", storageRoot().toString(),
                "app.storage.namespace", namespace);
    }

    private static Path storageRoot() {
        return backendRoot().resolve("target/test-object-storage").toAbsolutePath().normalize();
    }

    private static Path backendRoot() {
        Path working = Path.of(System.getProperty("user.dir")).toAbsolutePath().normalize();
        Path parent = working.getParent();
        for (Path candidate : new Path[] { working, working.resolve("backend"), parent,
                parent == null ? null : parent.resolve("backend") }) {
            if (candidate != null && Files.isRegularFile(candidate.resolve("pom.xml"))) return candidate;
        }
        throw new IllegalStateException("Backend root not found");
    }

    private void deleteStorage() {
        try {
            deleteNamespace(storageRoot(), storageNamespace());
        } finally {
            if (productionNamespace != null) deleteNamespace(storageRoot(), productionNamespace);
        }
    }

    private void deleteCaptureDirectory() { deleteNamespace(captureDirectory().getParent(), storageNamespace()); }

    /** Deletes one namespace directory this instance recorded under {@code root}, never anything outside it. */
    private void deleteNamespace(Path root, String name) {
        Path namespace = root.resolve(name).normalize();
        if (!namespace.startsWith(root) || namespace.equals(root)) throw new IllegalStateException("Invalid test storage path");
        if (!Files.exists(namespace)) return;
        try (var paths = Files.walk(namespace)) {
            for (Path path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) Files.delete(path);
        } catch (IOException error) { throw new IllegalStateException("Unable to clean test storage", error); }
    }

    public String schema() { return schema; }
    public String host() { return host; }
    public int port() { return port; }

    @Override
    public void close() throws SQLException {
        if (!created) return;
        validateTarget("medi_wish_test", schema);
        try (var connection = connect(); var statement = connection.createStatement()) {
            verifyDatabase(connection);
            statement.execute("DROP SCHEMA " + schema + " CASCADE");
            created = false;
            try {
                deleteStorage();
            } finally {
                deleteCaptureDirectory();
            }
        }
    }
}
