package bd.mediwish.health;

import bd.mediwish.MediWishApplication;
import bd.mediwish.environment.DeploymentEnvironment;
import bd.mediwish.environment.EnvironmentConfiguration;
import bd.mediwish.monitoring.MonitoringConfiguration;
import bd.mediwish.notification.NotificationConfiguration;
import bd.mediwish.storage.StorageConfiguration;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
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
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class ConfigurationIT {
    @Test
    void invalidDatasourceConfigurationFailsBeforeConnectingWithoutPrintingPassword(CapturedOutput output) {
        String secret = "never-log-this-database-password-3fe9";
        Map<String, Object> properties = new HashMap<>(TestDatabase.syntheticAuthProperties());
        // Ticket 54: set explicitly, so the start reaches the JDBC-URL cause instead of the identity rule.
        properties.put("app.environment", "testing");
        properties.put("server.port", "0");
        properties.put("spring.datasource.url", "not-a-jdbc-url");
        properties.put("spring.datasource.username", "synthetic-test-user");
        properties.put("spring.datasource.password", secret);

        assertThatThrownBy(() -> run(properties, "test"))
                .hasRootCauseInstanceOf(IllegalArgumentException.class)
                .hasStackTraceContaining("jdbc")
                .hasStackTraceContaining("url");
        assertThat(output.getAll())
                .contains("Application run failed")
                .doesNotContain(secret)
                .hasSizeLessThan(65536);
    }

    /**
     * With no active profile the hosted rules apply; the datasource is valid, so startup fails on the auth rule itself.
     * Ticket 54 R-54-01: fail-closed auth rules, tagged regression.
     */
    @Tag("regression")
    @ParameterizedTest(name = "{2}")
    @CsvSource({
            "app.auth.cookie.secure, false, hosted auth cookies must be Secure",
            "app.auth.jwt-secret, bmV2ZXItbG9nLXRoaXMtc2hvcnQta2V5, auth JWT secret must be Base64 of at least 32 bytes",
            "app.auth.current-password.attempts-per-window, 0, auth current-password attempts-per-window must be at least one",
            "app.auth.current-password.window, PT0S, auth current-password window lifetime must be at least one second"})
    void anInvalidAuthSettingFailsStartupWithAValidDatasource(String property, String value, String rule,
                                                               CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            Map<String, Object> properties = new HashMap<>(database.applicationProperties());
            properties.put("app.cors.allowed-origins", "https://shop.example.test");
            properties.put("app.auth.cookie.secure", "true");
            properties.put(property, value);

            assertThatThrownBy(() -> run(properties)).hasRootCauseMessage(rule);
            // Binder failures print the failure analysis instead of the generic run-failed line.
            assertThat(output.getAll()).containsAnyOf("Application run failed", "APPLICATION FAILED TO START").doesNotContain(
                    String.valueOf(properties.get("app.auth.jwt-secret")),
                    String.valueOf(properties.get("spring.datasource.password")));
        }
    }

    @ParameterizedTest
    @CsvSource({
            "app.storage.provider, '', app.storage.provider must be local",
            "app.storage.provider, s3, app.storage.provider must be local",
            "app.storage.local-root, relative, app.storage.local-root must be an absolute path",
            "app.storage.namespace, '', app.storage.namespace must be a valid namespace",
            "app.storage.namespace, Invalid_Name, app.storage.namespace must be a valid namespace",
            "app.storage.namespace, dev-images, " + StorageConfiguration.TEST_NAMESPACE_RULE})
    void invalidStorageConfigurationRefusesStartupWithoutLeakingValues(String property, String value, String rule,
            CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put(property, value);
            assertThatThrownBy(() -> run(properties, "test")).isInstanceOf(IllegalStateException.class).hasMessage(rule);
            assertThat(output.getAll()).doesNotContain(String.valueOf(properties.get("spring.datasource.password")),
                    String.valueOf(properties.get("app.auth.jwt-secret")));
        }
    }

    /** Ticket 54: the production identity, so the non-{@code test-} namespace passes and the profile rule is reached. */
    @Test void localAdapterRefusesHostedProfiles(CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties(DeploymentEnvironment.PRODUCTION));
            properties.put("app.auth.cookie.secure", "true");
            properties.put("app.cors.allowed-origins", "https://shop.example.test");
            properties.put("app.storage.namespace", "prod-check");
            assertThatThrownBy(() -> run(properties))
                    .isInstanceOf(IllegalStateException.class).hasMessage(bd.mediwish.storage.StorageConfiguration.LOCAL_PROFILE_RULE);
            assertThat(output.getAll()).doesNotContain(String.valueOf(properties.get("spring.datasource.password")));
        }
    }

    /** Ticket 25 E11: the Delivery Fee has no default; a web start refuses a blank one, the non-web command needs none. */
    @Test
    void aBlankDeliveryFeeFailsAWebStartButNotTheNonWebCommand(CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put("app.checkout.delivery-fee", "");
            assertThatThrownBy(() -> run(properties, "test"))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .hasRootCauseMessage("app.checkout.delivery-fee must be an amount from 0.00 to 9999999.99");
            assertThatCode(() -> run(properties, WebApplicationType.NONE, "test")).doesNotThrowAnyException();
            assertThat(output.getAll()).doesNotContain(String.valueOf(properties.get("spring.datasource.password")),
                    String.valueOf(properties.get("app.auth.jwt-secret")));
        }
    }

    /**
     * Ticket 26 CFG-26-01: a web start needs a notification provider; the non-web command needs no notification setting.
     * Ticket 54 R-54-01: no fallback to a live provider, tagged regression.
     */
    @Test
    @Tag("regression")
    void aBlankNotificationProviderFailsAWebStartButTheNonWebCommandNeedsNoNotificationSetting(CapturedOutput output)
            throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put("app.notifications.provider", "");
            assertThatThrownBy(() -> run(properties, "test"))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .hasRootCauseMessage(NotificationConfiguration.PROVIDER_RULE);
            var withoutNotifications = new HashMap<>(database.applicationProperties());
            withoutNotifications.keySet().removeIf(key -> key.startsWith("app.notifications."));
            // Ticket 53 R-53-05: cleared explicitly, so an APP_NOTIFICATIONS_PROVIDER in the environment cannot supply it.
            withoutNotifications.put("app.notifications.provider", "");
            assertThatCode(() -> run(withoutNotifications, WebApplicationType.NONE, "test")).doesNotThrowAnyException();
            assertThat(output.getAll()).doesNotContain(String.valueOf(properties.get("spring.datasource.password")),
                    String.valueOf(properties.get("app.auth.jwt-secret")));
        }
    }

    /** Ticket 26 CFG-26-01: the lease must outlast a whole claimed batch, {@code lease > batch-size x provider-timeout}. */
    @Test
    void aLeaseNoLongerThanABatchOfProviderTimeoutsFailsAWebStart(CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put("app.notifications.batch-size", "50");              // 50 x PT10S >= PT2M
            assertThatThrownBy(() -> run(properties, "test"))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .hasRootCauseMessage(NotificationConfiguration.LEASE_RULE);
            assertThat(output.getAll()).doesNotContain(String.valueOf(properties.get("spring.datasource.password")),
                    String.valueOf(properties.get("app.auth.jwt-secret")));
        }
    }

    /** Ticket 53 CT-53-04: each invalid 3.2 monitoring value refuses a web start with a constant, value-free message. */
    @ParameterizedTest(name = "{0}={1}")
    @MethodSource("invalidMonitoringSettings")
    void anInvalidMonitoringSettingFailsAWebStartWithoutEchoingIt(String property, String value, String rule,
                                                                  CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put(property, value);
            assertThatThrownBy(() -> run(properties, "test"))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .hasRootCauseMessage(rule);
            assertThat(output.getAll()).doesNotContain("ops-secret-without-at",
                    String.valueOf(properties.get("spring.datasource.password")),
                    String.valueOf(properties.get("app.auth.jwt-secret")));
        }
    }

    static Stream<Arguments> invalidMonitoringSettings() {
        return Stream.of(
                Arguments.of("app.monitoring.check-interval", "PT0S", MonitoringConfiguration.POSITIVE_RULE),
                Arguments.of("app.monitoring.pending-age-alert", "PT0S", MonitoringConfiguration.POSITIVE_RULE),
                Arguments.of("app.monitoring.exhausted-window", "-PT1S", MonitoringConfiguration.POSITIVE_RULE),
                Arguments.of("app.monitoring.alert-recipients", "ops-a@example.test,ops-secret-without-at",
                        MonitoringConfiguration.RECIPIENTS_RULE),
                // default lease PT2M and poll interval PT5S: worker-stall-after must exceed PT4M5S
                Arguments.of("app.monitoring.worker-stall-after", "PT4M5S", MonitoringConfiguration.WORKER_STALL_RULE),
                Arguments.of("app.monitoring.http-server-errors-alert", "0", MonitoringConfiguration.SERVER_ERRORS_RULE));
    }

    /** Ticket 53 CT-53-04: the non-web command neither needs nor checks a monitoring setting. */
    @Test
    void theNonWebCommandNeedsNoMonitoringSetting() throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.keySet().removeIf(key -> key.startsWith("app.monitoring."));
            properties.put("app.monitoring.worker-stall-after", "PT1S");
            properties.put("app.monitoring.alert-recipients", "ops-secret-without-at");
            assertThatCode(() -> run(properties, WebApplicationType.NONE, "test")).doesNotThrowAnyException();
        }
    }

    // ---- Ticket 54: environment identity, namespace rule, claim-bypass guard, no live provider ----

    /** CT-54-01: a missing, blank or unknown identity refuses the web start and the first-Admin command, echoing nothing. */
    @Tag("contract")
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

    /** S-54-02: the missing-identity row of CT-54-01, as a sanity check. */
    @Test
    @Tag("sanity")
    void aStartWithoutAnIdentityIsRefused(CapturedOutput output) throws Exception {
        assertIdentityRefused(null, false, output);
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
     * CT-54-03: the namespace prefix follows the identity, not the profile; each row is pinned to the profile on which
     * the profile-keyed rule would have passed it.
     */
    @Tag("contract")
    @ParameterizedTest(name = "{0} {1} under {2}")
    @CsvSource({"TESTING, it-t54-, local", "PRODUCTION, test-t54-, test"})
    void theNamespacePrefixRuleFollowsTheIdentity(DeploymentEnvironment identity, String prefix, String profile,
                                                  CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties(identity));
            String namespace = prefix + HexFormat.of().toHexDigits(ThreadLocalRandom.current().nextInt());
            properties.put("app.storage.namespace", namespace);
            String rule = identity == DeploymentEnvironment.TESTING
                    ? StorageConfiguration.TEST_NAMESPACE_RULE : StorageConfiguration.NON_TEST_NAMESPACE_RULE;

            try {
                assertThat(refusal(() -> run(properties, profile))).hasMessage(rule);
                assertNoFiles(properties);
                assertOmits("captured output", output.getAll(), List.of(namespace,
                        String.valueOf(properties.get("app.storage.local-root")),
                        String.valueOf(properties.get("spring.datasource.password"))));
            } finally {
                deleteNamespace(properties);
            }
        }
    }

    /**
     * CT-54-04 / R-54-05: a start that could migrate without the claim, or migrate another schema than the one claimed,
     * is refused before any table exists, echoing no value.
     */
    @Tag("contract")
    @Tag("regression")
    @ParameterizedTest(name = "{0}={1}")
    @CsvSource({
            "spring.liquibase.enabled, false",
            "spring.autoconfigure.exclude, org.springframework.boot.liquibase.autoconfigure.LiquibaseAutoConfiguration",
            "spring.liquibase.url, jdbc:postgresql://t54-liquibase-url-marker.invalid:5432/t54",
            "spring.liquibase.user, t54-liquibase-user-marker",
            "spring.liquibase.password, t54-liquibase-password-marker"})
    void aStartThatCouldBypassTheClaimIsRefused(String property, String value, CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put(property, value);

            assertThat(refusal(() -> run(properties, "test"))).hasMessage(EnvironmentConfiguration.LIQUIBASE_RULE);
            assertThat(tables(database, database.schema())).isZero();
            if (property.startsWith("spring.liquibase.") && !property.endsWith("enabled")) {
                assertOmits("captured output", output.getAll(), List.of(value));
            }
            assertOmits("captured output", output.getAll(), secrets(properties));
        }
    }

    /** CT-54-04 / R-54-05: Liquibase aimed at another schema than the connection's is refused before migrating. */
    @Test
    @Tag("contract")
    @Tag("regression")
    void aLiquibaseDefaultSchemaOtherThanTheClaimedOneIsRefused(CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            assumeTrue(!database.single("SELECT has_schema_privilege(current_user, 'public', 'CREATE')", Boolean.class),
                    "environment block: the test role can create in public, so a migration there would not be caught");
            long publicTables = tables(database, "public");
            var properties = new HashMap<>(database.applicationProperties());
            properties.put("spring.liquibase.default-schema", "public");

            assertThat(refusal(() -> run(properties, "test"))).hasMessage(EnvironmentConfiguration.LIQUIBASE_RULE);
            assertThat(tables(database, database.schema())).isZero();
            assertThat(tables(database, "public")).as("public untouched").isEqualTo(publicTables);
            assertOmits("captured output", output.getAll(), secrets(properties));
        }
    }

    /** R-54-01: a testing start never falls back to a live provider or an unset capture directory. */
    @Tag("regression")
    @ParameterizedTest(name = "{0}={1}")
    @CsvSource({"app.notifications.provider, ssl-wireless", "app.notifications.capture-directory, ''"})
    void aTestingStartRefusesALiveProviderOrNoCaptureDirectory(String property, String value, CapturedOutput output)
            throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.put(property, value);

            assertThat(refusal(() -> run(properties, "test"))).isInstanceOf(IllegalStateException.class);
            assertThat(database.captureDirectory()).as("nothing captured").satisfiesAnyOf(
                    directory -> assertThat(directory).doesNotExist(), directory -> assertThat(directory).isEmptyDirectory());
            assertOmits("captured output", output.getAll(), secrets(properties));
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
