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
 * Ticket 44 U1: the staff guest-Order search route through the production filter chain, without PostgreSQL: the
 * actor matrix, the CSRF exemption, the body limit after authorization, and the methods and path shapes that stay
 * denied (plan D1, D2).
 */
class GuestOrderSearchSecurityTest {
    private static final String SEARCH = "/api/staff/guest-orders/search";
    private static final String BODY = "{\"mobile\":\"01711000000\"}";

    @Test
    void theRouteSitsInItsMatchersAndNeighboursDoNot() {
        var search = new MockHttpServletRequest("POST", SEARCH);
        assertThat(SecurityConfiguration.STAFF_GUEST_ORDER_SEARCH.matches(search)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(search)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(search)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_READS.matches(search)).isFalse();
        assertThat(SecurityConfiguration.STAFF_ORDER_CONFIRM.matches(search)).isFalse();
        for (String[] other : new String[][] {{"GET", SEARCH}, {"PUT", SEARCH}, {"HEAD", SEARCH},
                {"POST", SEARCH + "/"}, {"POST", "/api/staff/guest-orders"}, {"POST", "/api/staff/guest-orders/search/x"}}) {
            assertThat(SecurityConfiguration.STAFF_GUEST_ORDER_SEARCH.matches(
                    new MockHttpServletRequest(other[0], other[1]))).as(other[0] + " " + other[1]).isFalse();
        }
    }

    @Test
    void onlyModeratorAndAdminPassWithoutCsrf() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR",
                    "ADMIN"}) {
                var call = json(request(HttpMethod.POST, SEARCH), BODY);
                if (actor.equals("INVALID")) call.header("Authorization", "Bearer invalid");
                else if (!actor.equals("ANONYMOUS")) {
                    when(users.authenticate("actor")).thenReturn(actor(actor));
                    call.header("Authorization", "Bearer actor");
                }
                int expected = switch (actor) {
                    case "ANONYMOUS", "INVALID" -> 401;
                    case "CUSTOMER", "DELIVERY_PERSON" -> 403;
                    default -> 200;
                };
                var response = mvc.perform(call).andExpect(status().is(expected))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(header().doesNotExist("Set-Cookie"));
                if (expected == 401) {
                    response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"))
                            .andExpect(header().string("WWW-Authenticate", "Bearer"));
                }
                if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                if (expected == 200) response.andExpect(jsonPath("$.accepted").value(true));
            }
        }
    }

    @Test
    void theBodyIsBoundedOnlyAfterAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            String oversized = BODY + " ".repeat(16 * 1024 - BODY.length() + 1);
            mvc.perform(json(request(HttpMethod.POST, SEARCH), oversized)).andExpect(status().isUnauthorized());
            when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
            mvc.perform(json(request(HttpMethod.POST, SEARCH), oversized).header("Authorization", "Bearer actor"))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            when(users.authenticate("actor")).thenReturn(actor("MODERATOR"));
            mvc.perform(json(request(HttpMethod.POST, SEARCH), oversized).header("Authorization", "Bearer actor"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            mvc.perform(json(request(HttpMethod.POST, SEARCH), BODY + " ".repeat(16 * 1024 - BODY.length()))
                    .header("Authorization", "Bearer actor")).andExpect(status().isOk());
        }
    }

    @Test
    void otherMethodsAndPathShapesStayDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String role : new String[] {"MODERATOR", "ADMIN"}) {
                when(users.authenticate("actor")).thenReturn(actor(role));
                mvc.perform(request(HttpMethod.GET, SEARCH).header("Authorization", "Bearer actor"))
                        .andExpect(status().isUnauthorized());
                mvc.perform(json(request(HttpMethod.POST, SEARCH + "/"), BODY).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden());
                mvc.perform(json(request(HttpMethod.PUT, SEARCH), BODY).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden());
            }
            mvc.perform(request(HttpMethod.GET, SEARCH)).andExpect(status().isUnauthorized());
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType("application/json").content(body);
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("order.staff", "01700000000",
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
        @RequestMapping({SEARCH, SEARCH + "/"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
