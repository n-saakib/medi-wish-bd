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

/** Executes the production filter chain over a probe controller, without PostgreSQL. */
class CatalogSecurityTest {
    private record Route(HttpMethod method, String path, boolean pricing) {}
    private static final String ID = "6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14";
    private static final Route[] ROUTES = {
            new Route(HttpMethod.GET, "/api/staff/categories", false),
            new Route(HttpMethod.POST, "/api/staff/categories", false),
            new Route(HttpMethod.PUT, "/api/staff/categories/" + ID, false),
            new Route(HttpMethod.GET, "/api/staff/products", false),
            new Route(HttpMethod.GET, "/api/staff/products/" + ID, false),
            new Route(HttpMethod.POST, "/api/staff/products", false),
            new Route(HttpMethod.PUT, "/api/staff/products/" + ID, false),
            new Route(HttpMethod.PUT, "/api/staff/products/" + ID + "/pricing", true),
            new Route(HttpMethod.GET, "/api/staff/products/export?format=csv", false)};

    @Test
    void everyCatalogRouteUsesTheCurrentRoleBeforeAnyBodyHandling() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String actor : new String[]{"ANONYMOUS", "ADMIN", "MODERATOR", "CUSTOMER", "DELIVERY_PERSON"}) {
                if (!actor.equals("ANONYMOUS")) when(users.authenticate("actor")).thenReturn(actor(actor));
                for (Route route : ROUTES) {
                    boolean allowed = actor.equals("ADMIN") || actor.equals("MODERATOR") && !route.pricing();
                    int expected = actor.equals("ANONYMOUS") ? 401 : allowed ? 200 : 403;
                    var command = request(route.method(), route.path()).contentType("application/json").content("PRIVATE_BODY");
                    if (!actor.equals("ANONYMOUS")) command.header("Authorization", "Bearer actor");
                    var response = mvc.perform(command).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"));
                    if (expected == 401) response.andExpect(header().string("WWW-Authenticate", "Bearer"));
                    if (expected != 200) response.andExpect(jsonPath("$.code").value(actor.equals("ANONYMOUS")
                            ? "AUTHENTICATION_REQUIRED" : "ACCESS_DENIED"));
                }
            }
        }
    }

    @Test
    void moderatorPricingIsDeniedEvenForOversizedJsonButAnAdminGetsTheBoundedBodyError() throws Exception {
        try (var context = context()) {
            MockMvc mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            var route = ROUTES[7];
            when(users.authenticate("actor")).thenReturn(actor("MODERATOR"));
            mvc.perform(request(route.method(), route.path()).header("Authorization", "Bearer actor")
                            .contentType("application/json").content("x".repeat(17 * 1024)))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            for (Route command : ROUTES) {
                if (command.method() == HttpMethod.GET) continue;
                mvc.perform(request(command.method(), command.path()).header("Authorization", "Bearer actor")
                                .contentType("application/json").content("x".repeat(17 * 1024)))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                        .andExpect(header().string("Cache-Control", "no-store"));
            }
        }
    }

    @Test
    void frontendPreflightAllowsPutWithoutABearerOrCsrfToken() throws Exception {
        try (var context = context()) {
            mvc(context).perform(options("/api/staff/products/" + ID + "/pricing")
                            .header("Origin", "http://127.0.0.1:3000")
                            .header("Access-Control-Request-Method", "PUT")
                            .header("Access-Control-Request-Headers", "authorization,content-type"))
                    .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", "http://127.0.0.1:3000"));
        }
    }

    @Test
    void publicCatalogReadsIgnoreBearerHeadersAndOtherMethodsStayDenied() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            for (String path : new String[]{"/api/categories", "/api/categories/" + ID + "/products",
                    "/api/products/" + ID, "/api/discounted-products", "/api/most-sold-products"}) {
                for (String bearer : new String[]{"", "Bearer invalid"}) {
                    var command = request(HttpMethod.GET, path);
                    if (!bearer.isEmpty()) command.header("Authorization", bearer);
                    mvc.perform(command).andExpect(status().isOk())
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andExpect(header().exists("X-Request-ID"));
                }
                mvc.perform(request(HttpMethod.POST, path)).andExpect(status().isForbidden());
            }
        }
    }

    @Test
    void publicSearchMatcherMatchesOnlyPostOnTheExactRouteAndNoBearerRoute() {
        var search = new MockHttpServletRequest("POST", "/api/products/search");
        assertThat(SecurityConfiguration.PUBLIC_PRODUCT_SEARCH.matches(search)).isTrue();
        for (String method : new String[]{"GET", "PUT", "DELETE", "PATCH", "HEAD"}) {
            assertThat(SecurityConfiguration.PUBLIC_PRODUCT_SEARCH.matches(
                    new MockHttpServletRequest(method, "/api/products/search"))).as(method).isFalse();
        }
        for (String path : new String[]{"/api/products/search/x", "/api/products/abc", "/api/products",
                "/api/products/" + ID, "/api/staff/products/search"}) {
            assertThat(SecurityConfiguration.PUBLIC_PRODUCT_SEARCH.matches(new MockHttpServletRequest("POST", path)))
                    .as(path).isFalse();
        }
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(search)).isFalse();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(search)).isFalse();
        assertThat(SecurityConfiguration.CREDENTIAL_ROUTES.matches(search)).isFalse();
        // The existing public matchers are unchanged: they still cover only their GET/HEAD reads.
        assertThat(SecurityConfiguration.PUBLIC_CATALOG_READS.matches(search)).isFalse();
        assertThat(SecurityConfiguration.PUBLIC_CATALOG_READS.matches(
                new MockHttpServletRequest("GET", "/api/products/search"))).isTrue();
        assertThat(SecurityConfiguration.PUBLIC_PRODUCT_PRICE.matches(
                new MockHttpServletRequest("GET", "/api/products/" + ID + "/price"))).isTrue();
        assertThat(SecurityConfiguration.PUBLIC_PRODUCT_IMAGES.matches(search)).isFalse();
    }

    @Test
    void catalogVersionIsAnonymousOnExactlyItsOwnGetRoute() throws Exception {
        var version = new MockHttpServletRequest("GET", "/api/catalog/version");
        assertThat(SecurityConfiguration.PUBLIC_CATALOG_VERSION.matches(version)).isTrue();
        for (String method : new String[]{"POST", "PUT", "DELETE", "PATCH"}) {
            assertThat(SecurityConfiguration.PUBLIC_CATALOG_VERSION.matches(
                    new MockHttpServletRequest(method, "/api/catalog/version"))).as(method).isFalse();
        }
        for (String path : new String[]{"/api/catalog", "/api/catalog/", "/api/catalog/other",
                "/api/catalog/version/x", "/api/staff/catalog/version"}) {
            assertThat(SecurityConfiguration.PUBLIC_CATALOG_VERSION.matches(new MockHttpServletRequest("GET", path)))
                    .as(path).isFalse();
        }
        // The always-fresh version and the cacheable catalog reads stay separate classes.
        assertThat(SecurityConfiguration.PUBLIC_CATALOG_READS.matches(version)).isFalse();
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(version)).isFalse();
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            for (String bearer : new String[]{"", "Bearer invalid", "Bearer actor"}) {
                var command = request(HttpMethod.GET, "/api/catalog/version");
                if (!bearer.isEmpty()) command.header("Authorization", bearer);
                mvc.perform(command).andExpect(status().isOk())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(header().doesNotExist("Set-Cookie"))
                        .andExpect(header().doesNotExist("WWW-Authenticate"));
            }
            org.mockito.Mockito.verifyNoInteractions(users);
            for (var method : new HttpMethod[]{HttpMethod.POST, HttpMethod.PUT, HttpMethod.DELETE})
                mvc.perform(request(method, "/api/catalog/version")).andExpect(status().isForbidden());
            for (String path : new String[]{"/api/catalog/other", "/api/catalog/version/x"})
                mvc.perform(request(HttpMethod.GET, path)).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void publicSearchIsAnonymousWithoutCsrfIgnoresBearerHeadersAndBoundsTheBody() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String bearer : new String[]{"", "Bearer invalid", "Bearer actor"}) {
                var command = request(HttpMethod.POST, "/api/products/search").contentType("application/json")
                        .content("{\"q\":\"synthetic\"}");
                if (!bearer.isEmpty()) command.header("Authorization", bearer);
                mvc.perform(command).andExpect(status().isOk())
                        .andExpect(jsonPath("$.accepted").value(true))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(header().doesNotExist("Set-Cookie"))
                        .andExpect(header().doesNotExist("WWW-Authenticate"));
            }
            org.mockito.Mockito.verifyNoInteractions(users);
            mvc.perform(request(HttpMethod.POST, "/api/products/search").contentType("application/json")
                            .content("{\"q\":\"" + "x".repeat(17 * 1024) + "\"}"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                    .andExpect(header().string("Cache-Control", "no-store"));
            for (var method : new HttpMethod[]{HttpMethod.PUT, HttpMethod.DELETE, HttpMethod.PATCH})
                mvc.perform(request(method, "/api/products/search").contentType("application/json")
                                .content("{\"q\":\"synthetic\"}"))
                        .andExpect(status().is4xxClientError());
        }
    }

    @Test
    void publicCartQuoteMatcherMatchesOnlyPostOnTheExactRouteAndNoBearerRoute() {
        var quote = new MockHttpServletRequest("POST", "/api/cart/quote");
        assertThat(SecurityConfiguration.PUBLIC_CART_QUOTE.matches(quote)).isTrue();
        for (String method : new String[]{"GET", "PUT", "DELETE", "PATCH", "HEAD"}) {
            assertThat(SecurityConfiguration.PUBLIC_CART_QUOTE.matches(
                    new MockHttpServletRequest(method, "/api/cart/quote"))).as(method).isFalse();
        }
        for (String path : new String[]{"/api/cart/quote/x", "/api/cart", "/api/cart/" + ID, "/api/carts/quote",
                "/api/user/cart/quote"}) {
            assertThat(SecurityConfiguration.PUBLIC_CART_QUOTE.matches(new MockHttpServletRequest("POST", path)))
                    .as(path).isFalse();
        }
        assertThat(SecurityConfiguration.PROTECTED_ROUTES.matches(quote)).isFalse();
        assertThat(SecurityConfiguration.BEARER_COMMAND_ROUTES.matches(quote)).isFalse();
        assertThat(SecurityConfiguration.CREDENTIAL_ROUTES.matches(quote)).isFalse();
        assertThat(SecurityConfiguration.PUBLIC_PRODUCT_SEARCH.matches(quote)).isFalse();
        assertThat(SecurityConfiguration.PUBLIC_CATALOG_READS.matches(quote)).isFalse();
    }

    @Test
    void publicCartQuoteIsAnonymousWithoutCsrfIgnoresBearerHeadersBoundsTheBodyAndRefusesOtherMethods()
            throws Exception {
        try (var context = context()) {
            var mvc = mvc(context);
            var users = context.getBean(CurrentUserAuthentication.class);
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String bearer : new String[]{"", "Bearer invalid", "Bearer actor"}) {
                var command = request(HttpMethod.POST, "/api/cart/quote").contentType("application/json")
                        .content("{\"lines\":[]}");
                if (!bearer.isEmpty()) command.header("Authorization", bearer);
                mvc.perform(command).andExpect(status().isOk())
                        .andExpect(jsonPath("$.accepted").value(true))
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(header().doesNotExist("Set-Cookie"))
                        .andExpect(header().doesNotExist("WWW-Authenticate"));
            }
            org.mockito.Mockito.verifyNoInteractions(users);
            mvc.perform(request(HttpMethod.POST, "/api/cart/quote").contentType("application/json")
                            .content("{\"lines\":[]" + " ".repeat(17 * 1024) + "}"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                    .andExpect(header().string("Cache-Control", "no-store"));
            // E4: GET/HEAD fall to deny-by-default; PUT/DELETE/PATCH meet the CSRF filter first.
            for (var method : new HttpMethod[]{HttpMethod.GET, HttpMethod.HEAD})
                mvc.perform(request(method, "/api/cart/quote")).andExpect(status().isUnauthorized())
                        .andExpect(header().string("WWW-Authenticate", "Bearer"));
            mvc.perform(request(HttpMethod.GET, "/api/cart/quote"))
                    .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
            for (var method : new HttpMethod[]{HttpMethod.PUT, HttpMethod.DELETE, HttpMethod.PATCH})
                mvc.perform(request(method, "/api/cart/quote").contentType("application/json")
                                .content("{\"lines\":[]}"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                        .andExpect(header().doesNotExist("WWW-Authenticate"));
            org.mockito.Mockito.verifyNoInteractions(users);
        }
    }

    @Test
    void imageRoutesAuthorizeEveryActorBeforeReadingBodiesAndOnlyPublicGetHeadAreAllowed() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context); var users = context.getBean(CurrentUserAuthentication.class);
            Route[] images = {
                    new Route(HttpMethod.GET, "/api/staff/products/" + ID + "/images", false),
                    new Route(HttpMethod.POST, "/api/staff/products/" + ID + "/images", false),
                    new Route(HttpMethod.PUT, "/api/staff/products/" + ID + "/images/" + ID, false),
                    new Route(HttpMethod.PUT, "/api/staff/products/" + ID + "/image-order", false),
                    new Route(HttpMethod.DELETE, "/api/staff/products/" + ID + "/images/" + ID, false)};
            for (String actor : new String[]{"ANONYMOUS", "ADMIN", "MODERATOR", "CUSTOMER", "DELIVERY_PERSON"}) {
                if (!actor.equals("ANONYMOUS")) when(users.authenticate("actor")).thenReturn(actor(actor));
                for (Route route : images) {
                    var command = request(route.method(), route.path()).contentType("application/json").content("PRIVATE_BODY");
                    if (!actor.equals("ANONYMOUS")) command.header("Authorization", "Bearer actor");
                    int expected = actor.equals("ANONYMOUS") ? 401 : actor.equals("ADMIN") || actor.equals("MODERATOR") ? 200 : 403;
                    mvc.perform(command).andExpect(status().is(expected)).andExpect(header().string("Cache-Control", "no-store"));
                }
            }
            for (var method : new HttpMethod[]{HttpMethod.GET, HttpMethod.HEAD})
                mvc.perform(request(method, "/api/public/product-images/" + ID + ".png")).andExpect(status().isOk());
            for (var method : new HttpMethod[]{HttpMethod.POST, HttpMethod.PUT, HttpMethod.DELETE})
                mvc.perform(request(method, "/api/public/product-images/" + ID + ".png"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                        .andExpect(header().string("Cache-Control", "no-store"));
            for (var method : new HttpMethod[]{HttpMethod.POST, HttpMethod.PUT, HttpMethod.DELETE})
                mvc.perform(request(method, "/api/public/product-images/" + ID + ".png")
                                .cookie(new jakarta.servlet.http.Cookie("XSRF-TOKEN", "synthetic-csrf"))
                                .header("X-XSRF-TOKEN", "synthetic-csrf"))
                        .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            mvc.perform(request(HttpMethod.DELETE, "/api/staff/products/" + ID).header("Authorization", "Bearer actor"))
                    .andExpect(status().isForbidden());
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            mvc.perform(request(HttpMethod.POST, images[1].path()).header("Authorization", "Bearer actor")
                            .contentType("multipart/form-data; boundary=b").content("x".repeat(17 * 1024)))
                    .andExpect(status().isOk());
            for (Route route : new Route[]{images[2], images[3]})
                mvc.perform(request(route.method(), route.path()).header("Authorization", "Bearer actor")
                                .contentType("application/json").content("x".repeat(17 * 1024)))
                        .andExpect(status().isBadRequest());
        }
    }

    @Test
    void importRoutesAuthorizeEveryActorBeforeReadingTheMultipartBody() throws Exception {
        try (var context = context()) {
            var mvc = mvc(context); var users = context.getBean(CurrentUserAuthentication.class);
            String[] imports = {"/api/staff/catalog-imports/preview", "/api/staff/catalog-imports"};
            for (String actor : new String[]{"ANONYMOUS", "ADMIN", "MODERATOR", "CUSTOMER", "DELIVERY_PERSON"}) {
                if (!actor.equals("ANONYMOUS")) when(users.authenticate("actor")).thenReturn(actor(actor));
                for (String path : imports) {
                    var command = request(HttpMethod.POST, path).contentType("multipart/form-data; boundary=b").content("PRIVATE_BODY");
                    if (!actor.equals("ANONYMOUS")) command.header("Authorization", "Bearer actor");
                    int expected = actor.equals("ANONYMOUS") ? 401 : actor.equals("ADMIN") || actor.equals("MODERATOR") ? 200 : 403;
                    var response = mvc.perform(command).andExpect(status().is(expected))
                            .andExpect(header().string("Cache-Control", "no-store")).andExpect(header().exists("X-Request-ID"));
                    if (expected == 401) response.andExpect(header().string("WWW-Authenticate", "Bearer"));
                    if (expected != 200) response.andExpect(jsonPath("$.code").value(actor.equals("ANONYMOUS")
                            ? "AUTHENTICATION_REQUIRED" : "ACCESS_DENIED"));
                }
            }
            // Multipart bodies are not held to the 16 KiB JSON limit; other methods and deeper paths stay denied.
            when(users.authenticate("actor")).thenReturn(actor("ADMIN"));
            for (String path : imports) {
                mvc.perform(request(HttpMethod.POST, path).header("Authorization", "Bearer actor")
                                .contentType("multipart/form-data; boundary=b").content("x".repeat(17 * 1024)))
                        .andExpect(status().isOk());
                // GET is not a protected route, so the bearer is never read and the request stays anonymous.
                mvc.perform(request(HttpMethod.GET, path).header("Authorization", "Bearer actor")).andExpect(status().isUnauthorized());
                mvc.perform(options(path).header("Origin", "http://127.0.0.1:3000")
                                .header("Access-Control-Request-Method", "POST")
                                .header("Access-Control-Request-Headers", "authorization"))
                        .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", "http://127.0.0.1:3000"));
            }
            mvc.perform(request(HttpMethod.POST, "/api/staff/catalog-imports/preview/x").header("Authorization", "Bearer actor"))
                    .andExpect(status().isForbidden());
        }
    }

    private static CurrentUser actor(String actor) {
        UserRole role = UserRole.valueOf(actor);
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("catalog.actor", "01700000000", null, role),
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
        @RequestMapping({"/api/staff/categories", "/api/staff/categories/{id}", "/api/staff/products",
                "/api/staff/products/{id}", "/api/staff/products/{id}/pricing", "/api/staff/products/{id}/images",
                "/api/staff/products/{id}/images/{imageId}", "/api/staff/products/{id}/image-order", "/api/public/product-images/{fileName}",
                "/api/categories", "/api/categories/{id}/products", "/api/products/{id}", "/api/discounted-products",
                "/api/most-sold-products", "/api/staff/catalog-imports/preview", "/api/staff/catalog-imports", "/api/catalog/version",
                "/api/catalog/other", "/api/catalog/version/x"})
        Map<String, Boolean> accepted() { return Map.of("accepted", true); }

        @RequestMapping("/api/products/search")
        Map<String, Boolean> searched() { return Map.of("accepted", true); }

        @RequestMapping("/api/cart/quote")
        Map<String, Boolean> quoted() { return Map.of("accepted", true); }
    }
}
