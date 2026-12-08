package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Ticket 25 U-B22: the checkout routes through the production filter chain, without PostgreSQL (contract 4.1). */
class CheckoutSecurityTest {
    private static final String FEE = "/api/checkout/delivery-fee";
    private static final String BINDING = "/api/checkout/guest-binding";
    private static final String GUEST_ORDERS = "/api/checkout/guest-orders";
    private static final String OPTIONS = "/api/checkout/options";
    private static final String PASSWORD_EMAIL = GUEST_ORDERS + "/password-email";
    private static final String ACCOUNT_ORDERS = "/api/user/me/orders";
    private static final String TOKEN = "synthetic-csrf-token";

    // U-B22
    @Test
    void theRoutesSitInTheirMatchers() {
        var account = new MockHttpServletRequest("POST", ACCOUNT_ORDERS);
        assertThat(SecurityConfiguration.USER_ORDER_COMMANDS.matches(account)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(account)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(account)).isTrue();
        for (String path : new String[] {BINDING, GUEST_ORDERS, PASSWORD_EMAIL}) {
            var guest = new MockHttpServletRequest("POST", path);
            assertThat(SecurityConfiguration.GUEST_CHECKOUT_COMMANDS.matches(guest)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(guest)).as(path).isFalse();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(guest)).as(path).isFalse();
        }
        assertThat(SecurityConfiguration.CHECKOUT_FEE.matches(new MockHttpServletRequest("GET", FEE))).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(new MockHttpServletRequest("GET", FEE))).isFalse();
        assertThat(SecurityConfiguration.CHECKOUT_OPTIONS.matches(new MockHttpServletRequest("GET", OPTIONS))).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(new MockHttpServletRequest("GET", OPTIONS)))
                .isFalse();
    }

    @Test
    void anyRoleMayPlaceAnAccountOrderWithoutCsrfAndAnonymousIsRefused() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String actor : new String[] {"ANONYMOUS", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"}) {
                if (!actor.equals("ANONYMOUS")) when(users.authenticate("actor")).thenReturn(actor(actor));
                var command = json(request(HttpMethod.POST, ACCOUNT_ORDERS), "{}");
                if (!actor.equals("ANONYMOUS")) command.header("Authorization", "Bearer actor");
                int expected = actor.equals("ANONYMOUS") ? 401 : 200;
                var response = mvc.perform(command).andExpect(status().is(expected))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(header().doesNotExist("Set-Cookie"));
                if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            when(users.authenticate("invalid")).thenThrow(new bd.mediwish.auth.AuthenticationRequiredException());
            mvc.perform(json(request(HttpMethod.POST, ACCOUNT_ORDERS), "{}").header("Authorization", "Bearer invalid"))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void anOversizedBodyIsRefusedBeforeAuthenticationOnEveryCommand() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String path : new String[] {ACCOUNT_ORDERS, GUEST_ORDERS, BINDING, PASSWORD_EMAIL}) {
                mvc.perform(json(request(HttpMethod.POST, path), " ".repeat(16 * 1024 + 1)))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            }
            verifyNoInteractions(users);
            when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
            mvc.perform(json(request(HttpMethod.POST, ACCOUNT_ORDERS), " ".repeat(16 * 1024))
                    .header("Authorization", "Bearer actor")).andExpect(status().isOk());
            mvc.perform(csrf(json(request(HttpMethod.POST, GUEST_ORDERS), " ".repeat(16 * 1024))))
                    .andExpect(status().isOk());
        }
    }

    @Test
    void guestCommandsAreAnonymousButNeedTheCsrfTokenAndTheFeeIsPublic() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String path : new String[] {BINDING, GUEST_ORDERS, PASSWORD_EMAIL}) {
                mvc.perform(json(request(HttpMethod.POST, path), "{}")).andExpect(status().isForbidden())
                        .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                        .andExpect(header().string("Cache-Control", "no-store"));
                mvc.perform(csrf(json(request(HttpMethod.POST, path), "{}"))).andExpect(status().isOk());
            }
            for (String path : new String[] {FEE, OPTIONS}) {
                mvc.perform(request(HttpMethod.GET, path)).andExpect(status().isOk())
                        .andExpect(header().string("Cache-Control", "no-store"));
            }
            verifyNoInteractions(context.getBean(CurrentUserAuthentication.class));
        }
    }

    /** Recorded deny-by-default answers: unlisted reads 401 (anonymous), unlisted writes 403 (CSRF). */
    @Test
    void otherMethodsAndPathsAreDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String path : new String[] {ACCOUNT_ORDERS, BINDING, GUEST_ORDERS, PASSWORD_EMAIL, "/api/checkout/other",
                    ACCOUNT_ORDERS + "/" + UUID.randomUUID()}) {
                mvc.perform(request(HttpMethod.GET, path)).andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            for (String[] write : new String[][] {{"PUT", ACCOUNT_ORDERS}, {"DELETE", ACCOUNT_ORDERS},
                    {"PUT", GUEST_ORDERS}, {"DELETE", BINDING}, {"POST", FEE}, {"POST", OPTIONS}, {"PUT", PASSWORD_EMAIL},
                    {"POST", PASSWORD_EMAIL + "/"}, {"POST", "/api/checkout/other"}}) {
                mvc.perform(json(request(HttpMethod.valueOf(write[0]), write[1]), "{}"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            }
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType("application/json").content(body);
    }

    private static MockHttpServletRequestBuilder csrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", TOKEN)).header("X-XSRF-TOKEN", TOKEN);
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("order.actor", "01700000000", null,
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
    }

    @RestController
    static class ProbeController {
        @RequestMapping({FEE, OPTIONS, BINDING, GUEST_ORDERS, PASSWORD_EMAIL, ACCOUNT_ORDERS, "/api/checkout/other"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
