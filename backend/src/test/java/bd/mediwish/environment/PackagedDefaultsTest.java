package bd.mediwish.environment;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.config.YamlPropertiesFactoryBean;
import org.springframework.core.io.ClassPathResource;

import java.util.Properties;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 54 R-54-01: the packaged {@code application.yaml} gives no fallback secret, recipient, storage root or identity.
 * Read from the classpath without resolving placeholders, so an inherited {@code APP_*} variable cannot change the
 * result: each value is exactly its environment placeholder with an empty default.
 */
@Tag("regression")
class PackagedDefaultsTest {
    private static final Properties PACKAGED = packaged();

    @ParameterizedTest(name = "{0}")
    @CsvSource({
            "app.auth.jwt-secret, APP_AUTH_JWT_SECRET",
            "app.monitoring.alert-recipients, APP_MONITORING_ALERT_RECIPIENTS",
            "app.storage.local-root, APP_STORAGE_LOCAL_ROOT",
            "app.storage.s3.bucket, APP_STORAGE_S3_BUCKET",
            "app.storage.s3.region, APP_STORAGE_S3_REGION",
            "app.environment, APP_ENVIRONMENT"})
    void aSensitiveSettingHasAnEmptyPackagedDefault(String property, String variable) {
        assertThat(PACKAGED.getProperty(property)).isEqualTo("${" + variable + ":}");
    }

    /** Tickets 77 and 78: the accepted limits. Tests override them, so only the packaged file shows them. */
    @ParameterizedTest(name = "{0}")
    @CsvSource({
            "app.auth.attempt-limits.window, ${APP_AUTH_ATTEMPT_WINDOW:PT10M}",
            "app.auth.attempt-limits.sign-in-per-identifier-and-client, ${APP_AUTH_SIGN_IN_PER_IDENTIFIER_AND_CLIENT:5}",
            "app.auth.attempt-limits.sign-in-per-client, ${APP_AUTH_SIGN_IN_PER_CLIENT:50}",
            "app.auth.attempt-limits.registration-per-client, ${APP_AUTH_REGISTRATION_PER_CLIENT:20}",
            "app.auth.attempt-limits.recovery-per-client, ${APP_AUTH_RECOVERY_PER_CLIENT:20}",
            // Ticket 78: guest placement.
            "app.checkout.guest-placement-limits.window, ${APP_CHECKOUT_GUEST_PLACEMENT_WINDOW:PT1H}",
            "app.checkout.guest-placement-limits.per-mobile, ${APP_CHECKOUT_GUEST_PLACEMENT_PER_MOBILE:3}",
            "app.checkout.guest-placement-limits.per-browser, ${APP_CHECKOUT_GUEST_PLACEMENT_PER_BROWSER:3}",
            "app.checkout.guest-placement-limits.per-client, ${APP_CHECKOUT_GUEST_PLACEMENT_PER_CLIENT:10}"})
    void anAttemptLimitSettingHasItsAcceptedDefault(String property, String placeholder) {
        assertThat(PACKAGED.getProperty(property)).isEqualTo(placeholder);
    }

    @Test
    void theRetiredMonitoringLabelIsGone() {
        assertThat(PACKAGED).doesNotContainKey("app.monitoring.environment");
    }

    private static Properties packaged() {
        var yaml = new YamlPropertiesFactoryBean();
        yaml.setResources(new ClassPathResource("application.yaml"));
        return yaml.getObject();
    }
}
