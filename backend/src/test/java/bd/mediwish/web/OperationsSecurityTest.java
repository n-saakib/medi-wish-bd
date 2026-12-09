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
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.util.List;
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
 * Ticket 53 U-53-10: the 4.1 route and role matrix for the protected diagnostics through the production filter chain,
 * with stub controllers in place of Actuator (OQ1: Admin and Moderator read). Malformed metric {@code tag} values are IT-53-11.
 */
class OperationsSecurityTest {
    private static final List<String> DIAGNOSTICS =
            List.of("/actuator/health", "/actuator/metrics", "/actuator/metrics/http.server.requests");
    private static final List<String> PROBES = List.of("/actuator/health/liveness", "/actuator/health/readiness");
    private static final List<String> DENIED = List.of("/actuator", "/actuator/health/db", "/actuator/prometheus",
            "/actuator/env", "/actuator/heapdump", "/actuator/metrics/http.server.requests/extra");

    @Test
    void theDiagnosticsSitInTheOperationsMatcherForGetOnly() {
        for (String path : DIAGNOSTICS) {
            var read = new MockHttpServletRequest("GET", path);
            assertThat(SecurityConfiguration.OPERATIONS_DIAGNOSTICS.matches(read)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).as(path).isTrue();
            assertThat(SecurityConfiguration.OPERATIONS_DIAGNOSTICS.matches(new MockHttpServletRequest("POST", path)))
                    .as(path).isFalse();
        }
        for (String path : PROBES) {
            assertThat(SecurityConfiguration.OPERATIONS_DIAGNOSTICS.matches(new MockHttpServletRequest("GET", path)))
                    .as(path).isFalse();
        }
    }

    @Test
    void onlyAdminAndModeratorReadTheDiagnostics() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String path : DIAGNOSTICS) {
                for (String actor : new String[] {"ANONYMOUS", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"}) {
                    var read = request(HttpMethod.GET, path);
                    if (!actor.equals("ANONYMOUS")) {
                        when(users.authenticate("actor")).thenReturn(actor(actor));
                        read.header("Authorization", "Bearer actor");
                    }
                    int expected = switch (actor) {
                        case "ANONYMOUS" -> 401;
                        case "ADMIN", "MODERATOR" -> 200;
                        default -> 403;
                    };
                    var response = mvc.perform(read).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"));
                    if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                    if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                    if (expected == 200) response.andExpect(jsonPath("$.probe").value(path));
                }
            }
        }
    }

    @Test
    void aRevokedSessionIsUnauthenticated() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("revoked"))
                    .thenThrow(new AuthenticationRequiredException());
            for (String path : DIAGNOSTICS) {
                mvc.perform(request(HttpMethod.GET, path).header("Authorization", "Bearer revoked"))
                        .andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
        }
    }

    @Test
    void otherActuatorPathsStayDeniedEvenForAnAdmin() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String path : DENIED) {
                mvc.perform(request(HttpMethod.GET, path).header("Authorization", "Bearer actor"))
                        .andExpect(status().isUnauthorized());
            }
        }
    }

    @Test
    void theProbesStayPublic() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String path : PROBES) {
                mvc.perform(request(HttpMethod.GET, path)).andExpect(status().isOk())
                        .andExpect(jsonPath("$.probe").value(path));
            }
        }
    }

    @Test
    void writesOnTheDiagnosticsAreRefused() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String path : DIAGNOSTICS) {
                for (HttpMethod method : new HttpMethod[] {HttpMethod.POST, HttpMethod.DELETE}) {
                    int answer = mvc.perform(request(method, path).header("Authorization", "Bearer actor"))
                            .andReturn().getResponse().getStatus();
                    assertThat(answer).as("%s %s", method, path).isIn(401, 403);
                }
            }
        }
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("ops.actor", "01700000000", null,
                role), Set.of(role), Set.of("ROLE_" + role));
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
        @Bean ApiExceptionHandler apiExceptionHandler(ApiErrors errors) { return new ApiExceptionHandler(errors); }
    }

    /** Stands in for Actuator: answers every path it maps with the path, so a 200 proves the request got through. */
    @RestController
    static class ProbeController {
        @GetMapping({"/actuator/health", "/actuator/metrics", "/actuator/metrics/{name}", "/actuator/health/liveness",
                "/actuator/health/readiness"})
        Map<String, Object> read(jakarta.servlet.http.HttpServletRequest request) {
            return Map.of("probe", request.getRequestURI());
        }

        @RequestMapping({"/actuator", "/actuator/health/db", "/actuator/prometheus", "/actuator/env",
                "/actuator/heapdump", "/actuator/metrics/{name}/extra"})
        Map<String, Object> tooling() { return Map.of("tooling", true); }
    }
}
