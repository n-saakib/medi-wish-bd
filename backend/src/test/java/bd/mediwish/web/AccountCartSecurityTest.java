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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Ticket 24 U-B28 and U-B29: the account cart routes through the production filter chain, without PostgreSQL. */
class AccountCartSecurityTest {
    private record Route(HttpMethod method, String path) {}
    private static final String ID = "6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14";
    private static final String CART = "/api/user/me/cart";
    private static final Route READ = new Route(HttpMethod.GET, CART);
    private static final Route[] COMMANDS = {
            new Route(HttpMethod.PUT, CART + "/lines/" + ID),
            new Route(HttpMethod.DELETE, CART + "/lines/" + ID),
            new Route(HttpMethod.POST, CART + "/merges"),
            new Route(HttpMethod.PUT, CART + "/seen-prices")};

    // U-B28
    @Test
    void theFiveRoutesAreProtectedTheFourCommandsNeedNoCsrfAndNoneIsTheGuestQuote() {
        var read = new MockHttpServletRequest(READ.method().name(), READ.path());
        assertThat(SecurityConfiguration.USER_CART_READ.matches(read)).isTrue();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(read)).isTrue();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(read)).isFalse();
        assertThat(SecurityConfiguration.PUBLIC_CART_QUOTE.matches(read)).isFalse();
        for (Route route : COMMANDS) {
            var command = new MockHttpServletRequest(route.method().name(), route.path());
            assertThat(SecurityConfiguration.USER_CART_COMMANDS.matches(command)).as(route.toString()).isTrue();
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(command)).as(route.toString()).isTrue();
            assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(command)).as(route.toString()).isTrue();
            assertThat(SecurityConfiguration.PUBLIC_CART_QUOTE.matches(command)).as(route.toString()).isFalse();
        }
        var quote = new MockHttpServletRequest("POST", "/api/cart/quote");
        assertThat(SecurityConfiguration.USER_CART_READ.matches(quote)).isFalse();
        assertThat(SecurityConfiguration.USER_CART_COMMANDS.matches(quote)).isFalse();
        for (String[] unlisted : new String[][]{{"POST", CART}, {"PUT", CART}, {"DELETE", CART}, {"PATCH", CART},
                {"GET", CART + "/lines/" + ID}, {"POST", CART + "/lines/" + ID}, {"PATCH", CART + "/lines/" + ID},
                {"PUT", CART + "/lines"}, {"GET", CART + "/merges"}, {"PUT", CART + "/merges"},
                {"GET", CART + "/seen-prices"}, {"POST", CART + "/seen-prices"}, {"PUT", CART + "/lines/" + ID + "/x"},
                {"GET", CART + "/other"}}) {
            var request = new MockHttpServletRequest(unlisted[0], unlisted[1]);
            assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(request)).as(String.join(" ", unlisted)).isFalse();
        }
    }

    // U-B29
    @Test
    void anonymousIsRefusedAndEachRolePassesWithoutCsrfOrCookies() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String actor : new String[]{"ANONYMOUS", "CUSTOMER", "DELIVERY_PERSON", "MODERATOR", "ADMIN"}) {
                if (!actor.equals("ANONYMOUS")) when(users.authenticate("actor")).thenReturn(actor(actor));
                for (Route route : routes()) {
                    var command = request(route.method(), route.path()).contentType("application/json")
                            .content("{\"quantity\":1}");
                    if (!actor.equals("ANONYMOUS")) command.header("Authorization", "Bearer actor");
                    int expected = actor.equals("ANONYMOUS") ? 401 : 200;
                    var response = mvc.perform(command).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"))
                            .andExpect(header().doesNotExist("Set-Cookie"));
                    if (expected == 401) response.andExpect(header().string("WWW-Authenticate", "Bearer"))
                            .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                }
            }
            when(users.authenticate("invalid")).thenThrow(new bd.mediwish.auth.AuthenticationRequiredException());
            for (Route route : routes()) {
                mvc.perform(request(route.method(), route.path()).header("Authorization", "Bearer invalid"))
                        .andExpect(status().isUnauthorized());
            }
        }
    }

    @Test
    void commandBodiesAreBoundedAtSixteenKibibytes() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor("CUSTOMER"));
            for (Route route : new Route[]{COMMANDS[0], COMMANDS[2]}) {
                mvc.perform(request(route.method(), route.path()).header("Authorization", "Bearer actor")
                                .contentType("application/json").content(" ".repeat(16 * 1024)))
                        .andExpect(status().isOk());
                mvc.perform(request(route.method(), route.path()).header("Authorization", "Bearer actor")
                                .contentType("application/json").content(" ".repeat(16 * 1024 + 1)))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                        .andExpect(header().string("Cache-Control", "no-store"));
                mvc.perform(request(route.method(), route.path()).header("Authorization", "Bearer actor")
                                .contentType("application/json").content("x".repeat(17 * 1024)))
                        .andExpect(status().isBadRequest());
            }
        }
    }

    /** The recorded deny-by-default answers: unlisted reads 401 (anonymous), unlisted writes 403 (CSRF). */
    @Test
    void unlistedMethodsAndPathsUnderTheCartKeepTheDenyByDefaultAnswers() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String path : new String[]{CART + "/lines/" + ID, CART + "/merges", CART + "/seen-prices",
                    CART + "/other"}) {
                for (String bearer : new String[]{"", "Bearer actor"}) {
                    var command = request(HttpMethod.GET, path);
                    if (!bearer.isEmpty()) command.header("Authorization", bearer);
                    mvc.perform(command).andExpect(status().isUnauthorized())
                            .andExpect(header().string("WWW-Authenticate", "Bearer"))
                            .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
                }
            }
            String[][] writes = {{"POST", CART}, {"PUT", CART}, {"DELETE", CART}, {"PATCH", CART},
                    {"POST", CART + "/lines/" + ID}, {"PATCH", CART + "/lines/" + ID}, {"PUT", CART + "/merges"},
                    {"POST", CART + "/seen-prices"}, {"PUT", CART + "/lines"}};
            for (String[] write : writes) {
                for (String bearer : new String[]{"", "Bearer actor"}) {
                    var command = request(HttpMethod.valueOf(write[0]), write[1]).contentType("application/json")
                            .content("{}");
                    if (!bearer.isEmpty()) command.header("Authorization", bearer);
                    mvc.perform(command).andExpect(status().isForbidden())
                            .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                }
            }
            org.mockito.Mockito.verifyNoInteractions(users);
        }
    }

    @Test
    void theFrontendPreflightForPutAndDeleteIsAllowed() throws Exception {
        try (var context = context()) {
            for (String method : new String[]{"PUT", "DELETE"}) {
                mvc(context).perform(options(CART + "/lines/" + ID).header("Origin", "http://127.0.0.1:3000")
                                .header("Access-Control-Request-Method", method)
                                .header("Access-Control-Request-Headers", "authorization,content-type"))
                        .andExpect(status().isOk())
                        .andExpect(header().string("Access-Control-Allow-Origin", "http://127.0.0.1:3000"));
            }
        }
    }

    private static Route[] routes() {
        var all = new Route[COMMANDS.length + 1];
        all[0] = READ;
        System.arraycopy(COMMANDS, 0, all, 1, COMMANDS.length);
        return all;
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("cart.actor", "01700000000", null, role),
                Set.of(role), Set.of("ROLE_" + role));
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
        @RequestMapping({"/api/user/me/cart", "/api/user/me/cart/lines", "/api/user/me/cart/lines/{id}",
                "/api/user/me/cart/merges", "/api/user/me/cart/seen-prices", "/api/user/me/cart/other"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }
    }
}
