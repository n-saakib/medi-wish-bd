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
 * Ticket 48 U-B3 (implementation plan D13, C1, C4, K10): the work-queue route through the production filter chain,
 * without PostgreSQL. {@code GET /api/staff/work-queues} reaches the handler for Admin and Moderator only (Customer and
 * DeliveryPerson are {@code 403}, no or an invalid token {@code 401}); the other methods are {@code 403} without a CSRF
 * token and {@code 401} with one whatever the caller; {@code /api/staff/work-queues/} and {@code /api/staff/work-queues/x}
 * stay {@code 401} even for an Admin; and nothing reaches the handler before authorization, so a query string (which the
 * controller refuses with {@code 400} only after authorization) never changes who is let through. Written test-first;
 * {@code SecurityConfiguration.STAFF_WORK_QUEUE_READS} is the one assumption.
 */
class WorkQueueSecurityTest {
    private static final String QUEUES = "/api/staff/work-queue";
    private static final String SUMMARY = "/api/staff/work-queues";
    private static final String TOKEN = "synthetic-csrf-token";
    private static final String[] ACTORS = {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"};
    private static final String[] COMMANDS = {"POST", "PUT", "PATCH", "DELETE"};

    @Test
    void onlyTheGetSitsInTheWorkQueueMatcher() {
        var read = new MockHttpServletRequest("GET", SUMMARY);
        assertThat(SecurityConfiguration.STAFF_WORK_QUEUE_READS.matches(read)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).isFalse();
        for (String[] other : new String[][]{{"POST", SUMMARY}, {"PUT", SUMMARY}, {"PATCH", SUMMARY},
                {"DELETE", SUMMARY}, {"GET", QUEUES}, {"GET", SUMMARY + "/"}, {"GET", SUMMARY + "/x"}}) {
            var call = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.STAFF_WORK_QUEUE_READS.matches(call)).as(other[0] + " " + other[1]).isFalse();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(call)).as(other[0] + " " + other[1]).isFalse();
        }
    }

    @Test
    void theReadIsForModeratorAndAdminAndNothingRunsBeforeAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String query : new String[]{"", "?", "?period=TODAY", "?tab=REVIEW&tab=PLACED"}) {
                for (String actor : ACTORS) {
                    int before = probe.calls.get();
                    var call = as(get(SUMMARY + query), actor, users);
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
                    assertThat(probe.calls.get()).as("%s %s reaches the handler (the query is parsed after authorization)", actor, query)
                            .isEqualTo(expected == 200 ? before + 1 : before);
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
            for (String method : COMMANDS) {
                for (String actor : new String[]{"ANONYMOUS", "CUSTOMER", "MODERATOR", "ADMIN"}) {
                    mvc.perform(as(command(method, SUMMARY), actor, users)).andExpect(status().isForbidden())
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                    mvc.perform(csrf(as(command(method, SUMMARY), actor, users))).andExpect(status().isUnauthorized())
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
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
            for (String path : new String[]{QUEUES, SUMMARY + "/", SUMMARY + "/x"}) {
                for (String actor : new String[]{"ANONYMOUS", "MODERATOR", "ADMIN"}) {
                    mvc.perform(as(get(path), actor, users)).andExpect(status().isUnauthorized())
                            .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                }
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
                new UserProfile("queue.actor", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role)));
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

    /** Stands for every path under the work-queue route, so an allowed request is a {@code 200} and is counted. */
    @RestController
    static class ProbeController {
        final AtomicInteger calls = new AtomicInteger();

        @RequestMapping({QUEUES, SUMMARY, SUMMARY + "/", SUMMARY + "/x"})
        Map<String, Boolean> accepted() {
            calls.incrementAndGet();
            return Map.of("accepted", true);
        }
    }
}
