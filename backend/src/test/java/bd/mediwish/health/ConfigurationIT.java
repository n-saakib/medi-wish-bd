package bd.mediwish.health;

import bd.mediwish.MediWishApplication;
import bd.mediwish.environment.DeploymentEnvironment;
import bd.mediwish.environment.EnvironmentConfiguration;
import bd.mediwish.monitoring.MonitoringConfiguration;
import bd.mediwish.notification.NotificationConfiguration;
import bd.mediwish.storage.StorageConfiguration;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.core.env.MapPropertySource;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class ConfigurationIT {
    /** One schema for every row of the settings table: each row is {@code testing}, so none depends on another. */
    private static TestDatabase settingsDatabase;

    @BeforeAll
    static void createSettingsDatabase() throws SQLException {
        settingsDatabase = TestDatabase.create();
    }

    @AfterAll
    static void dropSettingsDatabase() throws SQLException {
        if (settingsDatabase != null) settingsDatabase.close();
    }

    /**
     * One broken setting per validator refuses a real web start with that rule, which shows that the check is connected;
     * the other values of each rule are in the unit tests. With no profile the hosted rules apply. One
     * row is a binder failure.
     * CFG-26-01, CT-53-04, E11; Ticket 54 R-54-01: fail closed, no fallback to a live provider, tagged regression.
     */
    @Tag("regression")
    @ParameterizedTest(name = "{1}={2}")
    @MethodSource("invalidSettings")
    void anInvalidSettingRefusesAWebStartWithoutPrintingAValue(String profile, String setting, String value, String rule,
                                                               CapturedOutput output) {
        Map<String, Object> properties = new HashMap<>(settingsDatabase.applicationProperties());
        if (profile == null) {
            properties.put("app.cors.allowed-origins", "https://shop.example.test");
            properties.put("app.auth.cookie.secure", "true");
        }
        properties.put(setting, value);
        String[] profiles = profile == null ? new String[0] : new String[] {profile};

        if (rule == null) {
            // A bad datasource URL is refused by the driver, not by a rule of ours; no connection is made.
            String secret = "never-log-this-database-password-3fe9";
            properties.put("spring.datasource.username", "synthetic-test-user");
            properties.put("spring.datasource.password", secret);
            assertThatThrownBy(() -> run(properties, profiles))
                    .hasRootCauseInstanceOf(IllegalArgumentException.class)
                    .hasStackTraceContaining("jdbc")
                    .hasStackTraceContaining("url");
            assertThat(output.getAll()).contains("Application run failed").hasSizeLessThan(65536);
        } else {
            assertThatThrownBy(() -> run(properties, profiles))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .hasRootCauseMessage(rule);
            // Binder failures print the failure analysis instead of the generic run-failed line.
            assertThat(output.getAll()).containsAnyOf("Application run failed", "APPLICATION FAILED TO START");
        }
        assertThat(output.getAll()).doesNotContain("ops-secret-without-at",
                String.valueOf(properties.get("spring.datasource.password")),
                String.valueOf(properties.get("app.auth.jwt-secret")));
    }

    static Stream<Arguments> invalidSettings() {
        return Stream.of(
                Arguments.of("test", "spring.datasource.url", "not-a-jdbc-url", null),
                Arguments.of(null, "app.auth.cookie.secure", "false", "hosted auth cookies must be Secure"),
                Arguments.of(null, "app.auth.jwt-secret", "bmV2ZXItbG9nLXRoaXMtc2hvcnQta2V5",
                        "auth JWT secret must be Base64 of at least 32 bytes"),
                Arguments.of("test", "app.checkout.delivery-fee", "",
                        "app.checkout.delivery-fee must be an amount from 0.00 to 9999999.99"),
                Arguments.of("test", "app.notifications.provider", "", NotificationConfiguration.PROVIDER_RULE),
                // A binder failure: the rule is thrown while the properties are bound.
                Arguments.of("test", "app.auth.current-password.attempts-per-window", "0",
                        "auth current-password attempts-per-window must be at least one"),
                // The lease must outlast a claimed batch: 50 x PT10S >= PT2M.
                Arguments.of("test", "app.notifications.batch-size", "50", NotificationConfiguration.LEASE_RULE),
                Arguments.of("test", "app.monitoring.alert-recipients", "ops-a@example.test,ops-secret-without-at",
                        MonitoringConfiguration.RECIPIENTS_RULE),
                // Default lease PT2M and poll interval PT5S: worker-stall-after must exceed PT4M5S.
                Arguments.of("test", "app.monitoring.worker-stall-after", "PT4M5S",
                        MonitoringConfiguration.WORKER_STALL_RULE));
    }

    /**
     * CT-54-03: the namespace prefix follows the identity, not the profile; each prefix row is pinned to the profile on
     * which the profile-keyed rule would have passed it. Local storage is refused without a local profile.
     */
    @Tag("contract")
    @ParameterizedTest(name = "{0} {1} under ''{3}''")
    @CsvSource({
            "TESTING, it-t54-, true, local, " + StorageConfiguration.TEST_NAMESPACE_RULE,
            "PRODUCTION, test-t54-, true, test, " + StorageConfiguration.NON_TEST_NAMESPACE_RULE,
            "PRODUCTION, prod-check, false, '', " + StorageConfiguration.LOCAL_PROFILE_RULE})
    void theStorageRulesFollowIdentityAndProfile(DeploymentEnvironment identity, String prefix, boolean randomSuffix,
                                                 String profile, String rule, CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties(identity));
            String namespace = randomSuffix
                    ? prefix + HexFormat.of().toHexDigits(ThreadLocalRandom.current().nextInt()) : prefix;
            properties.put("app.storage.namespace", namespace);
            if (profile.isEmpty()) {
                properties.put("app.auth.cookie.secure", "true");
                properties.put("app.cors.allowed-origins", "https://shop.example.test");
            }
            String[] profiles = profile.isEmpty() ? new String[0] : new String[] {profile};

            try {
                assertThatThrownBy(() -> run(properties, profiles))
                        .isInstanceOf(IllegalStateException.class).hasMessage(rule);
                assertNoFiles(properties);
                assertOmits("captured output", output.getAll(), Stream.concat(secrets(properties).stream(),
                        Stream.of(namespace, String.valueOf(properties.get("app.storage.local-root")))).toList());
            } finally {
                deleteNamespace(properties);
            }
        }
    }

    /**
     * Ticket 79: an unknown provider and a blank bucket or region refuse the start. The hosted row, {@code s3} in
     * production with no profile, passes storage and is refused only by the notification check.
     */
    @Tag("contract")
    @ParameterizedTest(name = "{0} {1} bucket ''{2}'' region ''{3}''")
    @CsvSource({
            "TESTING, t79-unknown-marker, t79-bucket-marker, zz-mark-1, " + StorageConfiguration.PROVIDER_RULE,
            "TESTING, s3, '', zz-mark-1, " + StorageConfiguration.BUCKET_RULE,
            "TESTING, s3, t79-bucket-marker, '', " + StorageConfiguration.REGION_RULE,
            "PRODUCTION, s3, t79-bucket-marker, zz-mark-1, " + NotificationConfiguration.CAPTURE_PROFILE_RULE})
    void theStorageProviderAndItsSettingsDecideTheStart(DeploymentEnvironment identity, String provider, String bucket,
            String region, String rule, CapturedOutput output) throws Exception {
        boolean hosted = identity == DeploymentEnvironment.PRODUCTION;
        // A production start needs a schema of its own; the testing rows share the class's.
        try (var own = hosted ? TestDatabase.create() : null) {
            var properties = new HashMap<>((hosted ? own : settingsDatabase).applicationProperties(identity));
            properties.put("app.storage.provider", provider);
            properties.put("app.storage.s3.bucket", bucket);
            properties.put("app.storage.s3.region", region);
            if (hosted) {
                properties.put("app.auth.cookie.secure", "true");
                properties.put("app.cors.allowed-origins", "https://shop.example.test");
            }
            String[] profiles = hosted ? new String[0] : new String[] {"test"};

            assertThat(refusal(() -> run(properties, profiles))).hasMessage(rule);
            assertNoFiles(properties);
            assertOmits("captured output", output.getAll(), Stream.concat(secrets(properties).stream(),
                    Stream.of(bucket, region, String.valueOf(properties.get("app.storage.namespace")),
                                    provider.equals("s3") ? "" : provider)
                            .filter(value -> !value.isBlank())).toList());
        }
    }

    /** Ticket 57 E2E-57-01: the hosted testing start, so the notification check receives the identity. */
    @Test
    @Tag("contract")
    @Tag("sanity")
    void aTestingStartWithNoProfileAcceptsCapture(CapturedOutput output) {
        var properties = new HashMap<>(settingsDatabase.applicationProperties(DeploymentEnvironment.TESTING));
        String bucket = "t57-bucket-marker";
        String region = "zz-mark-1";
        properties.put("app.storage.provider", "s3");
        properties.put("app.storage.s3.bucket", bucket);
        properties.put("app.storage.s3.region", region);
        properties.put("app.auth.cookie.secure", "true");
        properties.put("app.cors.allowed-origins", "https://shop.example.test");

        assertThatCode(() -> run(properties)).doesNotThrowAnyException();
        assertOmits("captured output", output.getAll(), Stream.concat(secrets(properties).stream(),
                Stream.of(bucket, region, String.valueOf(properties.get("app.storage.namespace")))).toList());
    }

    /**
     * The one-off operator command starts no web server and needs no web, notification or monitoring setting.
     * E11, CFG-26-01, CT-53-04, R-53-05, R-54-01.
     */
    @Test
    @Tag("regression")
    void theNonWebCommandNeedsNoWebSetting(CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put("app.checkout.delivery-fee", "");
            properties.keySet().removeIf(key -> key.startsWith("app.notifications.")
                    || key.startsWith("app.monitoring."));
            // Ticket 53 R-53-05: cleared explicitly, so an APP_NOTIFICATIONS_PROVIDER in the environment cannot supply it.
            properties.put("app.notifications.provider", "");
            properties.put("app.monitoring.worker-stall-after", "PT1S");
            properties.put("app.monitoring.alert-recipients", "ops-secret-without-at");

            assertThatCode(() -> run(properties, WebApplicationType.NONE, "test")).doesNotThrowAnyException();
            assertOmits("captured output", output.getAll(), secrets(properties));
        }
    }

    // ---- Ticket 54: environment identity and claim-bypass guard ----

    /**
     * CT-54-01: a missing, blank or unknown identity refuses the web start and the first-Admin command, echoing nothing.
     * S-54-02 (sanity): the missing-identity row.
     */
    @Tag("contract")
    @Tag("sanity")
    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidIdentities")
    void aMissingOrInvalidIdentityRefusesEveryStartBeforeMigration(String row, String value, boolean nonWeb,
                                                                   CapturedOutput output) throws Exception {
        assertIdentityRefused(value, nonWeb, output);
    }

    static Stream<Arguments> invalidIdentities() {
        return Stream.of(Arguments.of("missing", null, false), Arguments.of("blank", "", false),
                Arguments.of("staging", "staging", false), Arguments.of("missing, first-Admin command", null, true));
    }

    private static void assertIdentityRefused(String value, boolean nonWeb, CapturedOutput output) throws Exception {
        if (value == null && System.getenv("APP_ENVIRONMENT") != null) {
            fail("environment block: APP_ENVIRONMENT is set in the test process; remove it and rerun");
        }
        assertThat(DeploymentEnvironment.RULE).isEqualTo("app.environment must be production or testing");
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.remove("app.environment");
            if (value != null) properties.put("app.environment", value);
            if (nonWeb) properties.put("spring.main.web-application-type", "none");

            // The type is fixed before initializers run, so the property alone would still start a web context.
            var type = nonWeb ? WebApplicationType.NONE : null;
            assertThat(refusal(() -> run(properties, type, "test"))).hasMessage(DeploymentEnvironment.RULE);
            assertThat(tables(database, database.schema())).as("no table, not even the Liquibase lock").isZero();
            assertNoFiles(properties);
            assertOmits("captured output", output.getAll(), secrets(properties));
            if (value != null && !value.isBlank()) assertThat(output.getAll()).doesNotContain(value);
        }
    }

    /**
     * CT-54-04 / R-54-05: a start that could migrate without the claim, on another connection or in another schema than
     * the one claimed, is refused before any table exists, echoing no value.
     */
    @Tag("contract")
    @Tag("regression")
    @ParameterizedTest(name = "{0}={1}")
    @CsvSource({
            "spring.liquibase.enabled, false",
            "spring.liquibase.url, jdbc:postgresql://t54-liquibase-url-marker.invalid:5432/t54",
            "spring.liquibase.default-schema, public"})
    void aStartThatCouldBypassTheClaimIsRefused(String property, String value, CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            boolean otherSchema = property.equals("spring.liquibase.default-schema");
            if (otherSchema) {
                assumeTrue(!database.single("SELECT has_schema_privilege(current_user, 'public', 'CREATE')", Boolean.class),
                        "environment block: the test role can create in public, so a migration there would not be caught");
            }
            long publicTables = tables(database, "public");
            var properties = new HashMap<>(database.applicationProperties());
            properties.put(property, value);

            assertThat(refusal(() -> run(properties, "test"))).hasMessage(EnvironmentConfiguration.LIQUIBASE_RULE);
            assertThat(tables(database, database.schema())).isZero();
            if (otherSchema) assertThat(tables(database, "public")).as("public untouched").isEqualTo(publicTables);
            if (property.equals("spring.liquibase.url")) {
                assertOmits("captured output", output.getAll(), List.of(value));
            }
            assertOmits("captured output", output.getAll(), secrets(properties));
        }
    }

    /**
     * T70-1: a refused start ends the real process with exit code 1; a catch in {@code main} or a thread that keeps
     * running would leave a dead server that looks started. The child gets no database, JWT or provider setting.
     */
    @Tag("contract")
    @ParameterizedTest(name = "APP_ENVIRONMENT {0}")
    @CsvSource(value = {"absent, NULL", "staging, staging"}, nullValues = "NULL")
    void aRefusedStartEndsTheProcessWithExitCodeOne(String row, String identity, @TempDir Path directory)
            throws Exception {
        // An argument file, because a Windows command line cannot hold the test class path.
        Path arguments = Files.write(directory.resolve("java.args"), List.of("-cp",
                '"' + System.getProperty("java.class.path").replace("\\", "\\\\") + '"',
                MediWishApplication.class.getName()));
        Path log = directory.resolve("child.log");
        var builder = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "@" + arguments).directory(directory.toFile()).redirectErrorStream(true).redirectOutput(log.toFile());
        var environment = builder.environment();
        String systemRoot = System.getenv("SystemRoot");
        environment.clear();
        if (systemRoot != null) environment.put("SystemRoot", systemRoot);
        environment.put("TEMP", directory.toString());
        environment.put("TMP", directory.toString());
        if (identity != null) environment.put("APP_ENVIRONMENT", identity);

        Process child = builder.start();
        try {
            assertThat(child.waitFor(60, TimeUnit.SECONDS)).as("the process ended by itself").isTrue();
            String output = Files.readString(log, StandardCharsets.UTF_8);
            assertThat(output).contains(DeploymentEnvironment.RULE);
            assertThat(child.exitValue()).as("exit code").isEqualTo(1);
            if (identity != null) assertThat(output).doesNotContain(identity);
        } finally {
            child.destroyForcibly().waitFor(30, TimeUnit.SECONDS);
        }
    }

    /** The most specific cause of a refused start: the validator's own exception, wrapped or not. */
    private static Throwable refusal(ThrowingCallable start) {
        Throwable failure = catchThrowable(start);
        assertThat(failure).as("the start was refused").isNotNull();
        Throwable cause = NestedExceptionUtils.getMostSpecificCause(failure);
        assertThat(cause).isInstanceOf(IllegalStateException.class);
        return cause;
    }

    private static long tables(TestDatabase database, String schema) throws SQLException {
        return database.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ?", Long.class,
                schema);
    }

    /** No capture file and no storage namespace directory for the refused start. */
    private static void assertNoFiles(Map<String, Object> properties) throws Exception {
        Path captures = Path.of(String.valueOf(properties.get("app.notifications.capture-directory")));
        if (Files.exists(captures)) assertThat(captures).isEmptyDirectory();
        assertThat(Path.of(String.valueOf(properties.get("app.storage.local-root")),
                String.valueOf(properties.get("app.storage.namespace")))).doesNotExist();
    }

    /** The run role's database password and the JWT secret, checked without printing them. */
    private static List<String> secrets(Map<String, Object> properties) {
        return List.of(String.valueOf(properties.get("spring.datasource.password")),
                String.valueOf(properties.get("app.auth.jwt-secret")));
    }

    /** Removes the namespace directory a broken guard could have created, confined to the storage root. */
    private static void deleteNamespace(Map<String, Object> properties) throws IOException {
        Path root = Path.of(String.valueOf(properties.get("app.storage.local-root"))).toAbsolutePath().normalize();
        Path namespace = root.resolve(String.valueOf(properties.get("app.storage.namespace"))).normalize();
        if (!namespace.startsWith(root) || namespace.equals(root) || !Files.exists(namespace)) return;
        try (var paths = Files.walk(namespace)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.delete(path);
        }
    }

    private static void run(Map<String, Object> properties, String... profiles) {
        run(properties, null, profiles);
    }

    private static void run(Map<String, Object> properties, WebApplicationType type, String... profiles) {
        var application = new SpringApplication(MediWishApplication.class);
        if (type != null) application.setWebApplicationType(type);
        application.setAdditionalProfiles(profiles);
        application.addInitializers(context -> context.getEnvironment().getPropertySources().addFirst(
                new MapPropertySource("configuration-test", properties)));
        application.run().close();
    }
}
