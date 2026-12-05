package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Production security chain for the Ticket 07 routes; a probe controller isolates authorization from validation. */
class AccountRecoverySecurityTest {
    private record Route(HttpMethod method, String path) {}
    private static final String ID = "6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14";
    private static final Route READ = new Route(HttpMethod.GET, "/api/admin/users/" + ID + "/account-recovery");
    private static final Route CHECK = new Route(HttpMethod.POST, "/api/admin/users/" + ID + "/account-recovery");
    private static final Route COMPLETE = new Route(HttpMethod.POST, "/api/auth/account-recovery/complete");

    @Test
    void bothAdminRoutesNeedTheCurrentAdminRoleAndTheSuperAdminIsAnAdmin() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            check(mvc, null, 401, "AUTHENTICATION_REQUIRED", READ, CHECK);
            for (UserRole role : UserRole.values()) {
                when(users.authenticate("actor")).thenReturn(actor(role));
                check(mvc, "actor", role == UserRole.ADMIN ? 200 : 403, "ACCESS_DENIED", READ, CHECK);
            }
        }
    }

    /** Pins the Admin recovery rule to exactly READ and CHECK, so a widened matcher fails here and not only in R1-01. */
    @Test
    void theAdminRecoveryRuleMatchesExactlyTheTwoAdminRoutes() {
        for (HttpMethod method : HttpMethod.values()) {
            boolean adminRoute = method.equals(HttpMethod.GET) || method.equals(HttpMethod.POST);
            assertThat(SecurityConfiguration.ADMIN_ACCOUNT_RECOVERY.matches(new MockHttpServletRequest(method.name(), READ.path())))
                    .as(method.name()).isEqualTo(adminRoute);
        }
        for (String path : List.of(READ.path() + "/complete", "/api/admin/users/account-recovery", COMPLETE.path())) {
            for (HttpMethod method : List.of(HttpMethod.GET, HttpMethod.POST)) {
                assertThat(SecurityConfiguration.ADMIN_ACCOUNT_RECOVERY.matches(new MockHttpServletRequest(method.name(), path)))
                        .as(method + " " + path).isFalse();
            }
        }
    }

    @Test
    void theSameTokenLosesRecoveryAccessWhenItsCurrentRoleChanges() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor(UserRole.ADMIN));
            check(mvc, "actor", 200, "", READ, CHECK);
            when(users.authenticate("actor")).thenReturn(actor(UserRole.MODERATOR));
            check(mvc, "actor", 403, "ACCESS_DENIED", READ, CHECK);
        }
    }

    @Test
    void completionIsPublicNeedsNoCsrfTokenAndIgnoresABearerToken() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            check(mvc, null, 200, "", COMPLETE);
            check(mvc, "not-a-real-token", 200, "", COMPLETE);
            verify(users, never()).authenticate(anyString());
        }
    }

    @Test
    void seventeenKibBodiesAreRefusedOnTheCommandAndTheCompletion() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor(UserRole.ADMIN));
            oversized(mvc, "actor", CHECK);
            oversized(mvc, null, CHECK);
            oversized(mvc, null, COMPLETE);
        }
    }

    private static void check(MockMvc mvc, String token, int expected, String code, Route... routes) throws Exception {
        for (var route : routes) {
            var command = request(route.method(), route.path()).contentType("application/json").content("{}");
            if (token != null) command.header("Authorization", "Bearer " + token);
            var result = mvc.perform(command).andExpect(status().is(expected))
                    .andExpect(header().string("Cache-Control", "no-store"));
            if (expected == 200) result.andExpect(jsonPath("$.accepted").value(true));
            else result.andExpect(jsonPath("$.code").value(code))
                    .andExpect(jsonPath("$.requestId").value(result.andReturn().getResponse().getHeader("X-Request-ID")));
        }
    }

    private static void oversized(MockMvc mvc, String token, Route route) throws Exception {
        var command = request(route.method(), route.path()).contentType("application/json").content("x".repeat(17 * 1024));
        if (token != null) command.header("Authorization", "Bearer " + token);
        mvc.perform(command).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    private static CurrentUser actor(UserRole role) {
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("recovery.actor", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role));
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
        @RequestMapping({"/api/admin/users/{id}/account-recovery", "/api/auth/account-recovery/complete"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
