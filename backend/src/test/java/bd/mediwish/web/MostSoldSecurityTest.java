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
import org.junit.jupiter.api.DisplayName;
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
 * Ticket 49 U-B4 (E2E-49-03; implementation plan C1, C2): the two Most Sold routes through the production filter chain,
 * without PostgreSQL. The public {@code GET /api/most-sold-products} is anonymous (an invalid Bearer header is ignored,
 * the query string is irrelevant) and other methods are {@code 403} without CSRF; the staff {@code GET
 * /api/staff/most-sold} is for Admin and Moderator only ({@code 401} without a valid token, {@code 403} for Customer and
 * DeliveryPerson), other methods are {@code 403} without CSRF and {@code 401} with it, slash and segment variants stay
 * {@code 401}, and nothing reaches the handler before authorization.
 *
 * <p>Assumption: the matcher is {@code SecurityConfiguration.STAFF_MOST_SOLD_READS} inside {@code PROTECTED_ROUTES} and
 * the public route is in {@code PUBLIC_CATALOG_READS}. Written test-first.
 */
@DisplayName("UT-49-03 Most Sold routes through the production filter chain")
class MostSoldSecurityTest {
    private static final String PUBLIC = "/api/most-sold-products";
    private static final String STAFF = "/api/staff/most-sold";
    private static final String TOKEN = "synthetic-csrf-token";
    private static final String[] ACTORS = {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"};
    private static final String[] COMMANDS = {"POST", "PUT", "PATCH", "DELETE"};

    @Test
    void theMatchersCoverExactlyTheTwoGetRoutes() {
        var staff = new MockHttpServletRequest("GET", STAFF);
        assertThat(SecurityConfiguration.STAFF_MOST_SOLD_READS.matches(staff)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(staff)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(staff)).isFalse();
        var open = new MockHttpServletRequest("GET", PUBLIC);
        assertThat(SecurityConfiguration.PUBLIC_CATALOG_READS.matches(open)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(open)).isFalse();
        for (String[] other : new String[][]{{"POST", STAFF}, {"PUT", STAFF}, {"PATCH", STAFF}, {"DELETE", STAFF},
                {"GET", STAFF + "/"}, {"GET", STAFF + "/x"}, {"GET", "/api/staff/most-sold-products"}}) {
            var call = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.STAFF_MOST_SOLD_READS.matches(call)).as(other[0] + " " + other[1]).isFalse();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(call)).as(other[0] + " " + other[1]).isFalse();
        }
        for (String[] other : new String[][]{{"POST", PUBLIC}, {"PUT", PUBLIC}, {"DELETE", PUBLIC},
                {"GET", PUBLIC + "/x"}, {"GET", STAFF}}) {
            assertThat(SecurityConfiguration.PUBLIC_CATALOG_READS.matches(new MockHttpServletRequest(other[0], other[1])))
                    .as(other[0] + " " + other[1]).isFalse();
        }
    }

    @Test
    void thePublicReadIsAnonymousAndIgnoresBearerHeadersAndQueryStrings() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var probe = context.getBean(ProbeController.class);
            for (String query : new String[]{"", "?cv=1.2.2026-12-13", "?limit=100000&limit=1&days=365"}) {
                for (String bearer : new String[]{"", "Bearer invalid"}) {
                    int before = probe.calls.get();
                    var call = get(PUBLIC + query);
                    if (!bearer.isEmpty()) call.header("Authorization", bearer);
                    mvc.perform(call).andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID")).andExpect(header().doesNotExist("Set-Cookie"));
                    assertThat(probe.calls.get()).as("public read %s %s reaches the handler", query, bearer)
                            .isEqualTo(before + 1);
                }
            }
        }
    }

    @Test
    void theStaffReadIsForModeratorAndAdminAndNothingRunsBeforeAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String query : new String[]{"", "?x=1", "?"}) {
                for (String actor : ACTORS) {
                    int before = probe.calls.get();
                    int expected = switch (actor) {
                        case "ANONYMOUS", "INVALID" -> 401;
                        case "CUSTOMER", "DELIVERY_PERSON" -> 403;
                        default -> 200;
                    };
                    var response = mvc.perform(as(get(STAFF + query), actor, users)).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID")).andExpect(header().doesNotExist("Set-Cookie"));
                    if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                    if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                    assertThat(probe.calls.get()).as("%s %s reaches the handler", actor, query)
                            .isEqualTo(expected == 200 ? before + 1 : before);
                }
            }
        }
    }

    @Test
    void otherMethodsAreForbiddenWithoutCsrfAndTheStaffRouteIsUnauthenticatedWithIt() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String method : COMMANDS) {
                for (String actor : new String[]{"ANONYMOUS", "CUSTOMER", "MODERATOR", "ADMIN"}) {
                    mvc.perform(as(command(method, STAFF), actor, users)).andExpect(status().isForbidden())
                            .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                    mvc.perform(csrf(as(command(method, STAFF), actor, users))).andExpect(status().isUnauthorized())
                            .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                }
                mvc.perform(command(method, PUBLIC)).andExpect(status().isForbidden())
                        .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                mvc.perform(csrf(command(method, PUBLIC))).andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            }
            assertThat(probe.calls.get()).isZero();
        }
    }

    @Test
    void slashAndSegmentVariantsStayDeniedEvenForAnAdmin() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = users(context);
            var probe = context.getBean(ProbeController.class);
            for (String path : new String[]{STAFF + "/", STAFF + "/x", PUBLIC + "/x"}) {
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
                new UserProfile("most.sold.actor", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role)));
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

    /** Stands for both routes and their variants, so an allowed request is a {@code 200} and is counted. */
    @RestController
    static class ProbeController {
        final AtomicInteger calls = new AtomicInteger();

        @RequestMapping({PUBLIC, PUBLIC + "/x", STAFF, STAFF + "/", STAFF + "/x"})
        Map<String, Boolean> accepted() {
            calls.incrementAndGet();
            return Map.of("accepted", true);
        }
    }
}
