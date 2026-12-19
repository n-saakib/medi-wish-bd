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
import org.springframework.mock.web.MockHttpServletRequest;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Ticket 46 U-B6: the closure routes through the production filter chain, without PostgreSQL. */
class AccountClosureSecurityTest {
    private static final String CLOSURE = "/api/user/me/closure";

    @Test
    void theReadAndTheCommandAreProtectedAndOnlyTheCommandIsABearerCommandWithABodyLimit() {
        var read = new MockHttpServletRequest("GET", CLOSURE);
        var command = new MockHttpServletRequest("POST", CLOSURE);
        assertThat(SecurityConfiguration.USER_CLOSURE_READ.matches(read)).isTrue();
        assertThat(SecurityConfiguration.USER_CLOSURE_READ.matches(command)).isFalse();
        assertThat(SecurityConfiguration.USER_CLOSURE_COMMAND.matches(command)).isTrue();
        assertThat(SecurityConfiguration.USER_CLOSURE_COMMAND.matches(read)).isFalse();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(command)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(command)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).isFalse();
        for (String[] unlisted : new String[][]{{"PUT", CLOSURE}, {"DELETE", CLOSURE}, {"PATCH", CLOSURE},
                {"GET", CLOSURE + "/"}, {"POST", CLOSURE + "/x"}, {"GET", CLOSURE + "/x"}}) {
            var request = new MockHttpServletRequest(unlisted[0], unlisted[1]);
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(request)).as(String.join(" ", unlisted)).isFalse();
        }
    }

    @Test
    void anonymousIsRefusedAndEveryRolePassesTheChainWithoutCsrfOrCookies() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String method : new String[]{"GET", "POST"}) {
                mvc.perform(request(org.springframework.http.HttpMethod.valueOf(method), CLOSURE)
                                .contentType("application/json").content("{}"))
                        .andExpect(status().isUnauthorized())
                        .andExpect(header().string("WWW-Authenticate", "Bearer"))
                        .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            for (UserRole role : UserRole.values()) {
                when(users.authenticate("actor")).thenReturn(actor(role));
                for (String method : new String[]{"GET", "POST"}) {
                    mvc.perform(request(org.springframework.http.HttpMethod.valueOf(method), CLOSURE)
                                    .header("Authorization", "Bearer actor").contentType("application/json")
                                    .content("{}"))
                            .andExpect(status().isOk())
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"))
                            .andExpect(header().doesNotExist("Set-Cookie"));
                }
            }
            when(users.authenticate("invalid")).thenThrow(new bd.mediwish.auth.AuthenticationRequiredException());
            for (String method : new String[]{"GET", "POST"}) {
                mvc.perform(request(org.springframework.http.HttpMethod.valueOf(method), CLOSURE)
                                .header("Authorization", "Bearer invalid"))
                        .andExpect(status().isUnauthorized());
            }
        }
    }

    @Test
    void theCommandBodyIsBoundedAtSixteenKibibytesEvenWithoutAToken() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor(UserRole.CUSTOMER));
            mvc.perform(request(org.springframework.http.HttpMethod.POST, CLOSURE).header("Authorization", "Bearer actor")
                            .contentType("application/json").content(" ".repeat(16 * 1024)))
                    .andExpect(status().isOk());
            for (String bearer : new String[]{"", "Bearer actor"}) {
                var oversized = request(org.springframework.http.HttpMethod.POST, CLOSURE)
                        .contentType("application/json").content(" ".repeat(16 * 1024 + 1));
                if (!bearer.isEmpty()) oversized.header("Authorization", bearer);
                mvc.perform(oversized).andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                        .andExpect(header().string("Cache-Control", "no-store"));
            }
        }
    }

    /** Other methods are not routes: a write without a token keeps the CSRF denial, a read the 401. */
    @Test
    void otherMethodsAreDeniedByDefault() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String method : new String[]{"PUT", "DELETE", "PATCH"}) {
                mvc.perform(request(org.springframework.http.HttpMethod.valueOf(method), CLOSURE)
                                .contentType("application/json").content("{}"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            }
            mvc.perform(request(org.springframework.http.HttpMethod.GET, CLOSURE + "/other"))
                    .andExpect(status().isUnauthorized());
        }
    }

    private static CurrentUser actor(UserRole role) {
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("closure.actor", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role));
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
        @RequestMapping({"/api/user/me/closure", "/api/user/me/closure/other"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
