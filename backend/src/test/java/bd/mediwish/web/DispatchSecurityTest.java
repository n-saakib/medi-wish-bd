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
 * Ticket 40: the dispatch routes through the production filter chain, without PostgreSQL. Ready, assignment and the
 * delivery-people read are Moderator and Admin only; the delivery list and pickup are DeliveryPerson and higher
 * (TEST-32). The commands need no CSRF token and their bodies are bounded only after authorization; other methods
 * and path shapes stay denied. Ticket 41 U-B6: retry, returned and the staff failed attempt join the staff dispatch
 * routes; Delivered and the assignee's failed attempt join the delivery routes; no staff Delivered and no assignee
 * retry or return route exists.
 */
class DispatchSecurityTest {
    private static final String ORDER = "/api/staff/orders/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10";
    private static final String READY = ORDER + "/ready";
    private static final String ASSIGNMENT = ORDER + "/assignment";
    private static final String PEOPLE = "/api/staff/delivery-people";
    private static final String DELIVERY = "/api/delivery/orders";
    private static final String PICKUP = DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/pickup";
    private static final String RETRY = ORDER + "/retry";
    private static final String RETURNED = ORDER + "/returned";
    private static final String STAFF_FAILED = ORDER + "/failed";
    private static final String DELIVERED = DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/delivered";
    private static final String FAILED = DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/failed";
    private static final String BODY = "{\"version\":0}";

    @Test
    void theRoutesSitInTheirMatchers() {
        for (String path : new String[] {READY, ASSIGNMENT, RETRY, RETURNED, STAFF_FAILED}) {
            var command = new MockHttpServletRequest("POST", path);
            assertThat(SecurityConfiguration.STAFF_ORDER_DISPATCH.matches(command)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(command)).as(path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(command)).as(path).isTrue();
            assertThat(SecurityConfiguration.STAFF_ORDER_REVIEW.matches(command)).as(path).isFalse();
        }
        var pickup = new MockHttpServletRequest("POST", PICKUP);
        assertThat(SecurityConfiguration.DELIVERY_ORDER_PICKUP.matches(pickup)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(pickup)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(pickup)).isTrue();
        for (String path : new String[] {DELIVERED, FAILED}) {
            var outcome = new MockHttpServletRequest("POST", path);
            assertThat(SecurityConfiguration.DELIVERY_ORDER_OUTCOMES.matches(outcome)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(outcome)).as(path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(outcome)).as(path).isTrue();
            assertThat(SecurityConfiguration.DELIVERY_ORDER_PICKUP.matches(outcome)).as(path).isFalse();
        }
        for (String[] read : new String[][] {{PEOPLE, "people"}, {DELIVERY, "delivery"}}) {
            var get = new MockHttpServletRequest("GET", read[0]);
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(get)).as(read[0]).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(get)).as(read[0]).isFalse();
        }
        assertThat(SecurityConfiguration.STAFF_DELIVERY_PEOPLE.matches(new MockHttpServletRequest("GET", PEOPLE)))
                .isTrue();
        assertThat(SecurityConfiguration.DELIVERY_ORDER_READS.matches(new MockHttpServletRequest("GET", DELIVERY)))
                .isTrue();
        // No staff pickup, no unassign, no other method or trailing slash.
        for (String[] other : new String[][] {{"GET", READY}, {"POST", READY + "/"}, {"PUT", ASSIGNMENT},
                {"DELETE", ASSIGNMENT}, {"POST", ORDER + "/pickup"}, {"POST", ORDER + "/unassign"},
                {"GET", PICKUP}, {"POST", PICKUP + "/"}, {"POST", DELIVERY}, {"GET", DELIVERY + "/"},
                {"GET", PEOPLE + "/"}, {"POST", PEOPLE}, {"POST", ORDER + "/delivered"}, {"GET", RETRY},
                {"POST", RETURNED + "/"}, {"PUT", STAFF_FAILED},
                {"POST", DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/retry"},
                {"POST", DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/returned"}, {"GET", DELIVERED},
                {"POST", FAILED + "/"}}) {
            var request = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.STAFF_ORDER_DISPATCH.matches(request)
                    || SecurityConfiguration.STAFF_DELIVERY_PEOPLE.matches(request)
                    || SecurityConfiguration.DELIVERY_ORDER_READS.matches(request)
                    || SecurityConfiguration.DELIVERY_ORDER_PICKUP.matches(request)
                    || SecurityConfiguration.DELIVERY_ORDER_OUTCOMES.matches(request)).as(other[0] + " " + other[1])
                    .isFalse();
        }
    }

    @Test
    void staffRoutesAreModeratorAndAdminAndDeliveryRoutesAreDeliveryPersonAndHigher() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String[] route : new String[][] {{"POST", READY, "staff"}, {"POST", ASSIGNMENT, "staff"},
                    {"GET", PEOPLE, "staff"}, {"GET", DELIVERY, "delivery"}, {"POST", PICKUP, "delivery"},
                    {"POST", RETRY, "staff"}, {"POST", RETURNED, "staff"}, {"POST", STAFF_FAILED, "staff"},
                    {"POST", DELIVERED, "delivery"}, {"POST", FAILED, "delivery"}}) {
                for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR",
                        "ADMIN"}) {
                    var call = request(HttpMethod.valueOf(route[0]), route[1]);
                    if (route[0].equals("POST")) json(call, BODY);
                    if (actor.equals("INVALID")) call.header("Authorization", "Bearer invalid");
                    else if (!actor.equals("ANONYMOUS")) {
                        when(users.authenticate("actor")).thenReturn(actor(actor));
                        call.header("Authorization", "Bearer actor");
                    }
                    int expected = switch (actor) {
                        case "ANONYMOUS", "INVALID" -> 401;
                        case "CUSTOMER" -> 403;
                        case "DELIVERY_PERSON" -> route[2].equals("staff") ? 403 : 200;
                        default -> 200;
                    };
                    var response = mvc.perform(call).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"))
                            .andExpect(header().doesNotExist("Set-Cookie"));
                    if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                    if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                    if (expected == 200) response.andExpect(jsonPath("$.accepted").value(true));
                }
            }
        }
    }

    @Test
    void theCommandBodiesAreBoundedOnlyAfterAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            String oversized = BODY + " ".repeat(16 * 1024 - BODY.length() + 1);
            for (String[] route : new String[][] {{READY, "MODERATOR"}, {ASSIGNMENT, "ADMIN"},
                    {PICKUP, "DELIVERY_PERSON"}, {RETRY, "MODERATOR"}, {RETURNED, "ADMIN"}, {STAFF_FAILED, "MODERATOR"},
                    {DELIVERED, "DELIVERY_PERSON"}, {FAILED, "DELIVERY_PERSON"}}) {
                when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
                mvc.perform(json(request(HttpMethod.POST, route[0]), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                mvc.perform(json(request(HttpMethod.POST, route[0]), oversized)).andExpect(status().isUnauthorized());
                when(users.authenticate("actor")).thenReturn(actor(route[1]));
                mvc.perform(json(request(HttpMethod.POST, route[0]), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
                mvc.perform(json(request(HttpMethod.POST, route[0]), BODY + " ".repeat(16 * 1024 - BODY.length()))
                        .header("Authorization", "Bearer actor")).andExpect(status().isOk());
            }
        }
    }

    @Test
    void otherMethodsAndPathShapesStayDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String[] denied : new String[][] {{"GET", READY, "401"}, {"GET", ASSIGNMENT, "401"},
                    {"POST", READY + "/", "403"}, {"POST", ASSIGNMENT + "/", "403"}, {"PUT", ASSIGNMENT, "403"},
                    {"DELETE", ASSIGNMENT, "403"}, {"POST", ORDER + "/pickup", "403"},
                    {"POST", ORDER + "/unassign", "403"}, {"GET", PICKUP, "401"}, {"POST", PICKUP + "/", "403"},
                    {"POST", DELIVERY, "403"}, {"GET", DELIVERY + "/", "401"}, {"POST", PEOPLE, "403"},
                    {"GET", PEOPLE + "/", "401"}, {"POST", ORDER + "/delivered", "403"}, {"GET", RETRY, "401"},
                    {"POST", RETURNED + "/", "403"}, {"PUT", STAFF_FAILED, "403"},
                    {"POST", DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/retry", "403"},
                    {"POST", DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/returned", "403"},
                    {"GET", DELIVERED, "401"}, {"POST", FAILED + "/", "403"}}) {
                var call = request(HttpMethod.valueOf(denied[0]), denied[1]).header("Authorization", "Bearer actor");
                if (!denied[0].equals("GET")) json(call, BODY);
                mvc.perform(call).andExpect(status().is(Integer.parseInt(denied[2])));
            }
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType("application/json").content(body);
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("dispatch.actor", "01700000000",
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
        @RequestMapping({READY, READY + "/", ASSIGNMENT, ASSIGNMENT + "/", ORDER + "/pickup", ORDER + "/unassign",
                PEOPLE, PEOPLE + "/", DELIVERY, DELIVERY + "/", PICKUP, PICKUP + "/", RETRY, RETURNED, RETURNED + "/",
                STAFF_FAILED, ORDER + "/delivered", DELIVERED, FAILED, FAILED + "/",
                DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/retry",
                DELIVERY + "/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/returned"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
