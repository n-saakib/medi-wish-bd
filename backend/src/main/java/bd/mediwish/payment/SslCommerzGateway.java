package bd.mediwish.payment;

import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.RoundingMode;
import java.net.ConnectException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * The SSLCommerz v4 session adapter (D15, impl 4.6): one form-encoded POST to {@code {base-url}/gwprocess/v4/api.php}
 * on the JDK {@link HttpClient}, bounded by {@code connect-timeout} and {@code provider-timeout} (the whole exchange
 * from send until the answer body is read: Spring's {@code JdkClientHttpRequest} timeout handler closes the body when
 * it ends). It reads only {@code status}, {@code GatewayPageURL} and {@code sessionkey}; {@code failedreason}
 * is never read, stored or logged. Classification: {@code SUCCESS} with a page URL on an allowed origin is
 * {@link GatewayResult.Opened}; a 2xx {@code FAILED} answer, or a connection refused before anything was sent (V6), is
 * {@link GatewayResult.Refused}; anything else (read timeout, reset, non-2xx, unreadable answer, a missing or foreign
 * URL) is {@link GatewayResult.Unknown}. The adapter logs nothing, and its form prints no value, so Spring's
 * {@code DEBUG} body logging cannot write the store password or customer data.
 */
final class SslCommerzGateway implements PaymentGateway, AutoCloseable {
    static final String SESSION_PATH = "/gwprocess/v4/api.php";
    /** Reserved for Ticket 28 (D17); {@code denyAll} until then. */
    static final String RETURN_PATH = "/api/payments/sslcommerz/return";
    static final int MAX_URL_LENGTH = 1024;
    static final int MAX_SESSION_LENGTH = 128;
    /** The documented maximum of {@code cus_name}, {@code cus_email}, {@code cus_add1} and {@code cus_city} (T1 V2). */
    static final int MAX_CUSTOMER_FIELD = 50;
    /** A session key is stored only as printable ASCII, so PostgreSQL can always store it (a NUL would fail the record). */
    private static final Pattern SESSION_KEY = Pattern.compile("[\\x21-\\x7E]{1," + MAX_SESSION_LENGTH + "}");
    /** The session answer lists the store's gateways and logos; anything larger is unreadable. */
    private static final int MAX_ANSWER_BYTES = 256 * 1024;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final HttpClient http;
    private final RestClient client;
    private final String sessionUrl;
    private final String storeId;
    private final String storePassword;
    private final String returnUrl;
    private final Set<String> allowedOrigins;

    /** Does no IO and never fails on a blank setting; the start check refuses those. */
    SslCommerzGateway(PaymentProperties properties) {
        var settings = properties.sslcommerz();
        http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(properties.connectTimeout()).build();
        var requests = new JdkClientHttpRequestFactory(http);
        requests.setReadTimeout(properties.providerTimeout());
        client = RestClient.builder().requestFactory(requests).build();
        sessionUrl = trimSlash(settings.baseUrl()) + SESSION_PATH;
        storeId = settings.storeId();
        storePassword = settings.storePassword();
        returnUrl = trimSlash(properties.callbackBaseUrl()) + RETURN_PATH;
        List<String> origins = settings.gatewayPageOrigins() == null ? List.of() : settings.gatewayPageOrigins();
        allowedOrigins = origins.stream().map(SslCommerzGateway::origin).filter(Objects::nonNull)
                .collect(Collectors.toUnmodifiableSet());
    }

    @Override
    public GatewayResult open(GatewayRequest request) {
        try {
            return client.post().uri(URI.create(sessionUrl)).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form(request))
                    .exchange((sent, answer) -> classify(answer.getStatusCode().value(),
                            answer.getBody().readNBytes(MAX_ANSWER_BYTES + 1)));
        } catch (RuntimeException failure) {
            return nothingSent(failure) ? new GatewayResult.Refused() : new GatewayResult.Unknown();
        }
    }

    /**
     * The session request fields (impl 4.6 after V2); the store password is only ever written here. Name, address
     * line and city are cut to the documented 50 characters (the gateway copy is for its page and risk checks;
     * delivery uses the Order); an email longer than that is not sent rather than sent broken. {@code num_of_item} is
     * {@code 1}, matching the one generic {@code product_name}, because V2 documents it as a one-digit integer.
     */
    MultiValueMap<String, String> form(GatewayRequest request) {
        var form = new HiddenForm();
        form.add("store_id", storeId);
        form.add("store_passwd", storePassword);
        form.add("total_amount", request.amount().setScale(2, RoundingMode.UNNECESSARY).toPlainString());
        form.add("currency", PaymentRules.CURRENCY);
        form.add("tran_id", request.merchantReference());
        form.add("success_url", returnUrl);
        form.add("fail_url", returnUrl);
        form.add("cancel_url", returnUrl);
        form.add("cus_name", cut(request.customerName()));
        if (request.email() != null && request.email().length() <= MAX_CUSTOMER_FIELD) {
            form.add("cus_email", request.email());
        }
        form.add("cus_add1", cut(request.addressLine()));
        form.add("cus_city", cut(request.city()));
        form.add("cus_country", "Bangladesh");
        form.add("cus_phone", request.mobile());
        form.add("shipping_method", "NO");
        form.add("num_of_item", "1");
        form.add("product_name", "Medi Wish order");
        form.add("product_category", "Medicine");
        form.add("product_profile", "general");
        form.add("emi_option", "0");
        return form;
    }

    GatewayResult classify(int status, byte[] body) {
        if (status < 200 || status > 299 || body.length > MAX_ANSWER_BYTES) return new GatewayResult.Unknown();
        JsonNode answer;
        try {
            answer = JSON.readTree(body);
        } catch (JacksonException unreadable) {
            return new GatewayResult.Unknown();
        }
        if (answer == null || !answer.isObject()) return new GatewayResult.Unknown();
        String outcome = text(answer, "status");
        if ("FAILED".equals(outcome)) return new GatewayResult.Refused();
        String raw = text(answer, "GatewayPageURL");
        String url = raw == null ? null : raw.strip();
        String origin = url == null || url.length() > MAX_URL_LENGTH ? null : origin(url);
        if (!"SUCCESS".equals(outcome) || origin == null || !allowedOrigins.contains(origin)) {
            return new GatewayResult.Unknown();
        }
        String session = text(answer, "sessionkey");
        return new GatewayResult.Opened(url, session != null && SESSION_KEY.matcher(session).matches() ? session : null);
    }

    /**
     * {@code scheme://host[:port]} in lower case without a default port, for an absolute {@code http(s)} URL without
     * user info; otherwise null.
     */
    static String origin(String value) {
        if (value == null) return null;
        try {
            URI uri = new URI(value.strip());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!scheme.equals("https") && !scheme.equals("http") || uri.getHost() == null
                    || uri.getRawUserInfo() != null) {
                return null;
            }
            int port = uri.getPort();
            if (port == (scheme.equals("https") ? 443 : 80)) port = -1;
            return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (port == -1 ? "" : ":" + port);
        } catch (URISyntaxException malformed) {
            return null;
        }
    }

    /**
     * A refused connection (V6) means the request was never sent; the JDK client also reports a connect timeout with a
     * {@link ConnectException} cause, which is equally before sending. Every other failure may have reached the gateway.
     */
    private static boolean nothingSent(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof ConnectException) return true;
        }
        return false;
    }

    /** At most {@link #MAX_CUSTOMER_FIELD} characters, never splitting a surrogate pair. */
    static String cut(String value) {
        if (value == null || value.length() <= MAX_CUSTOMER_FIELD) return value;
        int end = Character.isHighSurrogate(value.charAt(MAX_CUSTOMER_FIELD - 1)) ? MAX_CUSTOMER_FIELD - 1 : MAX_CUSTOMER_FIELD;
        return value.substring(0, end);
    }

    /** A form whose {@code toString} prints no key or value: Spring logs the request body with it at {@code DEBUG}. */
    static final class HiddenForm extends LinkedMultiValueMap<String, String> {
        @Override
        public String toString() {
            return "SslCommerzForm[]";
        }
    }

    private static String text(JsonNode answer, String field) {
        JsonNode value = answer.get(field);
        return value != null && value.isString() ? value.stringValue() : null;
    }

    private static String trimSlash(String value) {
        String trimmed = value == null ? "" : value.strip();
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }

    @Override
    public void close() {
        http.close();
    }
}
