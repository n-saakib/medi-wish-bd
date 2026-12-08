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

import java.net.URI;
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
 * Ticket 45 U1: the staff guest-password regeneration route through the production filter chain, without PostgreSQL:
 * the actor matrix, the CSRF exemption of the Bearer command, its body limit after authorization, and the methods and
 * path shapes that never reach a handler (plan D1). It covers only the chain; the real controller is
 * {@code GuestPasswordController}'s own test. The probe handler stands in for it and answers {@code 200}.
 */
class GuestPasswordSecurityTest {
    private static final String ORDERS = "/api/staff/orders";
    private static final String ORDER = ORDERS + "/" + UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final String ROUTE = ORDER + "/guest-password";
    private static final String BODY = "{\"commandId\":\"0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e\",\"credentialVersion\":1,"
            + "\"methods\":[\"ADDRESS\"],\"outcome\":\"VERIFIED\",\"note\":\"Caller confirmed the address.\"}";

    @Test
    void theRouteSitsInItsMatchersAndNeighboursDoNot() {
        var command = new MockHttpServletRequest("POST", ROUTE);
        assertThat(SecurityConfiguration.STAFF_GUEST_PASSWORD.matches(command)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(command)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(command)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_READS.matches(command)).isFalse();
        assertThat(SecurityConfiguration.STAFF_ORDER_CONFIRM.matches(command)).isFalse();
        assertThat(SecurityConfiguration.STAFF_GUEST_ORDER_SEARCH.matches(command)).isFalse();
        for (String[] other : new String[][] {{"GET", ROUTE}, {"PUT", ROUTE}, {"DELETE", ROUTE}, {"HEAD", ROUTE},
                {"POST", ROUTE + "/"}, {"POST", ORDER}, {"POST", ORDERS + "/guest-password"},
                {"POST", ORDER + "/guest-password/x"}, {"POST", ORDER + "/confirm"},
                {"POST", "/api/staff/guest-orders/guest-password"}, {"POST", ORDERS + "/a/b/guest-password"}}) {
            assertThat(SecurityConfiguration.STAFF_GUEST_PASSWORD.matches(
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
                var call = json(request(HttpMethod.POST, ROUTE), BODY);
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
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            String oversized = BODY + " ".repeat(16 * 1024 - BODY.length() + 1);
            // A refused actor is answered 401 or 403 before the body limit can answer 400.
            mvc.perform(json(request(HttpMethod.POST, ROUTE), oversized)).andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            mvc.perform(json(request(HttpMethod.POST, ROUTE), oversized).header("Authorization", "Bearer invalid"))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            for (String refused : new String[] {"CUSTOMER", "DELIVERY_PERSON"}) {
                when(users.authenticate("actor")).thenReturn(actor(refused));
                mvc.perform(json(request(HttpMethod.POST, ROUTE), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            }
            for (String staff : new String[] {"MODERATOR", "ADMIN"}) {
                when(users.authenticate("actor")).thenReturn(actor(staff));
                mvc.perform(json(request(HttpMethod.POST, ROUTE), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
                mvc.perform(json(request(HttpMethod.POST, ROUTE), BODY + " ".repeat(16 * 1024 - BODY.length()))
                        .header("Authorization", "Bearer actor")).andExpect(status().isOk());
            }
        }
    }

    /** V1: other methods and path shapes never reach a handler, even with a valid staff token. */
    @Test
    void otherMethodsAndPathShapesStayDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String role : new String[] {"MODERATOR", "ADMIN"}) {
                when(users.authenticate("actor")).thenReturn(actor(role));
                // Outside the matcher: deny-by-default answers 401 (reads) or 403 (CSRF on commands).
                for (String[] denied : new String[][] {{"GET", ROUTE, "401"}, {"HEAD", ROUTE, "401"},
                        {"POST", ROUTE + "/", "403"}, {"PUT", ROUTE, "403"}, {"PATCH", ROUTE, "403"},
                        {"DELETE", ROUTE, "403"}, {"POST", ORDERS + "/guest-password", "403"},
                        {"POST", ORDER + "/guest-password/x", "403"}}) {
                    var call = request(HttpMethod.valueOf(denied[0]), denied[1]).header("Authorization", "Bearer actor");
                    if (!denied[0].equals("GET") && !denied[0].equals("HEAD")) json(call, BODY);
                    mvc.perform(call).andExpect(status().is(Integer.parseInt(denied[2])));
                }
                // The firewall refuses traversal, encoded slashes and encoded NUL before any matcher.
                for (String raw : new String[] {ORDER + "/guest-password/..", ORDERS + "/%2E%2E/guest-password",
                        ORDERS + "/a%2Fb/guest-password", ORDERS + "/a%00/guest-password",
                        ORDER + "%2Fguest-password"}) {
                    mvc.perform(json(request(HttpMethod.POST, URI.create(raw)), BODY)
                            .header("Authorization", "Bearer actor")).andExpect(status().isBadRequest());
                }
            }
            mvc.perform(request(HttpMethod.GET, ROUTE)).andExpect(status().isUnauthorized());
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
        @RequestMapping({ORDERS + "/{id}/guest-password", ORDERS + "/{id}/guest-password/"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
