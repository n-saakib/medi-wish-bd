package bd.mediwish.payment;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

import java.net.URI;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;

/**
 * Ticket 27 payment wiring for the servlet application only (a non-web start needs no payment setting, D16): binds
 * {@link PaymentProperties}, builds the {@link SslCommerzGateway} without IO and refuses a start that breaks a rule
 * below, naming the setting and never its value. The check runs one phase before the web server starts, like Ticket
 * 26's notification start check; only the timeout rule runs earlier, at bean creation, because the HTTP client cannot
 * be built without valid timeouts.
 */
@Configuration
@EnableConfigurationProperties(PaymentProperties.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class PaymentConfiguration {
    public static final String BASE_URL = "app.payments.sslcommerz.base-url";
    public static final String STORE_ID = "app.payments.sslcommerz.store-id";
    public static final String STORE_PASSWORD = "app.payments.sslcommerz.store-password";
    public static final String CALLBACK_BASE_URL = "app.payments.callback-base-url";
    public static final String GATEWAY_PAGE_ORIGINS = "app.payments.sslcommerz.gateway-page-origins";
    public static final String CONNECT_TIMEOUT = "app.payments.connect-timeout";
    public static final String PROVIDER_TIMEOUT = "app.payments.provider-timeout";
    /** Appended to a setting's name when it is blank. */
    public static final String REQUIRED_RULE = " is required";
    /** Appended to a setting's name when it is not {@code https} outside the local and test profiles. */
    public static final String HTTPS_RULE = " must use https outside the local and test profiles";
    /** Appended to a URL setting's name when it is not an absolute {@code http(s)} URL with a host and no user info. */
    public static final String URL_RULE = " must be an absolute http or https URL with a host";
    /** Appended to the base URL's name when it has a path other than {@code /}, a query or a fragment. */
    public static final String ORIGIN_RULE = " must be an origin without a path, query or fragment";
    /** Appended to a timeout setting's name when it is missing, zero or negative. */
    public static final String POSITIVE_RULE = " must be a positive duration";

    private static final List<String> LOCAL_PROFILES = List.of("local", "test");

    @Bean
    SslCommerzGateway sslCommerzGateway(PaymentProperties properties) {
        timeouts(properties);
        return new SslCommerzGateway(properties);
    }

    @Bean
    StartCheck paymentStartCheck(PaymentProperties properties, Environment environment) {
        return new StartCheck(properties, environment.getActiveProfiles());
    }

    /**
     * Throws {@link IllegalStateException} with the first broken rule: each required setting in turn, positive
     * timeouts, an absolute {@code http(s)} URL with a host for the base URL, the callback base URL and every page
     * origin, an origin only (no path beyond {@code /}, query or fragment) for the base URL and the callback base URL,
     * then, outside the local and test profiles, {@code https} for each of them.
     */
    static void validate(PaymentProperties properties, String... profiles) {
        var sslcommerz = properties.sslcommerz();
        String baseUrl = sslcommerz == null ? null : sslcommerz.baseUrl();
        List<String> origins = sslcommerz == null || sslcommerz.gatewayPageOrigins() == null ? List.of()
                : sslcommerz.gatewayPageOrigins().stream().filter(origin -> origin != null && !origin.isBlank()).toList();
        required(baseUrl, BASE_URL);
        required(sslcommerz == null ? null : sslcommerz.storeId(), STORE_ID);
        required(sslcommerz == null ? null : sslcommerz.storePassword(), STORE_PASSWORD);
        required(properties.callbackBaseUrl(), CALLBACK_BASE_URL);
        if (origins.isEmpty()) throw new IllegalStateException(GATEWAY_PAGE_ORIGINS + REQUIRED_RULE);
        timeouts(properties);
        url(baseUrl, BASE_URL);
        url(properties.callbackBaseUrl(), CALLBACK_BASE_URL);
        for (String origin : origins) url(origin, GATEWAY_PAGE_ORIGINS);
        originOnly(baseUrl, BASE_URL);
        originOnly(properties.callbackBaseUrl(), CALLBACK_BASE_URL);
        if (profiles.length > 0 && LOCAL_PROFILES.containsAll(Arrays.asList(profiles))) return;
        https(baseUrl, BASE_URL);
        https(properties.callbackBaseUrl(), CALLBACK_BASE_URL);
        for (String origin : origins) https(origin, GATEWAY_PAGE_ORIGINS);
    }

    private static void required(String value, String setting) {
        if (value == null || value.isBlank()) throw new IllegalStateException(setting + REQUIRED_RULE);
    }

    static void timeouts(PaymentProperties properties) {
        positive(properties.connectTimeout(), CONNECT_TIMEOUT);
        positive(properties.providerTimeout(), PROVIDER_TIMEOUT);
    }

    private static void positive(Duration value, String setting) {
        if (value == null || !value.isPositive()) throw new IllegalStateException(setting + POSITIVE_RULE);
    }

    /** The adapter reads every URL setting through {@link SslCommerzGateway#origin}; one it cannot read is refused. */
    private static void url(String value, String setting) {
        if (SslCommerzGateway.origin(value) == null) throw new IllegalStateException(setting + URL_RULE);
    }

    /** The adapter appends the session path to the base URL, so a path, query or fragment would misroute it. */
    private static void originOnly(String value, String setting) {
        URI uri = URI.create(value.strip());
        String path = uri.getRawPath();
        if (path != null && !path.isEmpty() && !path.equals("/") || uri.getRawQuery() != null
                || uri.getRawFragment() != null) {
            throw new IllegalStateException(setting + ORIGIN_RULE);
        }
    }

    private static void https(String value, String setting) {
        if (!value.strip().regionMatches(true, 0, "https://", 0, 8)) throw new IllegalStateException(setting + HTTPS_RULE);
    }

    /** Runs {@link #validate} when the context starts; holds no resource. */
    static final class StartCheck implements SmartLifecycle {
        private final PaymentProperties properties;
        private final String[] profiles;
        private volatile boolean running;

        StartCheck(PaymentProperties properties, String[] profiles) {
            this.properties = properties;
            this.profiles = profiles.clone();
        }

        @Override
        public void start() {
            validate(properties, profiles);
            running = true;
        }

        @Override
        public void stop() {
            running = false;
        }

        @Override
        public boolean isRunning() {
            return running;
        }

        @Override
        public int getPhase() {
            return WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE - 1;
        }
    }
}
