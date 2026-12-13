package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.CurrentUserAuthentication;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import jakarta.servlet.Filter;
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
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Ticket 32 U1 (plan D2 and the security wiring): the Admin guest-password-email option through the production
 * filter chain, without PostgreSQL. Only Admin reads or changes it; the Bearer PUT needs no CSRF and its body is
 * bounded only after authorization. The probe handler stands in for {@code StoreSettingsController} and answers 200.
 * Ticket 38 U-B8: the cancellation cutoff routes follow the same rules.
 */
class StoreSettingsSecurityTest {
    private static final String ROUTE = "/api/admin/settings/guest-password-email";
    private static final String CUTOFF = "/api/admin/settings/cancellation-cutoff";
    private static final String BODY = "{\"enabled\":true}";

    @Test
    void theRoutesSitInTheirMatchers() {
        for (String route : new String[] {ROUTE, CUTOFF}) assertInMatchers(route);
    }

    private static void assertInMatchers(String route) {
        var read = new MockHttpServletRequest("GET", route);
        var change = new MockHttpServletRequest("PUT", route);
        assertThat(SecurityConfiguration.ADMIN_STORE_SETTINGS_READ.matches(read)).isTrue();
        assertThat(SecurityConfiguration.ADMIN_STORE_SETTINGS_COMMAND.matches(change)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(change)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(change)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).isFalse();
        for (String[] other : new String[][] {{"POST", route}, {"PATCH", route}, {"DELETE", route},
                {"PUT", route + "/"}, {"PUT", "/api/admin/settings"}, {"PUT", route + "/x"}}) {
            assertThat(SecurityConfiguration.ADMIN_STORE_SETTINGS_COMMAND.matches(
                    new MockHttpServletRequest(other[0], other[1]))).as(other[0] + " " + other[1]).isFalse();
        }
    }

    @Test
    void onlyAdminReadsAndChangesWithoutCsrf() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String route : new String[] {ROUTE, CUTOFF}) {
                for (HttpMethod method : new HttpMethod[] {HttpMethod.GET, HttpMethod.PUT}) {
                    for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON",
                            "MODERATOR", "ADMIN"}) {
                        var call = request(method, route);
                        if (method == HttpMethod.PUT) json(call, BODY);
                        if (actor.equals("INVALID")) call.header("Authorization", "Bearer invalid");
                        else if (!actor.equals("ANONYMOUS")) {
                            when(users.authenticate("actor")).thenReturn(actor(actor));
                            call.header("Authorization", "Bearer actor");
                        }
                        int expected = switch (actor) {
                            case "ANONYMOUS", "INVALID" -> 401;
                            case "ADMIN" -> 200;
                            default -> 403;
                        };
                        var response = mvc.perform(call).andExpect(status().is(expected))
                                .andExpect(header().string("Cache-Control", "no-store"))
                                .andExpect(header().exists("X-Request-ID"))
                                .andExpect(header().doesNotExist("Set-Cookie"));
                        if (expected == 401) {
                            response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                        }
                        if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                        if (expected == 200) response.andExpect(jsonPath("$.reached").value(true));
                    }
                }
            }
        }
    }

    @Test
    void theChangeBodyIsBoundedOnlyAfterAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            String oversized = BODY + " ".repeat(16 * 1024 - BODY.length() + 1);
            for (String route : new String[] {ROUTE, CUTOFF}) {
                mvc.perform(json(request(HttpMethod.PUT, route), oversized)).andExpect(status().isUnauthorized());
                for (String refused : new String[] {"CUSTOMER", "DELIVERY_PERSON", "MODERATOR"}) {
                    when(users.authenticate("actor")).thenReturn(actor(refused));
                    mvc.perform(json(request(HttpMethod.PUT, route), oversized)
                                    .header("Authorization", "Bearer actor"))
                            .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                }
                when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
                mvc.perform(json(request(HttpMethod.PUT, route), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
                mvc.perform(json(request(HttpMethod.PUT, route), BODY + " ".repeat(16 * 1024 - BODY.length()))
                        .header("Authorization", "Bearer actor")).andExpect(status().isOk());
            }
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType("application/json").content(body);
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("settings.actor", "01700000000",
                null, role), Set.of(role), Set.of("ROLE_" + role));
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
        @RequestMapping({ROUTE, CUTOFF})
        Map<String, Boolean> reached() { return Map.of("reached", true); }
    }
}
