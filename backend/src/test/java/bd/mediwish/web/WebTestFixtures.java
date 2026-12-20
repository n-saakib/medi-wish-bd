package bd.mediwish.web;

import bd.mediwish.testsupport.TestAuthSettings;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.json.JsonMapper;

import java.util.Locale;

/** Production web components over synthetic settings, for web unit tests. */
public final class WebTestFixtures {
    private WebTestFixtures() {}

    /** Ticket 65: English by default, so unit tests that read the English text keep passing under the Bangla product default. */
    static ApiErrors apiErrors() {
        return apiErrors(Locale.ENGLISH);
    }

    /** The error text language a request without {@code Accept-Language} gets: {@code bn} or {@code en}. */
    static ApiErrors apiErrors(Locale defaultLocale) {
        var messages = new ResourceBundleMessageSource();
        messages.setBasename("messages");
        messages.setDefaultEncoding("UTF-8");
        messages.setFallbackToSystemLocale(false);
        return new ApiErrors(messages, JsonMapper.builder().build(), new I18nProperties(defaultLocale.getLanguage()));
    }

    public static org.springframework.test.web.servlet.MockMvc catalogMvc(Object... controllers) {
        return org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controllers)
                .setControllerAdvice(new ApiExceptionHandler(apiErrors()))
                .setCustomArgumentResolvers(new org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver())
                .addFilters(new RequestCorrelationFilter()).build();
    }

    /** {@code profiles} is comma-separated; empty means no active profile. */
    static SecurityConfiguration securityConfiguration(boolean secureCookies, String profiles) {
        var environment = new MockEnvironment();
        environment.setActiveProfiles(profiles.isEmpty() ? new String[0] : profiles.split(","));
        return new SecurityConfiguration(environment, TestAuthSettings.properties(secureCookies));
    }
}
