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

/** Ticket 26 U-N21: the staff notification status route through the production filter chain, without PostgreSQL. */
class NotificationStatusSecurityTest {
    private static final String STATUS = "/api/staff/orders/notification-status";
    private static final String BODY = "{\"trackingNumber\":\"MW-7K2D-9QXA\"}";

    // U-N21
    @Test
    void theRouteSitsInItsMatchers() {
        var route = new MockHttpServletRequest("POST", STATUS);
        assertThat(SecurityConfiguration.STAFF_ORDER_NOTIFICATION_STATUS.matches(route)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(route)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(route)).isTrue();
        assertThat(SecurityConfiguration.STAFF_ORDER_NOTIFICATION_STATUS.matches(new MockHttpServletRequest("GET", STATUS)))
                .isFalse();
    }

    @Test
    void onlyModeratorAndAdminReadWithoutCsrfAndAnonymousIsRefused() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String actor : new String[] {"ANONYMOUS", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"}) {
                var read = json(request(HttpMethod.POST, STATUS), BODY);
                if (!actor.equals("ANONYMOUS")) {
                    when(users.authenticate("actor")).thenReturn(actor(actor));
                    read.header("Authorization", "Bearer actor");
                }
                int expected = switch (actor) {
                    case "ANONYMOUS" -> 401;
                    case "CUSTOMER", "DELIVERY_PERSON" -> 403;
                    default -> 200;
                };
                var response = mvc.perform(read).andExpect(status().is(expected))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(header().doesNotExist("Set-Cookie"));
                if (expected == 401) response.andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                if (expected == 403) response.andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                if (expected == 200) response.andExpect(jsonPath("$.events").isArray());
            }
        }
    }

    @Test
    void anOversizedBodyIsRefusedBeforeAuthentication() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            mvc.perform(json(request(HttpMethod.POST, STATUS), " ".repeat(16 * 1024 + 1)))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
            verifyNoInteractions(users);
            when(users.authenticate("actor")).thenReturn(actor("MODERATOR"));
            mvc.perform(json(request(HttpMethod.POST, STATUS), BODY + " ".repeat(16 * 1024 - BODY.length()))
                    .header("Authorization", "Bearer actor")).andExpect(status().isOk());
        }
    }

    @Test
    void otherMethodsAreDenied() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            mvc.perform(request(HttpMethod.GET, STATUS)).andExpect(status().isUnauthorized());
            // Ticket 34 V3: the path now matches the staff Order detail read GET /api/staff/orders/{orderId}, so a
            // staff token passes authorization and reaches MVC (the real handler answers 404, StaffOrderIT).
            int staffRead = mvc.perform(request(HttpMethod.GET, STATUS).header("Authorization", "Bearer actor"))
                    .andReturn().getResponse().getStatus();
            assertThat(staffRead).isNotIn(401, 403);
            for (HttpMethod method : new HttpMethod[] {HttpMethod.PUT, HttpMethod.DELETE, HttpMethod.PATCH}) {
                mvc.perform(json(request(method, STATUS), BODY).header("Authorization", "Bearer actor"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            }
        }
    }

    @Test
    void aNonJsonBodyIsUnsupported() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            when(context.getBean(CurrentUserAuthentication.class).authenticate("actor")).thenReturn(actor("MODERATOR"));
            mvc.perform(request(HttpMethod.POST, STATUS).contentType("text/plain").content(BODY)
                    .header("Authorization", "Bearer actor")).andExpect(status().isUnsupportedMediaType());
        }
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType("application/json").content(body);
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("status.actor", "01700000000", null,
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
        @Bean ApiExceptionHandler apiExceptionHandler(ApiErrors errors) { return new ApiExceptionHandler(errors); }
    }

    @RestController
    static class ProbeController {
        @RequestMapping(value = STATUS, consumes = "application/json")
        Map<String, Object> accepted() { return Map.of("events", java.util.List.of()); }
    }
}
