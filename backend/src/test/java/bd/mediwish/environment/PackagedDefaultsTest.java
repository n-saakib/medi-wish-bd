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
            "app.environment, APP_ENVIRONMENT"})
    void aSensitiveSettingHasAnEmptyPackagedDefault(String property, String variable) {
        assertThat(PACKAGED.getProperty(property)).isEqualTo("${" + variable + ":}");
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
