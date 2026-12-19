package bd.mediwish.web;

import bd.mediwish.auth.AuthProperties;
import bd.mediwish.auth.CurrentUserAuthentication;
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
    static final RequestMatcher USER_PROFILE_COMMANDS = route(HttpMethod.PUT, "/api/user/me/profile");
    static final RequestMatcher USER_ADDRESSES_READ = route(HttpMethod.GET, "/api/user/me/addresses");
    static final RequestMatcher USER_ADDRESS_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/user/me/addresses"),
            route(HttpMethod.PUT, "/api/user/me/addresses/*"),
            route(HttpMethod.DELETE, "/api/user/me/addresses/*"));
    /** The signed-in User's own server cart (Ticket 24): read, and Bearer-only JSON commands. */
    static final RequestMatcher USER_CART_READ = route(HttpMethod.GET, "/api/user/me/cart");
    static final RequestMatcher USER_CART_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.PUT, "/api/user/me/cart/lines/*"),
            route(HttpMethod.DELETE, "/api/user/me/cart/lines/*"),
            route(HttpMethod.POST, "/api/user/me/cart/merges"),
            route(HttpMethod.PUT, "/api/user/me/cart/seen-prices"));
    /** Ticket 46: the signed-in Customer's closure progress read, and the Bearer-only request command. */
    static final RequestMatcher USER_CLOSURE_READ = route(HttpMethod.GET, "/api/user/me/closure");
    static final RequestMatcher USER_CLOSURE_COMMAND = route(HttpMethod.POST, "/api/user/me/closure");
    /** Ticket 25 account placement: Bearer-only JSON command of any signed-in User (S6). */
    static final RequestMatcher USER_ORDER_COMMANDS = route(HttpMethod.POST, "/api/user/me/orders");
    /** Ticket 35: a refund request on the signed-in User's own Order; Bearer-only JSON command of any role (A1). */
    static final RequestMatcher USER_ORDER_REFUND =
            route(HttpMethod.POST, "/api/user/me/orders/{orderId}/refund-request");
    /**
     * Ticket 33: the signed-in User's own Order history and Order details; Bearer reads of any role (S6). The detail
     * segment is a capture, not {@code *}, so an empty segment (a trailing slash) stays outside the matcher.
     */
    static final RequestMatcher USER_ORDER_READS = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/user/me/orders"),
            route(HttpMethod.GET, "/api/user/me/orders/{orderId}"));
    /** Ticket 38: the owner's cancellation of an own Order; a Bearer-only JSON command of any signed-in User (D14). */
    static final RequestMatcher USER_ORDER_CANCEL = route(HttpMethod.POST, "/api/user/me/orders/{orderId}/cancel");
    /** Anonymous Delivery Fee read for display (always fresh). */
    static final RequestMatcher CHECKOUT_FEE = route(HttpMethod.GET, "/api/checkout/delivery-fee");
    /** Ticket 32: anonymous checkout options read (whether the guest email field is offered; always fresh). */
    static final RequestMatcher CHECKOUT_OPTIONS = route(HttpMethod.GET, "/api/checkout/options");
    /**
     * Guest binding, guest placement and the Ticket 32 guest password email: public, bound to the HttpOnly binding
     * cookie, CSRF-protected and body-limited before authorization.
     */
    static final RequestMatcher GUEST_CHECKOUT_COMMANDS = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/checkout/guest-binding"),
            route(HttpMethod.POST, "/api/checkout/guest-orders"),
            route(HttpMethod.POST, "/api/checkout/guest-orders/password-email"));
    /** Ticket 30 guest Order lookup: public, CSRF-protected and body-limited; it sets the guest Order access cookie. */
    static final RequestMatcher GUEST_ORDER_LOOKUP = route(HttpMethod.POST, "/api/guest-orders/lookup");
    /** Ticket 38: the guest's cancellation of the current Order; CSRF-protected and body-limited before authorization. */
    static final RequestMatcher GUEST_ORDER_CANCEL = route(HttpMethod.POST, "/api/guest-orders/current/cancel");
    /**
     * Ticket 30 guest Order tracking: public; the read uses only the {@code MW_GUEST_ORDER} cookie, never a Bearer
     * token. The lookup, the end-access command, (Ticket 38) the cancellation and (Ticket 35) the refund request need
     * CSRF.
     */
    static final RequestMatcher GUEST_ORDER_REFUND = route(HttpMethod.POST, "/api/guest-orders/current/refund-request");
    static final RequestMatcher GUEST_ORDER_ROUTES = new OrRequestMatcher(GUEST_ORDER_LOOKUP,
            route(HttpMethod.GET, "/api/guest-orders/current"),
            route(HttpMethod.DELETE, "/api/guest-orders/current"), GUEST_ORDER_CANCEL, GUEST_ORDER_REFUND);
    private static final RequestMatcher STAFF_PROFILE = route(HttpMethod.GET, "/api/staff/me");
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
            route(HttpMethod.GET, "/api/products/*"),
            route(HttpMethod.GET, "/api/discounted-products"),
            route(HttpMethod.GET, "/api/most-sold-products"));
    /** Anonymous catalog version read: always fresh, kept apart from the cacheable catalog reads above. */
    static final RequestMatcher PUBLIC_CATALOG_VERSION = route(HttpMethod.GET, "/api/catalog/version");
    /** Anonymous Product search: the query travels only in the JSON body; no session or Bearer token is read. */
    static final RequestMatcher PUBLIC_PRODUCT_SEARCH = route(HttpMethod.POST, "/api/products/search");
    /** Anonymous guest cart quote: prices a submitted list and stores nothing; no session or Bearer token is read. */
    static final RequestMatcher PUBLIC_CART_QUOTE = route(HttpMethod.POST, "/api/cart/quote");
    static final RequestMatcher STAFF_PRICING = route(HttpMethod.PUT, "/api/staff/products/*/pricing");
    static final RequestMatcher STAFF_PRODUCT_IMAGE_READS = route(HttpMethod.GET, "/api/staff/products/*/images");
    static final RequestMatcher STAFF_PRODUCT_IMAGE_JSON = new OrRequestMatcher(
            route(HttpMethod.PUT, "/api/staff/products/*/images/*"), route(HttpMethod.PUT, "/api/staff/products/*/image-order"));
    static final RequestMatcher STAFF_PRODUCT_IMAGE_COMMANDS = new OrRequestMatcher(STAFF_PRODUCT_IMAGE_JSON,
            route(HttpMethod.POST, "/api/staff/products/*/images"), route(HttpMethod.DELETE, "/api/staff/products/*/images/*"));
    static final RequestMatcher STAFF_CATALOG_IMPORT = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/catalog-imports/preview"), route(HttpMethod.POST, "/api/staff/catalog-imports"));
    static final RequestMatcher PUBLIC_PRODUCT_IMAGES = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/public/product-images/*"), route(HttpMethod.HEAD, "/api/public/product-images/*"));
    static final RequestMatcher ADMIN_USER_SEARCH = route(HttpMethod.POST, "/api/admin/users/search");
    static final RequestMatcher ADMIN_USER_DETAIL = route(HttpMethod.GET, "/api/admin/users/*");
    static final RequestMatcher ADMIN_ROLE_CHANGE = route(HttpMethod.PUT, "/api/admin/users/*/roles");
    static final RequestMatcher ADMIN_PROFILE_SEARCH = route(HttpMethod.POST, "/api/admin/users/profile-search");
    static final RequestMatcher ADMIN_PROFILE_DETAIL = route(HttpMethod.GET, "/api/admin/users/*/profile");
    static final RequestMatcher ADMIN_ACCOUNT_RECOVERY_CHECK = route(HttpMethod.POST, "/api/admin/users/*/account-recovery");
    static final RequestMatcher ADMIN_ACCOUNT_RECOVERY = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/admin/users/*/account-recovery"), ADMIN_ACCOUNT_RECOVERY_CHECK);
    /** Staff notification status read: POST so the Tracking Number stays out of the URL. */
    static final RequestMatcher STAFF_ORDER_NOTIFICATION_STATUS =
            route(HttpMethod.POST, "/api/staff/orders/notification-status");
    /**
     * Ticket 34: the staff Order queue and Order details (Admin and Moderator). The id segment is a capture, so an empty
     * segment (a trailing slash) stays outside the matcher.
     */
    static final RequestMatcher STAFF_ORDER_READS = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/staff/orders"),
            route(HttpMethod.GET, "/api/staff/orders/{orderId}"));
    /** Ticket 34: confirming a placed Order; a Bearer-only JSON command. */
    static final RequestMatcher STAFF_ORDER_CONFIRM = route(HttpMethod.POST, "/api/staff/orders/{orderId}/confirm");
    /** Ticket 37: approving or rejecting a flagged Order (manual review); Bearer-only JSON commands. */
    static final RequestMatcher STAFF_ORDER_REVIEW = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/approve"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/reject"));
    /**
     * Ticket 40: marking an Order ready with its delivery person and reassigning it; Ticket 41: arranging a retry,
     * recording a return and recording a failed attempt for an ineligible assignee. Bearer-only JSON commands.
     */
    static final RequestMatcher STAFF_ORDER_DISPATCH = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/ready"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/assignment"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/retry"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/returned"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/failed"));
    /**
     * Ticket 42: recording a Delivered Order's COD collection and voiding it (Admin and Moderator, OD1, OD6);
     * Bearer-only JSON commands. A DeliveryPerson is refused even for their own assignment (AC4).
     */
    static final RequestMatcher STAFF_ORDER_COLLECTION = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/collection"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/collection/void"));
    /** Ticket 38: the staff support cancellation (Admin and Moderator); a Bearer-only JSON command. */
    static final RequestMatcher STAFF_ORDER_CANCEL = route(HttpMethod.POST, "/api/staff/orders/{orderId}/cancel");
    /** Ticket 43: recording a Cancellation Request after dispatch (Admin and Moderator); a Bearer-only JSON command. */
    static final RequestMatcher STAFF_ORDER_CANCELLATION_REQUEST =
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/cancellation-request");
    /** Ticket 43: adding a coordination note to an open request (Admin and Moderator); a Bearer-only JSON command. */
    static final RequestMatcher STAFF_ORDER_CANCELLATION_NOTE =
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/cancellation-request/notes");
    /** Ticket 39: the support-agreed revision (Admin and Moderator); a Bearer-only JSON command. */
    static final RequestMatcher STAFF_ORDER_REVISE = route(HttpMethod.POST, "/api/staff/orders/{orderId}/revise");
    /**
     * Ticket 35: approving or rejecting an Order's pending refund request and (Ticket 36) recording its manually
     * completed Refund (Admin and Moderator); Bearer-only JSON.
     */
    static final RequestMatcher STAFF_ORDER_REFUND = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/refund/review"),
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/refund/record"));
    /** Ticket 52: one Order's customer messages (Admin and Moderator). */
    static final RequestMatcher STAFF_ORDER_CUSTOMER_MESSAGES =
            route(HttpMethod.GET, "/api/staff/orders/{orderId}/customer-messages");
    /** Ticket 52: "Mark followed up" on an Order's failed customer messages; a Bearer-only JSON command. */
    static final RequestMatcher STAFF_ORDER_MESSAGE_FOLLOW_UP =
            route(HttpMethod.POST, "/api/staff/orders/{orderId}/customer-messages/follow-up");
    /** Ticket 40: the eligible delivery people for the staff picker (Admin and Moderator). */
    static final RequestMatcher STAFF_DELIVERY_PEOPLE = route(HttpMethod.GET, "/api/staff/delivery-people");
    /** Tickets 50 and 51: the dated money report and its CSV file (Admin and Moderator), Bearer reads. */
    static final RequestMatcher STAFF_REPORT_READS = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/staff/reports/summary"),
            route(HttpMethod.GET, "/api/staff/reports/summary/export"));
    /** Ticket 48: current work queues (Admin and Moderator), a Bearer read that takes no parameters. */
    static final RequestMatcher STAFF_WORK_QUEUE_READS = route(HttpMethod.GET, "/api/staff/work-queues");
    /** Ticket 49: the stored Most Sold ranking (Admin and Moderator), a Bearer read that takes no parameters. */
    static final RequestMatcher STAFF_MOST_SOLD_READS = route(HttpMethod.GET, "/api/staff/most-sold");
    /** Ticket 40: the caller's own assigned Orders (DeliveryPerson and higher, TEST-32). */
    static final RequestMatcher DELIVERY_ORDER_READS = route(HttpMethod.GET, "/api/delivery/orders");
    /** Ticket 40: the assignee's pickup; a Bearer-only JSON command. */
    static final RequestMatcher DELIVERY_ORDER_PICKUP = route(HttpMethod.POST, "/api/delivery/orders/{orderId}/pickup");
    /** Ticket 41: the assignee's Delivered and failed-attempt outcomes; Bearer-only JSON commands. */
    static final RequestMatcher DELIVERY_ORDER_OUTCOMES = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/delivery/orders/{orderId}/delivered"),
            route(HttpMethod.POST, "/api/delivery/orders/{orderId}/failed"));
    /** Ticket 44: staff guest-Order search; POST keeps the mobile and Tracking Number out of URLs. */
    static final RequestMatcher STAFF_GUEST_ORDER_SEARCH = route(HttpMethod.POST, "/api/staff/guest-orders/search");
    /** Ticket 45: staff regenerate one guest Order's password after recorded verification. */
    static final RequestMatcher STAFF_GUEST_PASSWORD = route(HttpMethod.POST, "/api/staff/orders/{orderId}/guest-password");
    /**
     * Ticket 32: the Admin store settings, the guest password email option and (Ticket 38) the cancellation cutoff:
     * Bearer reads and commands.
     */
    static final RequestMatcher ADMIN_STORE_SETTINGS_READ = new OrRequestMatcher(
            route(HttpMethod.GET, "/api/admin/settings/guest-password-email"),
            route(HttpMethod.GET, "/api/admin/settings/cancellation-cutoff"));
    static final RequestMatcher ADMIN_STORE_SETTINGS_COMMAND = new OrRequestMatcher(
            route(HttpMethod.PUT, "/api/admin/settings/guest-password-email"),
            route(HttpMethod.PUT, "/api/admin/settings/cancellation-cutoff"));
    /**
     * Ticket 53 protected diagnostics (Admin and Moderator): the full health body and the metrics endpoint. The public
     * probes and every other {@code /actuator/**} path stay outside it.
     */
    static final RequestMatcher OPERATIONS_DIAGNOSTICS = new OrRequestMatcher(
            route(HttpMethod.GET, "/actuator/health"),
            route(HttpMethod.GET, "/actuator/metrics"),
            route(HttpMethod.GET, "/actuator/metrics/{name}"));
    /**
     * Bearer-only commands need no CSRF cookie (a cross-site page cannot send the in-memory token); their JSON bodies
     * stay bounded.
     */
    static final RequestMatcher BEARER_COMMAND_ROUTES = new OrRequestMatcher(ADMIN_USER_SEARCH, ADMIN_ROLE_CHANGE, ADMIN_PROFILE_SEARCH, ADMIN_ACCOUNT_RECOVERY_CHECK,
            USER_PROFILE_COMMANDS, USER_ADDRESS_COMMANDS, USER_CART_COMMANDS, USER_CLOSURE_COMMAND, USER_ORDER_COMMANDS, STAFF_CATALOG_COMMANDS, STAFF_PRICING, STAFF_PRODUCT_IMAGE_COMMANDS, STAFF_DISCOUNT_COMMANDS,
            STAFF_CATALOG_IMPORT, STAFF_ORDER_NOTIFICATION_STATUS, STAFF_ORDER_CONFIRM, STAFF_ORDER_REVIEW, STAFF_GUEST_ORDER_SEARCH,
            STAFF_GUEST_PASSWORD, ADMIN_STORE_SETTINGS_COMMAND, STAFF_ORDER_DISPATCH, STAFF_ORDER_COLLECTION,
            DELIVERY_ORDER_PICKUP, DELIVERY_ORDER_OUTCOMES, STAFF_ORDER_MESSAGE_FOLLOW_UP, USER_ORDER_CANCEL,
            STAFF_ORDER_CANCEL, STAFF_ORDER_REVISE, USER_ORDER_REFUND, STAFF_ORDER_REFUND,
            STAFF_ORDER_CANCELLATION_REQUEST, STAFF_ORDER_CANCELLATION_NOTE);
    /** Every route that needs a Bearer access token; the filter and the authorization rules share it. */
    static final RequestMatcher PROTECTED_ROUTES = new OrRequestMatcher(USER_PROFILE, USER_PROFILE_READ,
            USER_PROFILE_COMMANDS, USER_ADDRESSES_READ, USER_ADDRESS_COMMANDS, USER_CART_READ, USER_CART_COMMANDS, USER_CLOSURE_READ, USER_CLOSURE_COMMAND, USER_ORDER_COMMANDS, USER_ORDER_READS, STAFF_PROFILE, ADMIN_USER_SEARCH, ADMIN_USER_DETAIL, ADMIN_ROLE_CHANGE, ADMIN_PROFILE_SEARCH, ADMIN_PROFILE_DETAIL,
            ADMIN_ACCOUNT_RECOVERY, STAFF_CATALOG_READS, STAFF_CATALOG_COMMANDS, STAFF_PRICING, STAFF_PRODUCT_IMAGE_READS, STAFF_PRODUCT_IMAGE_COMMANDS, STAFF_DISCOUNT_READS, STAFF_DISCOUNT_COMMANDS,
            STAFF_CATALOG_IMPORT, STAFF_ORDER_NOTIFICATION_STATUS, STAFF_ORDER_READS, STAFF_ORDER_CONFIRM,
            STAFF_ORDER_REVIEW, STAFF_GUEST_ORDER_SEARCH, STAFF_GUEST_PASSWORD, ADMIN_STORE_SETTINGS_READ, ADMIN_STORE_SETTINGS_COMMAND,
            OPERATIONS_DIAGNOSTICS, STAFF_ORDER_DISPATCH, STAFF_ORDER_COLLECTION, STAFF_DELIVERY_PEOPLE,
            DELIVERY_ORDER_READS, DELIVERY_ORDER_PICKUP, DELIVERY_ORDER_OUTCOMES, STAFF_ORDER_CUSTOMER_MESSAGES,
            STAFF_ORDER_MESSAGE_FOLLOW_UP, USER_ORDER_CANCEL, STAFF_ORDER_CANCEL, STAFF_ORDER_REVISE,
            USER_ORDER_REFUND, STAFF_ORDER_REFUND, STAFF_ORDER_CANCELLATION_REQUEST, STAFF_ORDER_CANCELLATION_NOTE,
            STAFF_REPORT_READS, STAFF_WORK_QUEUE_READS, STAFF_MOST_SOLD_READS);
    /**
     * Registration, sign-in and account-recovery completion: public, exempt from CSRF (no session exists yet) and
     * body-limited.
     */
    static final RequestMatcher CREDENTIAL_ROUTES = new OrRequestMatcher(
            route(HttpMethod.POST, "/api/auth/register"),
            route(HttpMethod.POST, "/api/auth/login"),
            route(HttpMethod.POST, "/api/auth/account-recovery/complete"));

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
        configuration.setExposedHeaders(List.of("Content-Disposition"));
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
                        .ignoringRequestMatchers(CREDENTIAL_ROUTES, BEARER_COMMAND_ROUTES, PUBLIC_PRODUCT_SEARCH,
                                PUBLIC_CART_QUOTE))
                .cors(AbstractHttpConfigurer::disable)
                .addFilterBefore(new BoundedCorsFilter(corsSource, errors), SecurityContextHolderFilter.class)
                // Public routes are bounded here; staff catalog and Admin profile-search commands after authorization below.
                .addFilterAfter(new AuthRequestBodyLimitFilter(new OrRequestMatcher(CREDENTIAL_ROUTES, PUBLIC_PRODUCT_SEARCH,
                        PUBLIC_CART_QUOTE, ADMIN_USER_SEARCH, ADMIN_ROLE_CHANGE, ADMIN_ACCOUNT_RECOVERY_CHECK, USER_PROFILE_COMMANDS, USER_ADDRESS_COMMANDS,
                        USER_CART_COMMANDS, USER_CLOSURE_COMMAND, USER_ORDER_COMMANDS, GUEST_CHECKOUT_COMMANDS, GUEST_ORDER_LOOKUP, STAFF_ORDER_NOTIFICATION_STATUS,
                        USER_ORDER_CANCEL, GUEST_ORDER_CANCEL, USER_ORDER_REFUND, GUEST_ORDER_REFUND),
                        errors),
                        BoundedCorsFilter.class)
                .addFilterAfter(new BearerAccessTokenFilter(PROTECTED_ROUTES, currentUsers, errors), LogoutFilter.class)
                // Authorization precedes body reading for these commands, preserving denials for every JSON body.
                .addFilterAfter(new AuthRequestBodyLimitFilter(
                        new OrRequestMatcher(STAFF_CATALOG_COMMANDS, STAFF_PRICING, STAFF_PRODUCT_IMAGE_JSON, STAFF_DISCOUNT_COMMANDS, ADMIN_PROFILE_SEARCH, STAFF_ORDER_CONFIRM, STAFF_ORDER_REVIEW, STAFF_GUEST_ORDER_SEARCH, STAFF_GUEST_PASSWORD, ADMIN_STORE_SETTINGS_COMMAND,
                        STAFF_ORDER_DISPATCH, STAFF_ORDER_COLLECTION, DELIVERY_ORDER_PICKUP, DELIVERY_ORDER_OUTCOMES,
                        STAFF_ORDER_MESSAGE_FOLLOW_UP, STAFF_ORDER_CANCEL, STAFF_ORDER_REVISE, STAFF_ORDER_REFUND,
                        STAFF_ORDER_CANCELLATION_REQUEST, STAFF_ORDER_CANCELLATION_NOTE),
                        errors),
                        AuthorizationFilter.class)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(cache -> cache.disable())
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(jakarta.servlet.DispatcherType.ERROR).permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/health/liveness", "/actuator/health/readiness").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/actuator/health/liveness", "/actuator/health/readiness").permitAll()
                        .requestMatchers(PUBLIC_PRODUCT_PRICE, PUBLIC_PRODUCT_IMAGES, PUBLIC_CATALOG_READS, PUBLIC_CATALOG_VERSION,
                                PUBLIC_PRODUCT_SEARCH, PUBLIC_CART_QUOTE).permitAll()
                        .requestMatchers(CHECKOUT_FEE, CHECKOUT_OPTIONS, GUEST_CHECKOUT_COMMANDS).permitAll()
                        .requestMatchers(GUEST_ORDER_ROUTES).permitAll()
                        .requestMatchers(CREDENTIAL_ROUTES).permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/auth/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/refresh", "/api/auth/logout").permitAll()
                        // Authorities come from StaffAccessPolicy: the current role, widened by the hierarchy above.
                        .requestMatchers(STAFF_PROFILE).hasRole("MODERATOR")
                        .requestMatchers(USER_PROFILE).hasRole("CUSTOMER")
                        .requestMatchers(USER_PROFILE_READ, USER_PROFILE_COMMANDS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_ADDRESSES_READ, USER_ADDRESS_COMMANDS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_CART_READ, USER_CART_COMMANDS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_CLOSURE_READ, USER_CLOSURE_COMMAND).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_ORDER_COMMANDS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_ORDER_REFUND).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_ORDER_READS).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(USER_ORDER_CANCEL).hasAnyRole("CUSTOMER", "ADMIN", "MODERATOR", "DELIVERY_PERSON")
                        .requestMatchers(ADMIN_USER_SEARCH, ADMIN_USER_DETAIL, ADMIN_ROLE_CHANGE, ADMIN_PROFILE_SEARCH, ADMIN_PROFILE_DETAIL,
                                ADMIN_ACCOUNT_RECOVERY).hasRole("ADMIN")
                        .requestMatchers(ADMIN_STORE_SETTINGS_READ, ADMIN_STORE_SETTINGS_COMMAND).hasRole("ADMIN")
                        .requestMatchers(STAFF_PRICING, STAFF_DISCOUNT_READS, STAFF_DISCOUNT_COMMANDS).hasRole("ADMIN")
                        .requestMatchers(STAFF_CATALOG_READS, STAFF_CATALOG_COMMANDS).hasAnyRole("ADMIN", "MODERATOR")
                        .requestMatchers(STAFF_PRODUCT_IMAGE_READS, STAFF_PRODUCT_IMAGE_COMMANDS).hasAnyRole("ADMIN", "MODERATOR")
                        .requestMatchers(STAFF_CATALOG_IMPORT).hasAnyRole("ADMIN", "MODERATOR")
                        // Admin and Moderator; the role hierarchy lets ADMIN through.
                        .requestMatchers(STAFF_ORDER_NOTIFICATION_STATUS).hasRole("MODERATOR")
                        .requestMatchers(STAFF_ORDER_READS, STAFF_ORDER_CONFIRM, STAFF_ORDER_REVIEW, STAFF_GUEST_ORDER_SEARCH,
                                STAFF_GUEST_PASSWORD, STAFF_ORDER_DISPATCH, STAFF_ORDER_COLLECTION, STAFF_DELIVERY_PEOPLE,
                                STAFF_ORDER_CANCEL, STAFF_ORDER_REVISE, STAFF_ORDER_REFUND,
                                STAFF_ORDER_CANCELLATION_REQUEST, STAFF_ORDER_CANCELLATION_NOTE)
                        .hasRole("MODERATOR")
                        .requestMatchers(STAFF_REPORT_READS, STAFF_WORK_QUEUE_READS, STAFF_MOST_SOLD_READS).hasRole("MODERATOR")
                        // Ticket 52: Admin and Moderator read and follow up customer messages; no resend route exists.
                        .requestMatchers(STAFF_ORDER_CUSTOMER_MESSAGES, STAFF_ORDER_MESSAGE_FOLLOW_UP).hasRole("MODERATOR")
                        // Ticket 40: DeliveryPerson, and Moderator and Admin through the hierarchy (TEST-32); the
                        // service limits the answer to the caller's own assignments while eligible.
                        .requestMatchers(DELIVERY_ORDER_READS, DELIVERY_ORDER_PICKUP, DELIVERY_ORDER_OUTCOMES)
                        .hasRole("DELIVERY_PERSON")
                        // Actuator's own health roles (ADMIN,MODERATOR) gate the details as a second check.
                        .requestMatchers(OPERATIONS_DIAGNOSTICS).hasAnyRole("ADMIN", "MODERATOR")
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
                                errors.write(ApiError.ACCESS_DENIED, request, response)))
                .build();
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
