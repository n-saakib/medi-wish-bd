package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.CurrentUserAuthentication;
import bd.mediwish.testsupport.TestAuthSettings;
import jakarta.servlet.Filter;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Ticket 30 U-B5: the guest Order routes through the production filter chain against a stub controller, without
 * PostgreSQL. It covers only the chain; the real controller is {@code GuestOrderControllerTest}. Ticket 38 U-B8: the
 * cancellation is public, needs CSRF and its body is limited before authorization.
 */
class GuestOrderSecurityTest {
    private static final String LOOKUP = "/api/guest-orders/lookup";
    private static final String CURRENT = "/api/guest-orders/current";
    private static final String CANCEL = CURRENT + "/cancel";
    private static final String TOKEN = "synthetic-csrf-token";

    // U-B5
    @Test
    void theRoutesArePublicAndNeverBearerRoutes() {
        for (String[] route : new String[][] {{"POST", LOOKUP}, {"GET", CURRENT}, {"DELETE", CURRENT},
                {"POST", CANCEL}}) {
            var request = new MockHttpServletRequest(route[0], route[1]);
            assertThat(SecurityConfiguration.GUEST_ORDER_ROUTES.matches(request)).as(route[1]).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(request)).as(route[1]).isFalse();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(request)).as(route[1]).isFalse();
        }
    }

    @Test
    void theCommandsNeedTheCsrfTokenAndTheReadDoesNot() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (MockHttpServletRequestBuilder command : new MockHttpServletRequestBuilder[] {
                    json(request(HttpMethod.POST, LOOKUP), "{}"), request(HttpMethod.DELETE, CURRENT),
                    json(request(HttpMethod.POST, CANCEL), "{}")}) {
                mvc.perform(command).andExpect(status().isForbidden())
                        .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"));
            }
            mvc.perform(csrf(json(request(HttpMethod.POST, LOOKUP), "{}"))).andExpect(status().isOk());
            mvc.perform(csrf(request(HttpMethod.DELETE, CURRENT))).andExpect(status().isOk());
            mvc.perform(csrf(json(request(HttpMethod.POST, CANCEL), "{}"))).andExpect(status().isOk());
            mvc.perform(csrf(json(request(HttpMethod.POST, CANCEL), "{}")).header("Authorization", "Bearer anything"))
                    .andExpect(status().isOk());
            mvc.perform(request(HttpMethod.GET, CURRENT)).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"));
            // A Bearer header is never read on these routes, valid or not.
            mvc.perform(request(HttpMethod.GET, CURRENT).header("Authorization", "Bearer anything"))
                    .andExpect(status().isOk());
            verifyNoInteractions(context.getBean(CurrentUserAuthentication.class));
        }
    }

    @Test
    void theLookupAndCancelBodiesAreLimitedTo16KiB() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String path : new String[] {LOOKUP, CANCEL}) {
                mvc.perform(csrf(json(request(HttpMethod.POST, path), " ".repeat(16 * 1024 + 1))))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
                mvc.perform(csrf(json(request(HttpMethod.POST, path), " ".repeat(16 * 1024))))
                        .andExpect(status().isOk());
            }
        }
    }

    /** V3: other methods and paths under the prefix fall to deny-by-default. */
    @Test
    void otherMethodsAndPathsAreDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String path : new String[] {LOOKUP, "/api/guest-orders/MW-7K3Q-92XD", "/api/guest-orders",
                    CURRENT + "/x"}) {
                mvc.perform(request(HttpMethod.GET, path)).andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            for (String[] write : new String[][] {{"PUT", CURRENT}, {"POST", CURRENT}, {"PUT", LOOKUP},
                    {"DELETE", LOOKUP}, {"POST", "/api/guest-orders/MW-7K3Q-92XD"}}) {
                mvc.perform(csrf(json(request(HttpMethod.valueOf(write[0]), write[1]), "{}")))
                        .andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType("application/json").content(body);
    }

    private static MockHttpServletRequestBuilder csrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", TOKEN)).header("X-XSRF-TOKEN", TOKEN);
    }

    private static AnnotationConfigWebApplicationContext context() {
        var context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.getEnvironment().setActiveProfiles("test");
        context.register(TestConfiguration.class);
        context.refresh();
        return context;
    }

    private static MockMvc mvc(AnnotationConfigWebApplicationContext context) {
        return MockMvcBuilders.webAppContextSetup(context).addFilters(new RequestCorrelationFilter(),
                context.getBean("springSecurityFilterChain", Filter.class)).build();
    }

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @Import(SecurityConfiguration.class)
    static class TestConfiguration {
        @Bean AuthProperties authProperties() { return TestAuthSettings.properties(); }
        @Bean ApiErrors errors() { return WebTestFixtures.apiErrors(); }
        @Bean CurrentUserAuthentication users() { return mock(CurrentUserAuthentication.class); }
        @Bean ProbeController probeController() { return new ProbeController(); }
    }

    @RestController
    static class ProbeController {
        @RequestMapping({LOOKUP, CURRENT, CANCEL, "/api/guest-orders", "/api/guest-orders/*", CURRENT + "/x"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
