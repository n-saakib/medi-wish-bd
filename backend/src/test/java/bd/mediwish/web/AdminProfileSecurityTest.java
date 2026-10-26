package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.CurrentUserAuthentication;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.MfaStatus;
import bd.mediwish.auth.StaffAccessPolicy;
import bd.mediwish.testsupport.TestAuthSettings;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import jakarta.servlet.Filter;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Production security chain: probes isolate authorization from application validation. */
class AdminProfileSecurityTest {
    private record Route(HttpMethod method, String path) {}
    private static final String ID = "6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14";
    private static final Route SEARCH = new Route(HttpMethod.POST, "/api/admin/users/profile-search");
    private static final Route DETAIL = new Route(HttpMethod.GET, "/api/admin/users/" + ID + "/profile");
    private static final Route ROLE_DETAIL = new Route(HttpMethod.GET, "/api/admin/users/" + ID);

    @Test
    void bothProfileRoutesAndExistingRoleDetailRequireCurrentAdminAndVerifiedMfa() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            check(mvc, "ANONYMOUS", 401, "AUTHENTICATION_REQUIRED", SEARCH, DETAIL, ROLE_DETAIL);
            for (UserRole role : UserRole.values()) {
                var mfa = role.isStaff() ? MfaStatus.VERIFIED : MfaStatus.NOT_REQUIRED;
                when(users.authenticate("actor")).thenReturn(actor(role, mfa));
                check(mvc, "actor", role == UserRole.ADMIN ? 200 : 403, "ACCESS_DENIED", SEARCH, DETAIL, ROLE_DETAIL);
            }
            for (UserRole role : new UserRole[]{UserRole.ADMIN, UserRole.MODERATOR}) {
                for (MfaStatus mfa : new MfaStatus[]{MfaStatus.ENROLLMENT_REQUIRED,
                        MfaStatus.VERIFICATION_REQUIRED, MfaStatus.REPLACEMENT_REQUIRED}) {
                    when(users.authenticate("actor")).thenReturn(actor(role, mfa));
                    check(mvc, "actor", 403, "MFA_REQUIRED", SEARCH, DETAIL, ROLE_DETAIL);
                }
            }
        }
    }

    @Test
    void oversizedSearchIsBoundedOnlyAfterAuthenticationAndAuthorization() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            oversized(mvc, "ANONYMOUS", 401, "AUTHENTICATION_REQUIRED");
            for (UserRole role : UserRole.values()) {
                when(users.authenticate("actor")).thenReturn(actor(role,
                        role.isStaff() ? MfaStatus.VERIFIED : MfaStatus.NOT_REQUIRED));
                oversized(mvc, "actor", role == UserRole.ADMIN ? 400 : 403,
                        role == UserRole.ADMIN ? "INVALID_REQUEST" : "ACCESS_DENIED");
            }
            for (UserRole role : new UserRole[]{UserRole.ADMIN, UserRole.MODERATOR}) {
                for (MfaStatus mfa : new MfaStatus[]{MfaStatus.ENROLLMENT_REQUIRED,
                        MfaStatus.VERIFICATION_REQUIRED, MfaStatus.REPLACEMENT_REQUIRED}) {
                    when(users.authenticate("actor")).thenReturn(actor(role, mfa));
                    oversized(mvc, "actor", 403, "MFA_REQUIRED");
                }
            }
        }
    }

    @Test
    void theSameTokenLosesProfileAccessWhenItsCurrentRoleChanges() throws Exception {
        try (var context = context()) {
            var users = context.getBean(CurrentUserAuthentication.class);
            var mvc = mvc(context);
            when(users.authenticate("actor")).thenReturn(actor(UserRole.ADMIN, MfaStatus.VERIFIED));
            check(mvc, "actor", 200, "", SEARCH, DETAIL);
            when(users.authenticate("actor")).thenReturn(actor(UserRole.MODERATOR, MfaStatus.VERIFIED));
            check(mvc, "actor", 403, "ACCESS_DENIED", SEARCH, DETAIL);
        }
    }

    private static void check(MockMvc mvc, String token, int expected, String code, Route... routes) throws Exception {
        for (var route : routes) {
            var command = request(route.method(), route.path()).contentType("application/json").content("{}");
            if (!token.equals("ANONYMOUS")) command.header("Authorization", "Bearer " + token);
            var result = mvc.perform(command).andExpect(status().is(expected))
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(header().exists("X-Request-ID"));
            if (expected == 200) result.andExpect(jsonPath("$.accepted").value(true));
            else result.andExpect(jsonPath("$.code").value(code))
                    .andExpect(jsonPath("$.requestId").value(result.andReturn().getResponse().getHeader("X-Request-ID")));
        }
    }

    private static void oversized(MockMvc mvc, String token, int expected, String code) throws Exception {
        var command = request(SEARCH.method(), SEARCH.path()).contentType("application/json")
                .content("x".repeat(17 * 1024));
        if (!token.equals("ANONYMOUS")) command.header("Authorization", "Bearer " + token);
        var result = mvc.perform(command).andExpect(status().is(expected))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(header().string("Cache-Control", "no-store"));
        result.andExpect(jsonPath("$.requestId").value(result.andReturn().getResponse().getHeader("X-Request-ID")));
    }

    private static CurrentUser actor(UserRole role, MfaStatus mfa) {
        String authority = switch (mfa) {
            case ENROLLMENT_REQUIRED -> StaffAccessPolicy.MFA_ENROLLMENT;
            case VERIFICATION_REQUIRED -> StaffAccessPolicy.MFA_CHALLENGE;
            case REPLACEMENT_REQUIRED -> StaffAccessPolicy.MFA_REPLACEMENT;
            default -> "ROLE_" + role;
        };
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("profile.actor", "01700000000", null, false), Set.of(role), mfa, Set.of(authority));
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
        @RequestMapping({"/api/admin/users/profile-search", "/api/admin/users/{id}/profile", "/api/admin/users/{id}"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
