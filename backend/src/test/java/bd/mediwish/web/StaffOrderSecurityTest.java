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
 * Ticket 34 U-B6: the staff Order routes through the production filter chain, without PostgreSQL: the actor matrix,
 * the CSRF exemption of the Bearer confirm, its body limit after authorization, and path shapes that never reach a
 * handler (plan V1). Ticket 37 U-B7 adds the approve and reject commands to each of these. Ticket 42 U-B6 adds the
 * collection record and void commands: Moderator and Admin only (a DeliveryPerson is refused, AC4), Bearer without
 * CSRF, bounded after authorization, other methods and path shapes denied. Ticket 38 U-B8 adds the support
 * cancellation. Ticket 39 U-B8 adds the support-agreed revision, with the same actor matrix and body bound. Ticket 43
 * U-B6 adds the cancellation request and its coordination note: Moderator and Admin only, Bearer without CSRF,
 * bounded after authorization, other methods and path shapes denied.
 */
class StaffOrderSecurityTest {
    private static final String ORDERS = "/api/staff/orders";
    private static final String DETAIL = ORDERS + "/" + UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final String CONFIRM = DETAIL + "/confirm";
    private static final String APPROVE = DETAIL + "/approve";
    private static final String REJECT = DETAIL + "/reject";
    private static final String CANCEL = DETAIL + "/cancel";
    private static final String REVISE = DETAIL + "/revise";
    private static final String CANCELLATION_REQUEST = DETAIL + "/cancellation-request";
    private static final String CANCELLATION_NOTE = CANCELLATION_REQUEST + "/notes";
    private static final String COLLECTION = DETAIL + "/collection";
    private static final String VOID = COLLECTION + "/void";
    private static final String BODY = "{\"version\":0}";

    // U-B6
    @Test
    void theRoutesSitInTheirMatchers() {
        for (String path : new String[] {ORDERS, DETAIL}) {
            var read = new MockHttpServletRequest("GET", path);
            assertThat(SecurityConfiguration.STAFF_ORDER_READS.matches(read)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).as(path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).as(path).isFalse();
        }
        var confirm = new MockHttpServletRequest("POST", CONFIRM);
        assertThat(SecurityConfiguration.STAFF_ORDER_CONFIRM.matches(confirm)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(confirm)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(confirm)).isTrue();
        for (String path : new String[] {APPROVE, REJECT}) {
            var review = new MockHttpServletRequest("POST", path);
            assertThat(SecurityConfiguration.STAFF_ORDER_REVIEW.matches(review)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(review)).as(path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(review)).as(path).isTrue();
            assertThat(SecurityConfiguration.STAFF_ORDER_CONFIRM.matches(review)).as(path).isFalse();
            for (String[] other : new String[][] {{"GET", path}, {"POST", path + "/"}, {"PUT", path},
                    {"DELETE", path}}) {
                assertThat(SecurityConfiguration.STAFF_ORDER_REVIEW.matches(
                        new MockHttpServletRequest(other[0], other[1]))).as(other[0] + " " + other[1]).isFalse();
            }
        }
        for (String path : new String[] {ORDERS, DETAIL, CONFIRM, DETAIL + "/guest-password", DETAIL + "/approval",
                ORDERS + "/approve"}) {
            assertThat(SecurityConfiguration.STAFF_ORDER_REVIEW.matches(new MockHttpServletRequest("POST", path)))
                    .as(path).isFalse();
        }
        for (String[] other : new String[][] {{"GET", ORDERS + "/"}, {"GET", DETAIL + "/"}, {"GET", CONFIRM},
                {"POST", ORDERS}, {"POST", DETAIL}, {"POST", CONFIRM + "/"}, {"PUT", CONFIRM}, {"HEAD", DETAIL}, {"POST", "/api/staff/guest-orders/search"}, {"POST", DETAIL + "/guest-password"},
                {"GET", DETAIL + "/guest-password"}}) {
            var request = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.STAFF_ORDER_READS.matches(request)
                    || SecurityConfiguration.STAFF_ORDER_CONFIRM.matches(request)).as(other[0] + " " + other[1])
                    .isFalse();
        }
        // Ticket 38: the support cancellation sits in its own matcher; the customer's route is not a staff route.
        var cancel = new MockHttpServletRequest("POST", CANCEL);
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCEL.matches(cancel)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(cancel)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(cancel)).isTrue();
        assertThat(SecurityConfiguration.USER_ORDER_CANCEL.matches(cancel)).isFalse();
        for (String[] other : new String[][] {{"GET", CANCEL}, {"POST", CANCEL + "/"}, {"PUT", CANCEL},
                {"POST", ORDERS + "/cancel"}}) {
            assertThat(SecurityConfiguration.STAFF_ORDER_CANCEL.matches(new MockHttpServletRequest(other[0], other[1])))
                    .as(other[0] + " " + other[1]).isFalse();
        }
        // Ticket 39: the revision sits in its own matcher and is a Bearer-only command.
        var revise = new MockHttpServletRequest("POST", REVISE);
        assertThat(SecurityConfiguration.STAFF_ORDER_REVISE.matches(revise)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(revise)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(revise)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCEL.matches(revise)).isFalse();
        for (String[] other : new String[][] {{"GET", REVISE}, {"POST", REVISE + "/"}, {"PUT", REVISE},
                {"DELETE", REVISE}, {"POST", ORDERS + "/revise"}}) {
            assertThat(SecurityConfiguration.STAFF_ORDER_REVISE.matches(new MockHttpServletRequest(other[0], other[1])))
                    .as(other[0] + " " + other[1]).isFalse();
        }
        // Ticket 43: the request and its note each sit in their own matcher and are Bearer-only commands.
        var request = new MockHttpServletRequest("POST", CANCELLATION_REQUEST);
        var note = new MockHttpServletRequest("POST", CANCELLATION_NOTE);
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCELLATION_REQUEST.matches(request)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCELLATION_NOTE.matches(note)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCELLATION_REQUEST.matches(note)).isFalse();
        assertThat(SecurityConfiguration.STAFF_ORDER_CANCELLATION_NOTE.matches(request)).isFalse();
        for (var route : new MockHttpServletRequest[] {request, note}) {
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(route)).as(route.getRequestURI()).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(route)).as(route.getRequestURI()).isTrue();
            assertThat(SecurityConfiguration.STAFF_ORDER_CANCEL.matches(route)).as(route.getRequestURI()).isFalse();
            assertThat(SecurityConfiguration.STAFF_ORDER_REVISE.matches(route)).as(route.getRequestURI()).isFalse();
        }
        for (String[] other : new String[][] {{"GET", CANCELLATION_REQUEST}, {"POST", CANCELLATION_REQUEST + "/"},
                {"PUT", CANCELLATION_REQUEST}, {"DELETE", CANCELLATION_REQUEST}, {"POST", ORDERS + "/cancellation-request"},
                {"GET", CANCELLATION_NOTE}, {"POST", CANCELLATION_NOTE + "/"}, {"PUT", CANCELLATION_NOTE},
                {"DELETE", CANCELLATION_NOTE}, {"POST", CANCELLATION_REQUEST + "/notes/1"}}) {
            var shape = new MockHttpServletRequest(other[0], other[1]);
            assertThat(SecurityConfiguration.STAFF_ORDER_CANCELLATION_REQUEST.matches(shape)
                    || SecurityConfiguration.STAFF_ORDER_CANCELLATION_NOTE.matches(shape))
                    .as(other[0] + " " + other[1]).isFalse();
        }
        // Ticket 45's command sits in its own matcher, not in the reads or the confirm.
        var regenerate = new MockHttpServletRequest("POST", DETAIL + "/guest-password");
        assertThat(SecurityConfiguration.STAFF_GUEST_PASSWORD.matches(regenerate)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(regenerate)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(regenerate)).isTrue();
        for (String path : new String[] {ORDERS, DETAIL, CONFIRM}) {
            assertThat(SecurityConfiguration.STAFF_GUEST_PASSWORD.matches(new MockHttpServletRequest("POST", path)))
                    .as(path).isFalse();
        }
    }

    // U-B6
    @Test
    void onlyModeratorAndAdminPassAndTheCommandsNeedNoCsrf() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            for (String[] route : new String[][] {{"GET", ORDERS}, {"GET", DETAIL}, {"POST", CONFIRM},
                    {"POST", APPROVE}, {"POST", REJECT}, {"POST", CANCEL},
                    {"POST", REVISE}, {"POST", CANCELLATION_REQUEST}, {"POST", CANCELLATION_NOTE}}) {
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
                        case "CUSTOMER", "DELIVERY_PERSON" -> 403;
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

    // U-B6, U-B7
    @Test
    void theCommandBodiesAreBoundedOnlyAfterAuthorization() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            String oversized = BODY + " ".repeat(16 * 1024 - BODY.length() + 1);
            for (String path : new String[] {CONFIRM, APPROVE, REJECT, CANCEL, REVISE, CANCELLATION_REQUEST,
                    CANCELLATION_NOTE}) {
                when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
                mvc.perform(json(request(HttpMethod.POST, path), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                mvc.perform(json(request(HttpMethod.POST, path), oversized))
                        .andExpect(status().isUnauthorized());
                when(users.authenticate("actor")).thenReturn(actor("MODERATOR"));
                mvc.perform(json(request(HttpMethod.POST, path), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
                mvc.perform(json(request(HttpMethod.POST, path), BODY + " ".repeat(16 * 1024 - BODY.length()))
                        .header("Authorization", "Bearer actor")).andExpect(status().isOk());
            }
        }
    }

    /** V1: other methods and path shapes never reach a handler, even with a valid staff token. */
    // U-B6
    @Test
    void otherMethodsAndPathShapesStayDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("ADMIN"));
            // Outside the matchers: deny-by-default answers 401 (reads) or 403 (CSRF on commands).
            for (String[] denied : new String[][] {{"GET", ORDERS + "/", "401"}, {"GET", DETAIL + "/", "401"},
                    {"GET", CONFIRM, "401"}, {"HEAD", DETAIL, "401"}, {"POST", CONFIRM + "/", "403"},
                    {"POST", DETAIL, "403"}, {"POST", ORDERS, "403"}, {"PUT", CONFIRM, "403"},
                    {"DELETE", DETAIL, "403"}, {"GET", APPROVE, "401"}, {"GET", REJECT, "401"},
                    {"POST", APPROVE + "/", "403"}, {"POST", REJECT + "/", "403"}, {"PUT", APPROVE, "403"},
                    {"DELETE", REJECT, "403"}, {"GET", CANCELLATION_REQUEST, "401"}, {"GET", CANCELLATION_NOTE, "401"},
                    {"POST", CANCELLATION_REQUEST + "/", "403"}, {"POST", CANCELLATION_NOTE + "/", "403"},
                    {"PUT", CANCELLATION_REQUEST, "403"}, {"DELETE", CANCELLATION_NOTE, "403"}}) {
                var call = request(HttpMethod.valueOf(denied[0]), denied[1]).header("Authorization", "Bearer actor");
                if (!denied[0].equals("GET") && !denied[0].equals("HEAD")) json(call, BODY);
                mvc.perform(call).andExpect(status().is(Integer.parseInt(denied[2])));
            }
            // The firewall refuses traversal, encoded slashes and encoded NUL before any matcher.
            for (String raw : new String[] {ORDERS + "/..", ORDERS + "/%2E%2E", ORDERS + "/a%2Fb", ORDERS + "/a%00",
                    DETAIL + "/..", DETAIL + "%2Fconfirm"}) {
                mvc.perform(request(HttpMethod.GET, URI.create(raw)).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest());
            }
            for (String raw : new String[] {ORDERS + "/a%2Fb/confirm", ORDERS + "/a%2Fb/approve",
                    ORDERS + "/a%2Fb/reject", DETAIL + "%2Fapprove", DETAIL + "/../" + DETAIL.substring(ORDERS.length() + 1)
                    + "/reject", DETAIL + "/approve%00", DETAIL + "/reject%2F"}) {
                mvc.perform(json(request(HttpMethod.POST, URI.create(raw)), BODY)
                        .header("Authorization", "Bearer actor")).andExpect(status().isBadRequest());
            }
        }
    }

    // U-B6 (Ticket 42 W8)
    @Test
    void theCollectionCommandsAreStaffOnlyBearerCommandsBoundedAfterAuthorization() throws Exception {
        for (String path : new String[] {COLLECTION, VOID}) {
            var command = new MockHttpServletRequest("POST", path);
            assertThat(SecurityConfiguration.STAFF_ORDER_COLLECTION.matches(command)).as(path).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(command)).as(path).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(command)).as(path).isTrue();
            assertThat(SecurityConfiguration.STAFF_ORDER_DISPATCH.matches(command)).as(path).isFalse();
            assertThat(SecurityConfiguration.DELIVERY_ORDER_OUTCOMES.matches(command)).as(path).isFalse();
            for (String[] other : new String[][] {{"GET", path}, {"PUT", path}, {"DELETE", path}, {"POST", path + "/"}}) {
                assertThat(SecurityConfiguration.STAFF_ORDER_COLLECTION.matches(
                        new MockHttpServletRequest(other[0], other[1]))).as(other[0] + " " + other[1]).isFalse();
            }
        }
        for (String path : new String[] {ORDERS + "/collection", DETAIL, COLLECTION + "/edit",
                "/api/delivery/orders/3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10/collection"}) {
            assertThat(SecurityConfiguration.STAFF_ORDER_COLLECTION.matches(new MockHttpServletRequest("POST", path)))
                    .as(path).isFalse();
        }
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("invalid")).thenThrow(new AuthenticationRequiredException());
            String oversized = BODY + " ".repeat(16 * 1024 - BODY.length() + 1);
            for (String path : new String[] {COLLECTION, VOID}) {
                for (String actor : new String[] {"ANONYMOUS", "INVALID", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR",
                        "ADMIN"}) {
                    var call = json(request(HttpMethod.POST, path), BODY);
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
                            .andExpect(header().doesNotExist("Set-Cookie"));
                    if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                    if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                    if (expected == 200) response.andExpect(jsonPath("$.accepted").value(true));
                }
                when(users.authenticate("actor")).thenReturn(actor("DELIVERY_PERSON"));
                mvc.perform(json(request(HttpMethod.POST, path), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                when(users.authenticate("actor")).thenReturn(actor("MODERATOR"));
                mvc.perform(json(request(HttpMethod.POST, path), oversized).header("Authorization", "Bearer actor"))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
                for (String[] denied : new String[][] {{"GET", path, "401"}, {"PUT", path, "403"},
                        {"DELETE", path, "403"}, {"POST", path + "/", "403"}}) {
                    var call = request(HttpMethod.valueOf(denied[0]), denied[1]).header("Authorization", "Bearer actor");
                    if (!denied[0].equals("GET")) json(call, BODY);
                    mvc.perform(call).andExpect(status().is(Integer.parseInt(denied[2])));
                }
            }
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String raw : new String[] {ORDERS + "/a%2Fb/collection", DETAIL + "%2Fcollection",
                    COLLECTION + "%2Fvoid", COLLECTION + "%00", VOID + "%2F",
                    DETAIL + "/../" + DETAIL.substring(ORDERS.length() + 1) + "/collection"}) {
                mvc.perform(json(request(HttpMethod.POST, URI.create(raw)), BODY)
                        .header("Authorization", "Bearer actor")).andExpect(status().isBadRequest());
            }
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
        @RequestMapping({ORDERS, ORDERS + "/", ORDERS + "/{id}", ORDERS + "/{id}/", ORDERS + "/{id}/confirm",
                ORDERS + "/{id}/confirm/", ORDERS + "/{id}/approve", ORDERS + "/{id}/approve/",
                ORDERS + "/{id}/reject", ORDERS + "/{id}/reject/", ORDERS + "/{id}/collection",
                ORDERS + "/{id}/collection/", ORDERS + "/{id}/collection/void", ORDERS + "/{id}/collection/void/",
                ORDERS + "/{id}/cancel", ORDERS + "/{id}/revise", ORDERS + "/{id}/cancellation-request",
                ORDERS + "/{id}/cancellation-request/notes"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
