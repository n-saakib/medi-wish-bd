package bd.mediwish.health;

import bd.mediwish.MediWishApplication;
import bd.mediwish.notification.NotificationConfiguration;
import bd.mediwish.testsupport.TestDatabase;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.env.MapPropertySource;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.*;

@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class ConfigurationIT {
    @Test
    void invalidDatasourceConfigurationFailsBeforeConnectingWithoutPrintingPassword(CapturedOutput output) {
        String secret = "never-log-this-database-password-3fe9";
        Map<String, Object> properties = new HashMap<>(TestDatabase.syntheticAuthProperties());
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

    /** With no active profile the hosted rules apply; the datasource is valid, so startup fails on the auth rule itself. */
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
            "app.storage.namespace, dev-images, test storage namespace must start with test-"})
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

    @Test void localAdapterRefusesHostedProfiles(CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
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

    /** Ticket 26 CFG-26-01: a web start needs a notification provider; the non-web command needs no notification setting. */
    @Test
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

    /**
     * Ticket 27 CFG-27-01 (C26): under the {@code test} profile a web start refuses each blank payment setting, naming
     * the setting and never a value. The rule constants do not exist yet, so the root-cause message is checked for the
     * setting's name; the {@code https} rules are unit test U-B8's.
     */
    @ParameterizedTest
    @CsvSource({
            "app.payments.sslcommerz.base-url",
            "app.payments.sslcommerz.store-id",
            "app.payments.sslcommerz.store-password",
            "app.payments.callback-base-url",
            "app.payments.sslcommerz.gateway-page-origins"})
    void aBlankPaymentSettingFailsAWebStart(String property, CapturedOutput output) throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            // Captured before blanking: a blanked store value is "", which every output contains.
            var secrets = List.of(String.valueOf(properties.get("spring.datasource.password")),
                    String.valueOf(properties.get("app.auth.jwt-secret")),
                    String.valueOf(properties.get("app.payments.sslcommerz.store-password")),
                    String.valueOf(properties.get("app.payments.sslcommerz.store-id")));
            properties.put(property, "");
            assertThatThrownBy(() -> run(properties, "test"))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .rootCause().hasMessageContaining(property);
            for (String secret : secrets) {
                assertThat(output.getAll().contains(secret)).as("a setting value appeared in the output").isFalse();
            }
        }
    }

    /**
     * Ticket 27 CFG-27-01: the non-web command needs no payment setting. Each of the five required settings (D16) is
     * cleared explicitly, env included; the timeouts keep their YAML defaults.
     */
    @Test
    void theNonWebCommandNeedsNoPaymentSetting() throws Exception {
        try (var database = TestDatabase.create()) {
            var properties = new HashMap<>(database.applicationProperties());
            properties.keySet().removeIf(key -> key.startsWith("app.payments."));
            for (String key : List.of("app.payments.sslcommerz.base-url", "app.payments.sslcommerz.store-id",
                    "app.payments.sslcommerz.store-password", "app.payments.callback-base-url",
                    "app.payments.sslcommerz.gateway-page-origins")) properties.put(key, "");
            assertThatCode(() -> run(properties, WebApplicationType.NONE, "test")).doesNotThrowAnyException();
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
