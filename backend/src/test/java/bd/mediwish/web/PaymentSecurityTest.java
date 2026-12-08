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

/**
 * Ticket 27 U-B11: the two payment-start routes through the production filter chain, without PostgreSQL. The guest
 * route is anonymous and CSRF-protected; the account route is Bearer-only for every role; both bodies are bounded; the
 * reserved return path stays denied.
 */
class PaymentSecurityTest {
    private static final String GUEST_START = "/api/checkout/guest-orders/payment-attempts";
    private static final String ACCOUNT_START = "/api/user/me/orders/payment-attempts";
    private static final String RETURN = "/api/payments/sslcommerz/return";
    private static final String TOKEN = "synthetic-csrf-token";

    @Test
    void theRoutesSitInTheirMatchers() {
        var guest = new MockHttpServletRequest("POST", GUEST_START);
        assertThat(SecurityConfiguration.GUEST_PAYMENT_START.matches(guest)).isTrue();
        assertThat(SecurityConfiguration.GUEST_CHECKOUT_COMMANDS.matches(guest)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(guest)).isFalse();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(guest)).isFalse();
        var account = new MockHttpServletRequest("POST", ACCOUNT_START);
        assertThat(SecurityConfiguration.USER_PAYMENT_START.matches(account)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(account)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(account)).isTrue();
        assertThat(SecurityConfiguration.USER_ORDER_COMMANDS.matches(account)).isFalse();
        assertThat(SecurityConfiguration.USER_ORDER_READS.matches(account)).isFalse();
        for (String path : new String[] {GUEST_START, ACCOUNT_START}) {
            assertThat(SecurityConfiguration.USER_PAYMENT_START.matches(new MockHttpServletRequest("GET", path))).isFalse();
            assertThat(SecurityConfiguration.GUEST_PAYMENT_START.matches(new MockHttpServletRequest("PUT", path))).isFalse();
        }
    }

    @Test
    void anyRoleMayStartAnAccountPaymentWithoutCsrfAndAnonymousIsRefused() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String actor : new String[] {"ANONYMOUS", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"}) {
                if (!actor.equals("ANONYMOUS")) when(users.authenticate("actor")).thenReturn(actor(actor));
                var command = json(request(HttpMethod.POST, ACCOUNT_START), "{}");
                if (!actor.equals("ANONYMOUS")) command.header("Authorization", "Bearer actor");
                int expected = actor.equals("ANONYMOUS") ? 401 : 200;
                var response = mvc.perform(command).andExpect(status().is(expected))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"));
                if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            // A guest binding or CSRF pair never stands in for the Bearer token.
            mvc.perform(csrf(json(request(HttpMethod.POST, ACCOUNT_START), "{}")))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void theGuestRouteIsAnonymousButNeedsTheCsrfToken() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            mvc.perform(json(request(HttpMethod.POST, GUEST_START), "{}")).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                    .andExpect(header().string("Cache-Control", "no-store"));
            mvc.perform(json(request(HttpMethod.POST, GUEST_START), "{}").header("Authorization", "Bearer actor"))
                    .andExpect(status().isForbidden());
            mvc.perform(csrf(json(request(HttpMethod.POST, GUEST_START), "{}"))).andExpect(status().isOk());
            verifyNoInteractions(context.getBean(CurrentUserAuthentication.class));
        }
    }

    @Test
    void anOversizedBodyIsRefusedBeforeAuthentication() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String path : new String[] {GUEST_START, ACCOUNT_START}) {
                mvc.perform(json(request(HttpMethod.POST, path), " ".repeat(16 * 1024 + 1)))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            }
            verifyNoInteractions(users);
            when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
            mvc.perform(json(request(HttpMethod.POST, ACCOUNT_START), " ".repeat(16 * 1024))
                    .header("Authorization", "Bearer actor")).andExpect(status().isOk());
            mvc.perform(csrf(json(request(HttpMethod.POST, GUEST_START), " ".repeat(16 * 1024))))
                    .andExpect(status().isOk());
        }
    }

    @Test
    void otherMethodsAndTheReservedReturnPathAreDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            for (String path : new String[] {GUEST_START, ACCOUNT_START, RETURN}) {
                mvc.perform(request(HttpMethod.GET, path)).andExpect(status().isUnauthorized());
            }
            for (String[] write : new String[][] {{"PUT", GUEST_START}, {"DELETE", ACCOUNT_START}, {"POST", RETURN}}) {
                mvc.perform(csrf(json(request(HttpMethod.valueOf(write[0]), write[1]), "{}")))
                        .andExpect(status().isUnauthorized());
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
        @RequestMapping({GUEST_START, ACCOUNT_START, "/api/payments/sslcommerz/return"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
