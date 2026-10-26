package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.CurrentUserAuthentication;
import bd.mediwish.auth.StaffAccessPolicy;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.access.hierarchicalroles.RoleHierarchy;
import org.springframework.security.access.hierarchicalroles.RoleHierarchyImpl;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.logout.LogoutFilter;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.List;

@Configuration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class SecurityConfiguration {
    private static final List<String> LOCAL_PROFILES = List.of("local", "test");
    private static final List<String> LOCAL_ALLOWED_ORIGINS =
            List.of("http://127.0.0.1:3000", "http://localhost:3000");
    private static final RequestMatcher USER_PROFILE = route(HttpMethod.GET, "/api/user/me");
    static final RequestMatcher USER_PROFILE_READ = route(HttpMethod.GET, "/api/user/me/profile");
    static final RequestMatcher USER_PROFILE_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.PUT, "/api/user/me/profile"),
            route(HttpMethod.POST, "/api/user/me/mobile-change"),
            route(HttpMethod.DELETE, "/api/user/me/mobile-change"));
    static final RequestMatcher USER_EMAIL_VERIFICATION_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/user/me/email-verification"),
            route(HttpMethod.POST, "/api/user/me/email-verification/confirm"));
    static final RequestMatcher USER_ADDRESSES_READ = route(HttpMethod.GET, "/api/user/me/addresses");
    static final RequestMatcher USER_ADDRESS_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/user/me/addresses"),
            route(HttpMethod.PUT, "/api/user/me/addresses/*"),
            route(HttpMethod.DELETE, "/api/user/me/addresses/*"));
    private static final RequestMatcher STAFF_PROFILE = route(HttpMethod.GET, "/api/staff/me");
    private static final RequestMatcher MFA_ENROLLMENT_ROUTES = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/auth/mfa/enrollment"),
            route(HttpMethod.POST, "/api/auth/mfa/enrollment/verify"));
    private static final RequestMatcher MFA_CHALLENGE_ROUTE = route(HttpMethod.POST, "/api/auth/mfa/verify");
    private static final RequestMatcher MFA_RECOVERY_ROUTE = route(HttpMethod.POST, "/api/auth/mfa/recovery");
    private static final RequestMatcher MFA_BACKUP_CODES_ROUTE = route(HttpMethod.POST, "/api/auth/mfa/backup-codes");
    /**
     * Staff authenticator routes: Bearer-only, so CSRF-exempt (a cross-site page cannot send the in-memory token),
     * and body-limited like sign-in.
     */
    static final RequestMatcher MFA_ROUTES = new OrRequestMatcher(
            MFA_ENROLLMENT_ROUTES, MFA_CHALLENGE_ROUTE, MFA_RECOVERY_ROUTE, MFA_BACKUP_CODES_ROUTE);
    static final RequestMatcher STAFF_CATALOG_READS = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/staff/categories"),
            route(HttpMethod.GET, "/api/staff/products"),
            route(HttpMethod.GET, "/api/staff/products/*"));
    static final RequestMatcher STAFF_CATALOG_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/categories"),
            route(HttpMethod.PUT, "/api/staff/categories/*"),
            route(HttpMethod.POST, "/api/staff/products"),
            route(HttpMethod.PUT, "/api/staff/products/*"));
    static final RequestMatcher STAFF_DISCOUNT_READS = route(HttpMethod.GET, "/api/staff/discounts");
    static final RequestMatcher STAFF_DISCOUNT_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/discounts"),
            route(HttpMethod.PUT, "/api/staff/discounts/*"),
            route(HttpMethod.POST, "/api/staff/discounts/*/end"));
    static final RequestMatcher PUBLIC_PRODUCT_PRICE = route(HttpMethod.GET, "/api/products/*/price");
    static final RequestMatcher PUBLIC_CATALOG_READS = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/categories"),
            route(HttpMethod.GET, "/api/categories/*/products"),
            route(HttpMethod.GET, "/api/products/*"));
    static final RequestMatcher STAFF_PRICING = route(HttpMethod.PUT, "/api/staff/products/*/pricing");
    static final RequestMatcher STAFF_PRODUCT_IMAGE_READS = route(HttpMethod.GET, "/api/staff/products/*/images");
    static final RequestMatcher STAFF_PRODUCT_IMAGE_JSON = new OrRequestMatcher(
            route(HttpMethod.PUT, "/api/staff/products/*/images/*"), route(HttpMethod.PUT, "/api/staff/products/*/image-order"));
    static final RequestMatcher STAFF_PRODUCT_IMAGE_COMMANDS = new OrRequestMatcher(STAFF_PRODUCT_IMAGE_JSON,
            route(HttpMethod.POST, "/api/staff/products/*/images"), route(HttpMethod.DELETE, "/api/staff/products/*/images/*"));
    static final RequestMatcher PUBLIC_PRODUCT_IMAGES = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/public/product-images/*"), route(HttpMethod.HEAD, "/api/public/product-images/*"));
    static final RequestMatcher ADMIN_USER_SEARCH = route(HttpMethod.POST, "/api/admin/users/search");
    static final RequestMatcher ADMIN_USER_DETAIL = route(HttpMethod.GET, "/api/admin/users/*");
    static final RequestMatcher ADMIN_ROLE_CHANGE = route(HttpMethod.PUT, "/api/admin/users/*/roles");
    static final RequestMatcher ADMIN_PROFILE_SEARCH = route(HttpMethod.POST, "/api/admin/users/profile-search");
    static final RequestMatcher ADMIN_PROFILE_DETAIL = route(HttpMethod.GET, "/api/admin/users/*/profile");
    /** Bearer-only commands need no CSRF cookie; their JSON bodies stay bounded. */
    static final RequestMatcher BEARER_COMMAND_ROUTES = new OrRequestMatcher(ADMIN_USER_SEARCH, ADMIN_ROLE_CHANGE, ADMIN_PROFILE_SEARCH,
            USER_PROFILE_COMMANDS, USER_EMAIL_VERIFICATION_COMMANDS, USER_ADDRESS_COMMANDS, STAFF_CATALOG_COMMANDS, STAFF_PRICING, STAFF_PRODUCT_IMAGE_COMMANDS, STAFF_DISCOUNT_COMMANDS);
    /** Every route that needs a Bearer access token; the filter and the authorization rules share it. */
    static final RequestMatcher PROTECTED_ROUTES = new OrRequestMatcher(USER_PROFILE, USER_PROFILE_READ,
            USER_PROFILE_COMMANDS, USER_EMAIL_VERIFICATION_COMMANDS, USER_ADDRESSES_READ, USER_ADDRESS_COMMANDS, STAFF_PROFILE, MFA_ROUTES, ADMIN_USER_SEARCH, ADMIN_USER_DETAIL, ADMIN_ROLE_CHANGE, ADMIN_PROFILE_SEARCH, ADMIN_PROFILE_DETAIL,
            STAFF_CATALOG_READS, STAFF_CATALOG_COMMANDS, STAFF_PRICING, STAFF_PRODUCT_IMAGE_READS, STAFF_PRODUCT_IMAGE_COMMANDS, STAFF_DISCOUNT_READS, STAFF_DISCOUNT_COMMANDS);
    /** Registration, sign-in and password-reset routes: public, exempt from CSRF (no session exists yet) and body-limited. */
    static final RequestMatcher CREDENTIAL_ROUTES = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/auth/register"),
            route(HttpMethod.POST, "/api/auth/login"),
            route(HttpMethod.POST, "/api/auth/password-reset/request"),
            route(HttpMethod.POST, "/api/auth/password-reset/confirm"));

    private final boolean localProfile;
    private final boolean secureCookies;

    SecurityConfiguration(Environment environment, AuthProperties properties) {
        String[] profiles = environment.getActiveProfiles();
        localProfile = profiles.length > 0 && LOCAL_PROFILES.containsAll(List.of(profiles));
        secureCookies = properties.cookie().secure();
        if (!secureCookies && !localProfile) {
            throw new IllegalStateException("hosted auth cookies must be Secure");
        }
    }

    @Bean
    static RoleHierarchy roleHierarchy() {
        return RoleHierarchyImpl.withDefaultRolePrefix().role("ADMIN").implies("MODERATOR")
                .role("MODERATOR").implies("DELIVERY_PERSON").role("DELIVERY_PERSON").implies("CUSTOMER").build();
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(@Value("${app.cors.allowed-origins:}") String allowedOrigins) {
        List<String> origins = Arrays.stream(allowedOrigins.split(","))
                .map(String::trim).filter(origin -> !origin.isEmpty()).toList();
        if (origins.isEmpty() && localProfile) origins = LOCAL_ALLOWED_ORIGINS;
        if (origins.isEmpty()) throw new IllegalStateException("hosted CORS origins must be explicitly configured");
        if (origins.contains("*")) throw new IllegalStateException("credentialed CORS requires explicit origins");
        var configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(origins);
        configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "HEAD", "OPTIONS"));
        configuration.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-XSRF-TOKEN"));
        configuration.setAllowCredentials(true);
        configuration.setMaxAge(3600L);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, ApiErrors errors, CurrentUserAuthentication currentUsers,
                                 @Qualifier("corsConfigurationSource") CorsConfigurationSource corsSource) throws Exception {
        return http
                .csrf(csrf -> csrf
                        .csrfTokenRepository(csrfTokenRepository())
                        .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler())
                        .ignoringRequestMatchers(CREDENTIAL_ROUTES, MFA_ROUTES, BEARER_COMMAND_ROUTES))
                .cors(AbstractHttpConfigurer::disable)
                .addFilterBefore(new BoundedCorsFilter(corsSource, errors), SecurityContextHolderFilter.class)
                // Catalog and Admin profile-search commands are bounded after authorization below.
                .addFilterAfter(new AuthRequestBodyLimitFilter(new OrRequestMatcher(CREDENTIAL_ROUTES, MFA_ROUTES,
                        ADMIN_USER_SEARCH, ADMIN_ROLE_CHANGE, USER_PROFILE_COMMANDS, USER_EMAIL_VERIFICATION_COMMANDS, USER_ADDRESS_COMMANDS), errors), BoundedCorsFilter.class)
                .addFilterAfter(new BearerAccessTokenFilter(PROTECTED_ROUTES, currentUsers, errors), LogoutFilter.class)
                // Authorization precedes body reading for these commands, preserving denials for every JSON body.
                .addFilterAfter(new AuthRequestBodyLimitFilter(
                        new OrRequestMatcher(STAFF_CATALOG_COMMANDS, STAFF_PRICING, STAFF_PRODUCT_IMAGE_JSON, STAFF_DISCOUNT_COMMANDS, ADMIN_PROFILE_SEARCH), errors), AuthorizationFilter.class)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(cache -> cache.disable())
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(jakarta.servlet.DispatcherType.ERROR).permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/health/liveness", "/actuator/health/readiness").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/actuator/health/liveness", "/actuator/health/readiness").permitAll()
                        .requestMatchers(PUBLIC_PRODUCT_PRICE, PUBLIC_PRODUCT_IMAGES, PUBLIC_CATALOG_READS).permitAll()
                        .requestMatchers(CREDENTIAL_ROUTES).permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/auth/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/refresh", "/api/auth/logout").permitAll()
                        // Authorities come from StaffAccessPolicy: a restricted staff session holds only one MFA
                        // authority, and staff roles apply only to an MFA-verified session.
                        .requestMatchers(MFA_ENROLLMENT_ROUTES).hasAnyAuthority(StaffAccessPolicy.MFA_ENROLLMENT, StaffAccessPolicy.MFA_REPLACEMENT)
                        .requestMatchers(MFA_CHALLENGE_ROUTE, MFA_RECOVERY_ROUTE).hasAuthority(StaffAccessPolicy.MFA_CHALLENGE)
                        .requestMatchers(MFA_BACKUP_CODES_ROUTE).hasRole("MODERATOR")
                        .requestMatchers(STAFF_PROFILE).hasRole("MODERATOR")
                        .requestMatchers(USER_PROFILE).hasRole("CUSTOMER")
                        .requestMatchers(USER_PROFILE_READ, USER_PROFILE_COMMANDS, USER_EMAIL_VERIFICATION_COMMANDS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_ADDRESSES_READ, USER_ADDRESS_COMMANDS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(ADMIN_USER_SEARCH, ADMIN_USER_DETAIL, ADMIN_ROLE_CHANGE, ADMIN_PROFILE_SEARCH, ADMIN_PROFILE_DETAIL).hasRole("ADMIN")
                        .requestMatchers(STAFF_PRICING, STAFF_DISCOUNT_READS, STAFF_DISCOUNT_COMMANDS).hasRole("ADMIN")
                        .requestMatchers(STAFF_CATALOG_READS, STAFF_CATALOG_COMMANDS).hasAnyRole("ADMIN", "MODERATOR")
                        .requestMatchers(STAFF_PRODUCT_IMAGE_READS, STAFF_PRODUCT_IMAGE_COMMANDS).hasAnyRole("ADMIN", "MODERATOR")
                        .anyRequest().denyAll())
                .exceptionHandling(handler -> handler
                        .authenticationEntryPoint((request, response, exception) -> {
                            if (request.getRequestURI().startsWith("/api/public/product-images/")) {
                                errors.write(ApiError.ACCESS_DENIED, request, response);
                                return;
                            }
                            response.setHeader("WWW-Authenticate", "Bearer");
                            errors.write(ApiError.AUTHENTICATION_REQUIRED, request, response);
                        })
                        .accessDeniedHandler((request, response, exception) ->
                                errors.write(isRestrictedStaff() ? ApiError.MFA_REQUIRED : ApiError.ACCESS_DENIED,
                                        request, response)))
                .build();
    }

    /** A staff session that still has to enroll or verify its authenticator. */
    private static boolean isRestrictedStaff() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        return authentication != null && authentication.getAuthorities().stream()
                .anyMatch(authority -> StaffAccessPolicy.MFA_AUTHORITIES.contains(authority.getAuthority()));
    }

    private static RequestMatcher route(HttpMethod method, String pattern) {
        return PathPatternRequestMatcher.withDefaults().matcher(method, pattern);
    }

    /** The storefront reads the {@code XSRF-TOKEN} cookie, so it is not HttpOnly; it is Secure when auth cookies are. */
    CookieCsrfTokenRepository csrfTokenRepository() {
        var csrfTokens = CookieCsrfTokenRepository.withHttpOnlyFalse();
        csrfTokens.setCookiePath("/api");
        csrfTokens.setCookieCustomizer(cookie -> cookie.secure(secureCookies).sameSite("Lax"));
        return csrfTokens;
    }
}
