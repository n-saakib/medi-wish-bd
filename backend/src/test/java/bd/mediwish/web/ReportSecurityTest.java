package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.CurrentUserAuthentication;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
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
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Ticket 50 U-B3 (implementation plan D12, C1, C4, K11): the report route through the production filter chain, without
 * PostgreSQL. {@code GET} reaches the handler for Admin and Moderator only; the other methods are {@code 403} without a
 * CSRF token and {@code 401} with one whatever the caller; other paths stay denied even for an Admin; and nothing
 * reaches the handler before authorization. Written test-first. Ticket 51 U-B7 (deliberate edit, @cross-50-51): the
 * export route {@code /summary/export} is held to the same rules, and the probe maps it and its two denied variants.
 */
class ReportSecurityTest {
    private static final String REPORTS = "/api/staff/reports";
    private static final String SUMMARY = REPORTS + "/summary";
    private static final String EXPORT = SUMMARY + "/export";
    private static final String TOKEN = "synthetic-csrf-token";
    private static final String[] ACTORS = {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"};
    private static final String[] COMMANDS = {"POST", "PUT", "PATCH", "DELETE"};

    @Test
    void onlyTheGetSitsInTheReportMatcher() {
        for (String path : new String[]{SUMMARY, EXPORT}) {
            var read = new MockHttpServletRequest("GET", path);
            assertThat(SecurityConfiguration.STAFF_REPORT_READS.matches(read)).as("GET " + path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).as("GET " + path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).as("GET " + path).isFalse();
        }
        for (String[] other : new String[][]{{"POST", SUMMARY}, {"PUT", SUMMARY}, {"PATCH", SUMMARY},
                {"DELETE", SUMMARY}, {"GET", REPORTS}, {"GET", SUMMARY + "/"}, {"GET", SUMMARY + "/x"},
                {"POST", EXPORT}, {"PUT", EXPORT}, {"PATCH", EXPORT}, {"DELETE", EXPORT}, {"HEAD", EXPORT},
                {"GET", EXPORT + "/"}, {"GET", EXPORT + "/x"}}) {
            var call = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.STAFF_REPORT_READS.matches(call)).as(other[0] + " " + other[1]).isFalse();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(call)).as(other[0] + " " + other[1]).isFalse();
        }
    }

    @Test
    void theReadIsForModeratorAndAdminAndNothingRunsBeforeAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String route : new String[]{SUMMARY, EXPORT}) {
                for (String query : new String[]{"?period=TODAY", "", "?period=nonsense&from=x&from=y"}) {
                    for (String actor : ACTORS) {
                        int before = probe.calls.get();
                        var call = as(get(route + query), actor, users);
                        int expected = switch (actor) {
                            case "ANONYMOUS", "INVALID" -> 401;
                            case "CUSTOMER", "DELIVERY_PERSON" -> 403;
                            default -> 200;
                        };
                        var response = mvc.perform(call).andExpect(status().is(expected))
                                .andExpect(header().string("Cache-Control", "no-store"))
                                .andExpect(header().exists("X-Request-ID"))
                                .andExpect(header().doesNotExist("Set-Cookie"));
                        if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                        if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                        assertThat(probe.calls.get()).as("%s %s%s reaches the handler", actor, route, query)
                                .isEqualTo(expected == 200 ? before + 1 : before);
                    }
                }
            }
        }
    }

    @Test
    void otherMethodsAreForbiddenWithoutCsrfAndUnauthenticatedWithIt() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String route : new String[]{SUMMARY, EXPORT}) {
                for (String method : COMMANDS) {
                    for (String actor : new String[]{"ANONYMOUS", "CUSTOMER", "MODERATOR", "ADMIN"}) {
                        mvc.perform(as(command(method, route), actor, users)).andExpect(status().isForbidden())
                                .andExpect(header().string("Cache-Control", "no-store"))
                                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                        mvc.perform(csrf(as(command(method, route), actor, users))).andExpect(status().isUnauthorized())
                                .andExpect(header().string("Cache-Control", "no-store"))
                                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                    }
                }
            }
            assertThat(probe.calls.get()).isZero();
        }
    }

    @Test
    void otherPathsStayDeniedEvenForAnAdmin() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String path : new String[]{REPORTS, SUMMARY + "/", SUMMARY + "/x", EXPORT + "/", EXPORT + "/x"}) {
                for (String actor : new String[]{"ANONYMOUS", "MODERATOR", "ADMIN"}) {
                    mvc.perform(as(get(path), actor, users)).andExpect(status().isUnauthorized())
                            .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                }
            }
            // The matcher is GET-only, so a HEAD is never authorized as a report read.
            for (String actor : new String[]{"ANONYMOUS", "MODERATOR", "ADMIN"}) {
                mvc.perform(as(request(HttpMethod.HEAD, EXPORT), actor, users)).andExpect(status().isUnauthorized())
                        .andExpect(header().string("WWW-Authenticate", "Bearer"));
            }
            assertThat(probe.calls.get()).isZero();
        }
    }

    private static CurrentUserAuthentication users(AnnotationConfigWebApplicationContext context) {
        var users = context.getBean(CurrentUserAuthentication.class);
        when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
        return users;
    }

    private static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder call, String actor,
                                                    CurrentUserAuthentication users) {
        if (actor.equals("INVALID")) return call.header("Authorization", "Bearer invalid");
        if (actor.equals("ANONYMOUS")) return call;
        UserRole role = UserRole.valueOf(actor);
        when(users.authenticate("actor")).thenReturn(new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("report.actor", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role)));
        return call.header("Authorization", "Bearer actor");
    }

    private static MockHttpServletRequestBuilder command(String method, String path) {
        return request(HttpMethod.valueOf(method), path).contentType("application/json").content("{}");
    }

    private static MockHttpServletRequestBuilder csrf(MockHttpServletRequestBuilder call) {
        return call.cookie(new Cookie("XSRF-TOKEN", TOKEN)).header("X-XSRF-TOKEN", TOKEN);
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

    /** Stands for every path under the report, so an allowed request is a {@code 200} and is counted. */
    @RestController
    static class ProbeController {
        final AtomicInteger calls = new AtomicInteger();

        @RequestMapping({REPORTS, SUMMARY, SUMMARY + "/", SUMMARY + "/x", EXPORT, EXPORT + "/", EXPORT + "/x"})
        Map<String, Boolean> accepted() {
            calls.incrementAndGet();
            return Map.of("accepted", true);
        }
    }
}
