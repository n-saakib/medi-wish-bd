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
 * Ticket 33 U-B5: the two history reads through the production filter chain, without PostgreSQL (contract 4.1, V3).
 * Ticket 38 U-B8: the owner's cancellation is a Bearer command of any role, CSRF-exempt and limited before authorization.
 */
class OrderHistorySecurityTest {
    private static final String ORDERS = "/api/user/me/orders";
    private static final String DETAIL = ORDERS + "/" + UUID.fromString("3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c");
    private static final String CANCEL = DETAIL + "/cancel";

    // U-B5
    @Test
    void theReadsAreProtectedBearerReadsAndNotCommands() {
        for (String path : new String[] {ORDERS, DETAIL}) {
            var read = new MockHttpServletRequest("GET", path);
            assertThat(SecurityConfiguration.USER_ORDER_READS.matches(read)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).as(path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).as(path).isFalse();
        }
        for (String[] other : new String[][] {{"POST", ORDERS}, {"GET", ORDERS + "/"}, {"GET", DETAIL + "/x"},
                {"HEAD", DETAIL}, {"PUT", DETAIL}, {"DELETE", DETAIL}}) {
            assertThat(SecurityConfiguration.USER_ORDER_READS.matches(new MockHttpServletRequest(other[0], other[1])))
                    .as(other[0] + " " + other[1]).isFalse();
        }
    }

    // U-B5
    @Test
    void everyRoleReadsWithACurrentBearerAndAnonymousOrInvalidIsRefused() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String path : new String[] {ORDERS, DETAIL}) {
                for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR",
                        "ADMIN"}) {
                    var read = request(HttpMethod.GET, path);
                    if (actor.equals("INVALID")) read.header("Authorization", "Bearer invalid");
                    else if (!actor.equals("ANONYMOUS")) {
                        when(users.authenticate("actor")).thenReturn(actor(actor));
                        read.header("Authorization", "Bearer actor");
                    }
                    boolean refused = actor.equals("ANONYMOUS") || actor.equals("INVALID");
                    var response = mvc.perform(read).andExpect(status().is(refused ? 401 : 200))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"))
                            .andExpect(header().doesNotExist("Set-Cookie"));
                    if (refused) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                }
            }
        }
    }

    // Ticket 38 U-B8
    @Test
    void theCancellationIsAProtectedBearerCommandOfAnyRoleLimitedBeforeAuthorization() throws Exception {
        var cancel = new MockHttpServletRequest("POST", CANCEL);
        assertThat(SecurityConfiguration.USER_ORDER_CANCEL.matches(cancel)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(cancel)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(cancel)).isTrue();
        assertThat(SecurityConfiguration.USER_ORDER_READS.matches(cancel)).isFalse();
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCEL.matches(cancel)).isFalse();
        for (String[] other : new String[][] {{"GET", CANCEL}, {"POST", CANCEL + "/"}, {"PUT", CANCEL},
                {"POST", ORDERS + "/cancel"}}) {
            assertThat(SecurityConfiguration.USER_ORDER_CANCEL.matches(new MockHttpServletRequest(other[0], other[1])))
                    .as(other[0] + " " + other[1]).isFalse();
        }
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR",
                    "ADMIN"}) {
                var call = request(HttpMethod.POST, CANCEL).contentType("application/json").content("{}");
                if (actor.equals("INVALID")) call.header("Authorization", "Bearer invalid");
                else if (!actor.equals("ANONYMOUS")) {
                    when(users.authenticate("actor")).thenReturn(actor(actor));
                    call.header("Authorization", "Bearer actor");
                }
                boolean refused = actor.equals("ANONYMOUS") || actor.equals("INVALID");
                var response = mvc.perform(call).andExpect(status().is(refused ? 401 : 200))
                        .andExpect(header().string("Cache-Control", "no-store"));
                if (refused) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            // The body limit runs before authorization, as for account placement.
            mvc.perform(request(HttpMethod.POST, CANCEL).contentType("application/json")
                            .content("{}" + " ".repeat(16 * 1024)))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
    }

    /** V3 recorded answers for a signed-in Customer: other shapes never reach a history handler. */
    // U-B5
    @Test
    void otherMethodsAndPathShapesStayDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("CUSTOMER"));
            // Outside the matcher: not authenticated as a read, so deny-by-default answers 401 (reads) or 403 (CSRF).
            for (String[] denied : new String[][] {{"GET", ORDERS + "/", "401"}, {"GET", DETAIL + "/x", "401"},
                    {"HEAD", DETAIL, "401"}, {"HEAD", ORDERS, "401"}, {"PUT", DETAIL, "403"},
                    {"DELETE", DETAIL, "403"}, {"PUT", ORDERS, "403"}, {"DELETE", ORDERS, "403"}}) {
                mvc.perform(request(HttpMethod.valueOf(denied[0]), denied[1]).header("Authorization", "Bearer actor"))
                        .andExpect(status().is(Integer.parseInt(denied[2])));
            }
            // The firewall refuses traversal, encoded slashes and encoded NUL before any matcher.
            for (String raw : new String[] {ORDERS + "/..", ORDERS + "/%2E%2E", ORDERS + "/a%2Fb", ORDERS + "/a%00"}) {
                mvc.perform(request(HttpMethod.GET, URI.create(raw)).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest());
            }
        }
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("order.reader", "01700000000",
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
        @RequestMapping({ORDERS, ORDERS + "/", ORDERS + "/{id}", ORDERS + "/{id}/x", ORDERS + "/{id}/cancel"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
