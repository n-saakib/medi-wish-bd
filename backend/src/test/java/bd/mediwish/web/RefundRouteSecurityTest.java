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

import java.net.URI;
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
 * Ticket 35 U-B7 (A1, A4, A10, W11), plus Ticket 36 U-B7 (the staff record route): the refund routes through the production filter chain, without
 * PostgreSQL. The account route is a Bearer command of any role, the staff route a Bearer command of Moderator and Admin,
 * and the guest route a public CSRF command that never reads a Bearer token.
 */
class RefundRouteSecurityTest {
    private static final String ORDER = "3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c";
    private static final String ACCOUNT = "/api/user/me/orders/" + ORDER + "/refund-request";
    private static final String STAFF = "/api/staff/orders/" + ORDER + "/refund/review";
    /** Ticket 36 (A2): the record route shares the staff route's group, role and post-authorization body limit. */
    private static final String RECORD = "/api/staff/orders/" + ORDER + "/refund/record";
    private static final String GUEST = "/api/guest-orders/current/refund-request";
    private static final String TOKEN = "synthetic-csrf-token";

    // U-B7
    @Test
    void theMatchersPlaceEachRouteInItsGroup() {
        var account = new MockHttpServletRequest("POST", ACCOUNT);
        var staff = new MockHttpServletRequest("POST", STAFF);
        var record = new MockHttpServletRequest("POST", RECORD);
        var guest = new MockHttpServletRequest("POST", GUEST);
        assertThat(SecurityConfiguration.USER_ORDER_REFUND.matches(account)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_REFUND.matches(staff)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_REFUND.matches(record)).isTrue();
        assertThat(SecurityConfiguration.GUEST_ORDER_REFUND.matches(guest)).isTrue();
        for (var bearer : new MockHttpServletRequest[] {account, staff, record}) {
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(bearer)).as(bearer.getRequestURI()).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(bearer)).as(bearer.getRequestURI()).isTrue();
            assertThat(SecurityConfiguration.GUEST_ORDER_ROUTES.matches(bearer)).as(bearer.getRequestURI()).isFalse();
        }
        assertThat(SecurityConfiguration.GUEST_ORDER_ROUTES.matches(guest)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(guest)).isFalse();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(guest)).isFalse();
        for (String[] other : new String[][] {{"GET", ACCOUNT}, {"PUT", ACCOUNT}, {"POST", ACCOUNT + "/"},
                {"GET", STAFF}, {"POST", STAFF + "/"}, {"GET", RECORD}, {"POST", RECORD + "/"}, {"PUT", RECORD},
                {"GET", GUEST}, {"POST", GUEST + "/"},
                {"POST", "/api/staff/orders/" + ORDER + "/refund/records"},
                {"POST", "/api/staff/orders/" + ORDER + "/refund/record/extra"},
                {"POST", "/api/user/me/orders/" + ORDER + "/refund"}, {"POST", "/api/staff/orders/" + ORDER + "/refund"}}) {
            var request = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.USER_ORDER_REFUND.matches(request)
                    || SecurityConfiguration.STAFF_ORDER_REFUND.matches(request)
                    || SecurityConfiguration.GUEST_ORDER_REFUND.matches(request)).as(other[0] + " " + other[1])
                    .isFalse();
        }
    }

    // U-B7
    @Test
    void theAccountRouteTakesEveryRoleAndTheStaffRouteOnlyModeratorAndAdmin() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR",
                    "ADMIN"}) {
                for (String path : new String[] {ACCOUNT, STAFF, RECORD}) {
                    // No CSRF pair: both are Bearer commands.
                    var command = json(request(HttpMethod.POST, path));
                    if (actor.equals("INVALID")) command.header("Authorization", "Bearer invalid");
                    else if (!actor.equals("ANONYMOUS")) {
                        when(users.authenticate("actor")).thenReturn(actor(actor));
                        command.header("Authorization", "Bearer actor");
                    }
                    boolean anonymous = actor.equals("ANONYMOUS") || actor.equals("INVALID");
                    boolean staffOnly = !path.equals(ACCOUNT) && (actor.equals("CUSTOMER")
                            || actor.equals("DELIVERY_PERSON"));
                    int expected = anonymous ? 401 : staffOnly ? 403 : 200;
                    var response = mvc.perform(command).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"))
                            .andExpect(header().doesNotExist("Set-Cookie"));
                    if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                    if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                }
            }
        }
    }

    // U-B7
    @Test
    void theGuestRouteNeedsTheCsrfPairAndNeverReadsABearer() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            mvc.perform(json(request(HttpMethod.POST, GUEST))).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                    .andExpect(header().string("Cache-Control", "no-store"));
            mvc.perform(json(request(HttpMethod.POST, GUEST)).header("Authorization", "Bearer anything"))
                    .andExpect(status().isForbidden());
            mvc.perform(csrf(json(request(HttpMethod.POST, GUEST)))).andExpect(status().isOk());
            mvc.perform(csrf(json(request(HttpMethod.POST, GUEST))).header("Authorization", "Bearer anything"))
                    .andExpect(status().isOk());
            verifyNoInteractions(context.getBean(CurrentUserAuthentication.class));
        }
    }

    // U-B7 (A10): the account and guest bodies are bounded before authorization, the staff body after it.
    @Test
    void theBodiesAreBoundedAndTheStaffLimitFollowsAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            String large = " ".repeat(16 * 1024 + 1);
            mvc.perform(request(HttpMethod.POST, ACCOUNT).contentType("application/json").content(large))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            mvc.perform(csrf(request(HttpMethod.POST, GUEST).contentType("application/json").content(large)))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
            mvc.perform(request(HttpMethod.POST, STAFF).header("Authorization", "Bearer actor")
                    .contentType("application/json").content(large)).andExpect(status().isForbidden());
            when(users.authenticate("actor")).thenReturn(actor("MODERATOR"));
            mvc.perform(request(HttpMethod.POST, STAFF).header("Authorization", "Bearer actor")
                    .contentType("application/json").content(large))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            mvc.perform(request(HttpMethod.POST, RECORD).header("Authorization", "Bearer actor")
                    .contentType("application/json").content(large))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
            mvc.perform(request(HttpMethod.POST, RECORD).header("Authorization", "Bearer actor")
                    .contentType("application/json").content(large)).andExpect(status().isForbidden());
        }
    }

    /** V3: a trailing slash or another method falls to deny-by-default; the firewall refuses encoded shapes. */
    // U-B7
    @Test
    void otherShapesStayDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String[] denied : new String[][] {{"POST", ACCOUNT + "/", "403"}, {"POST", STAFF + "/", "403"},
                    {"POST", RECORD + "/", "403"}, {"PUT", ACCOUNT, "403"}, {"PUT", STAFF, "403"},
                    {"PUT", RECORD, "403"}, {"GET", ACCOUNT, "401"}, {"GET", STAFF, "401"}, {"GET", RECORD, "401"}}) {
                mvc.perform(json(request(HttpMethod.valueOf(denied[0]), denied[1]))
                                .header("Authorization", "Bearer actor"))
                        .andExpect(status().is(Integer.parseInt(denied[2])));
            }
            mvc.perform(csrf(json(request(HttpMethod.POST, GUEST + "/")))).andExpect(status().isUnauthorized());
            for (String raw : new String[] {"/api/user/me/orders/" + ORDER + "/%2E%2E/refund-request",
                    "/api/user/me/orders/a%2Fb/refund-request", "/api/staff/orders/" + ORDER + "/refund%2Freview", "/api/staff/orders/" + ORDER + "/refund%2Frecord",
                    "/api/guest-orders/current/refund-request%00"}) {
                mvc.perform(json(request(HttpMethod.POST, URI.create(raw))).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest());
            }
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request) {
        return request.contentType("application/json").content("{}");
    }

    private static MockHttpServletRequestBuilder csrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", TOKEN)).header("X-XSRF-TOKEN", TOKEN);
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("refund.actor", "01700000000",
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
        @RequestMapping({ACCOUNT, ACCOUNT + "/", STAFF, STAFF + "/", RECORD, RECORD + "/", GUEST, GUEST + "/"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
