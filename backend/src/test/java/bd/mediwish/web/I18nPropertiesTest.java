package bd.mediwish.web;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.util.Collections;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 65 U-B7: {@code app.i18n.default-locale} is {@code bn} unless {@code APP_I18N_DEFAULT_LOCALE} says otherwise;
 * only {@code bn} and {@code en} are accepted and any other value, blank or not, refuses the start. The packaged
 * default is read from the main {@code application.yaml}; the test-scope pin ({@code TestDatabase}) is a property map,
 * not a classpath file, so it cannot change this result.
 */
class I18nPropertiesTest {
    /** The main {@code application.yaml} as the application starts with it, plus the given environment variables. */
    private static I18nProperties bind(Map<String, Object> environmentVariables) throws IOException {
        var environment = new StandardEnvironment();
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        environment.getPropertySources().addLast(new MapPropertySource("variables", environmentVariables));
        var yaml = new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yaml"));
        yaml.forEach(environment.getPropertySources()::addLast);
        return Binder.get(environment).bindOrCreate("app.i18n", I18nProperties.class);
    }

    @Test
    void thePackagedDefaultIsBengali() throws IOException {
        assertThat(bind(Collections.emptyMap()).defaultLocale()).isEqualTo("bn");
    }

    @Test
    void theEnvironmentVariableCanSelectEnglishOrBengali() throws IOException {
        assertThat(bind(Map.of("APP_I18N_DEFAULT_LOCALE", "en")).defaultLocale()).isEqualTo("en");
        assertThat(bind(Map.of("APP_I18N_DEFAULT_LOCALE", "bn")).defaultLocale()).isEqualTo("bn");
    }

    @Test
    void anyOtherValueRefusesTheStart() {
        for (String invalid : new String[] {"fr", "", " ", "EN", "BN", "bn-BD", "en-US", "bangla"}) {
            assertThatThrownBy(() -> bind(Map.of("APP_I18N_DEFAULT_LOCALE", invalid))).as("'" + invalid + "'")
                    .hasRootCauseInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void theRecordAcceptsExactlyBnAndEn() {
        assertThat(new I18nProperties("bn").defaultLocale()).isEqualTo("bn");
        assertThat(new I18nProperties("en").defaultLocale()).isEqualTo("en");
        for (String invalid : new String[] {null, "", " ", "fr", "EN", "Bn", "bn-BD", "en_US", "bn ", "*"}) {
            assertThatThrownBy(() -> new I18nProperties(invalid)).as("'" + invalid + "'")
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void theMainConfigurationDeclaresTheBengaliDefaultAndTurnsTheSystemLocaleFallbackOff() throws IOException {
        var environment = new StandardEnvironment();
        new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yaml"))
                .forEach(environment.getPropertySources()::addLast);
        var binder = Binder.get(environment);

        // The raw text of the property, without resolving the placeholder: the default is written in the main file.
        Object raw = environment.getPropertySources().stream()
                .map(source -> source.getProperty("app.i18n.default-locale")).filter(java.util.Objects::nonNull)
                .findFirst().orElse(null);
        assertThat(raw).isEqualTo("${APP_I18N_DEFAULT_LOCALE:bn}");
        // The server's own language must never pick the bundle for an English request.
        assertThat(binder.bind("spring.messages.fallback-to-system-locale", Boolean.class).orElse(null)).isFalse();
    }

    @Test
    void theClasspathHoldsTheMainApplicationYamlOnlyAndNoTestCopyThatCouldHideTheDefault() throws IOException {
        var found = Collections.list(I18nPropertiesTest.class.getClassLoader().getResources("application.yaml"));

        assertThat(found).hasSize(1);
        assertThat(found.get(0).toString()).contains("classes").doesNotContain("test-classes");
    }
}
