package bd.mediwish.payment;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 U-B6: the adapter's form and every D8/D15 classification over real loopback HTTP. The committed
 * {@code ControlledSslCommerz} is package-private to the IT package, so this test runs its own small JDK server; the
 * ITs run the same adapter against {@code ControlledSslCommerz}.
 */
class SslCommerzGatewayTest {
    private static final String STORE_ID = "teststore01";
    private static final String STORE_PASSWORD = "synthetic-store-secret";
    private static final GatewayRequest REQUEST = new GatewayRequest("MWP0123456789ABCDEFGHJK", new BigDecimal("117.2"),
            "Rahim Uddin", "01712345678", "House 12, Road 5", "Dhaka", "buyer@example.test", 3);

    /** One scripted answer per test: status, content type and body, or a special action. */
    private volatile Answer answer;
    private volatile Map<String, String> received;
    private final CountDownLatch release = new CountDownLatch(1);
    private HttpServer server;
    private SslCommerzGateway gateway;

    private record Answer(int status, String body, boolean hold, boolean reset) {
        static Answer json(int status, String body) { return new Answer(status, body, false, false); }
    }

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 16);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", this::handle);
        server.start();
        gateway = gateway(origin(), List.of(origin()));
    }

    @AfterEach
    void stop() {
        release.countDown();
        gateway.close();
        server.stop(0);
    }

    @Test
    void theFormCarriesExactlyTheMappedFields() {
        answer = Answer.json(200, success(origin() + "/gateway/abc", "abc"));
        gateway.open(REQUEST);
        assertThat(received).containsExactly(
                Map.entry("store_id", STORE_ID), Map.entry("store_passwd", STORE_PASSWORD),
                Map.entry("total_amount", "117.20"), Map.entry("currency", "BDT"),
                Map.entry("tran_id", "MWP0123456789ABCDEFGHJK"),
                Map.entry("success_url", "https://api.mediwish.test/api/payments/sslcommerz/return"),
                Map.entry("fail_url", "https://api.mediwish.test/api/payments/sslcommerz/return"),
                Map.entry("cancel_url", "https://api.mediwish.test/api/payments/sslcommerz/return"),
                Map.entry("cus_name", "Rahim Uddin"), Map.entry("cus_email", "buyer@example.test"),
                Map.entry("cus_add1", "House 12, Road 5"), Map.entry("cus_city", "Dhaka"),
                Map.entry("cus_country", "Bangladesh"), Map.entry("cus_phone", "01712345678"),
                Map.entry("shipping_method", "NO"), Map.entry("num_of_item", "1"),
                Map.entry("product_name", "Medi Wish order"), Map.entry("product_category", "Medicine"),
                Map.entry("product_profile", "general"), Map.entry("emi_option", "0"));

        var guest = new GatewayRequest("MWP0123456789ABCDEFGHJK", new BigDecimal("10"), "A", "01712345678", "B", "C",
                null, 1);
        gateway.open(guest);
        assertThat(received).doesNotContainKeys("cus_email", "ipn_url").containsEntry("total_amount", "10.00");
    }

    @Test
    void customerFieldsKeepToTheDocumentedFiftyCharacters() {
        answer = Answer.json(200, success(origin() + "/gateway/abc", "abc"));
        String email = "b".repeat(39) + "@example.test";
        var longest = new GatewayRequest("MWP0123456789ABCDEFGHJK", new BigDecimal("10"), "N".repeat(100),
                "01712345678", "A".repeat(200), "C".repeat(60), email, 1);
        gateway.open(longest);
        assertThat(received).containsEntry("cus_name", "N".repeat(50)).containsEntry("cus_add1", "A".repeat(50))
                .containsEntry("cus_city", "C".repeat(50)).doesNotContainKey("cus_email");
        assertThat(SslCommerzGateway.cut("x".repeat(49) + "😀")).isEqualTo("x".repeat(49));
        assertThat(SslCommerzGateway.cut("x".repeat(50))).isEqualTo("x".repeat(50));

        gateway.open(new GatewayRequest("MWP0123456789ABCDEFGHJK", new BigDecimal("10"), "A", "01712345678", "B", "C",
                email.substring(2), 1));
        assertThat(received).containsEntry("cus_email", email.substring(2));
    }

    @Test
    void theFormPrintsNoValueForSpringsDebugBodyLog() {
        String printed = gateway.form(REQUEST).toString();
        assertThat(printed).doesNotContain(STORE_ID, STORE_PASSWORD, "MWP0123456789", "Rahim", "01712345678",
                "House 12", "Dhaka", "buyer@example.test", "store_passwd");
    }

    @Test
    void aSuccessWithAnAllowedPageOpensTheSession() {
        answer = Answer.json(200, success(origin() + "/gateway/abc", "abc"));
        assertThat(gateway.open(REQUEST)).isEqualTo(new GatewayResult.Opened(origin() + "/gateway/abc", "abc"));
    }

    @Test
    void onlyADefiniteRefusalIsRefusedAndEveryOtherAnswerIsUnknown() {
        answer = Answer.json(200, "{\"status\":\"FAILED\",\"failedreason\":\"Synthetic\"}");
        assertThat(gateway.open(REQUEST)).isEqualTo(new GatewayResult.Refused());
        for (Answer unknown : List.of(
                Answer.json(200, success("http://foreign.mediwish.test/gateway/abc", "abc")),
                Answer.json(200, "{\"status\":\"SUCCESS\",\"sessionkey\":\"abc\"}"),
                Answer.json(200, "<html>not JSON</html>"),
                Answer.json(200, "[]"),
                Answer.json(200, "{\"status\":\"INVALID_REQUEST\"}"),
                Answer.json(503, ""),
                Answer.json(429, ""),
                Answer.json(400, "{\"status\":\"FAILED\"}"),
                Answer.json(500, success(origin() + "/gateway/abc", "abc")),
                new Answer(0, null, false, true))) {
            answer = unknown;
            assertThat(gateway.open(REQUEST)).as(String.valueOf(unknown)).isEqualTo(new GatewayResult.Unknown());
        }
    }

    @Test
    void aHeldAnswerTimesOutAsUnknownWithinTheProviderTimeout() {
        answer = new Answer(0, null, true, false);
        long started = System.nanoTime();
        assertThat(gateway.open(REQUEST)).isEqualTo(new GatewayResult.Unknown());
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void aRefusedConnectionSentNothingAndIsRefused() {
        String closed = origin();
        server.stop(0);
        try (var refused = gateway(closed, List.of(closed))) {
            assertThat(refused.open(REQUEST)).isEqualTo(new GatewayResult.Refused());
        }
    }

    @Test
    void anOverlongUrlOrSessionKeyIsNotTrusted() {
        String base = origin() + "/gateway/";
        assertThat(gateway.classify(200, bytes(success(base + "a".repeat(1024), "abc"))))
                .isEqualTo(new GatewayResult.Unknown());
        assertThat(gateway.classify(200, bytes(success(base + "abc", "k".repeat(129)))))
                .isEqualTo(new GatewayResult.Opened(base + "abc", null));
        assertThat(gateway.classify(200, bytes("{\"status\":\"SUCCESS\",\"GatewayPageURL\":5}")))
                .isEqualTo(new GatewayResult.Unknown());
    }

    @Test
    void aSessionKeyPostgresCannotStoreIsDroppedAndAPaddedUrlIsStoredStripped() {
        String base = origin() + "/gateway/";
        for (String unsafe : new String[] {"ab\\u0000c", "ab c", "ab\\u00e9"}) {
            assertThat(gateway.classify(200, bytes(success(base + "abc", unsafe)))).as(unsafe)
                    .isEqualTo(new GatewayResult.Opened(base + "abc", null));
        }
        assertThat(gateway.classify(200, bytes(success(" " + base + "abc\\n", "AB12-cd_3.x"))))
                .isEqualTo(new GatewayResult.Opened(base + "abc", "AB12-cd_3.x"));
    }

    @Test
    void originsAreNormalizedAndUnsafeOnesRejected() {
        assertThat(SslCommerzGateway.origin("HTTPS://Sandbox.SSLCommerz.com:443/x?y")).isEqualTo("https://sandbox.sslcommerz.com");
        assertThat(SslCommerzGateway.origin("http://127.0.0.1:8080/")).isEqualTo("http://127.0.0.1:8080");
        assertThat(SslCommerzGateway.origin("http://host:80")).isEqualTo("http://host");
        for (String unsafe : new String[] {null, "", "javascript:alert(1)", "ftp://host/", "//host/path",
                "https://user@host/", "not a url"}) {
            assertThat(SslCommerzGateway.origin(unsafe)).as(String.valueOf(unsafe)).isNull();
        }
        try (var userInfo = gateway(origin(), List.of(origin()))) {
            String sneaky = "http://user@" + origin().substring("http://".length()) + "/gateway/abc";
            assertThat(userInfo.classify(200, bytes(success(sneaky, "abc")))).isEqualTo(new GatewayResult.Unknown());
        }
    }

    @Test
    void noSecretOrPersonalValueIsPrinted() {
        var properties = properties(origin(), List.of(origin()));
        var opened = new GatewayResult.Opened(origin() + "/gateway/secret-session", "secret-session");
        for (Object value : new Object[] {REQUEST, opened, properties, properties.sslcommerz()}) {
            assertThat(value.toString()).doesNotContain(STORE_ID, STORE_PASSWORD, "MWP0123456789", "Rahim", "01712345678",
                    "buyer@example.test", "secret-session");
        }
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            received = decode(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            var current = answer;
            if (current.reset()) return;
            if (current.hold()) {
                try {
                    release.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
                return;
            }
            byte[] body = bytes(current.body());
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(current.status(), body.length == 0 ? -1 : body.length);
            if (body.length > 0) exchange.getResponseBody().write(body);
        } catch (IOException ignored) {
            // The client gave up.
        }
    }

    private String origin() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private static SslCommerzGateway gateway(String baseUrl, List<String> origins) {
        return new SslCommerzGateway(properties(baseUrl, origins));
    }

    private static PaymentProperties properties(String baseUrl, List<String> origins) {
        return new PaymentProperties(Duration.ofSeconds(2), Duration.ofMillis(500), "https://api.mediwish.test/",
                new PaymentProperties.Sslcommerz(baseUrl + "/", STORE_ID, STORE_PASSWORD, origins));
    }

    private static String success(String url, String sessionKey) {
        return "{\"status\":\"SUCCESS\",\"GatewayPageURL\":\"" + url + "\",\"sessionkey\":\"" + sessionKey + "\"}";
    }

    private static byte[] bytes(String value) {
        return value == null ? new byte[0] : value.getBytes(StandardCharsets.UTF_8);
    }

    private static Map<String, String> decode(String body) {
        var form = new LinkedHashMap<String, String>();
        for (String pair : body.split("&")) {
            if (pair.isEmpty()) continue;
            int split = pair.indexOf('=');
            form.put(URLDecoder.decode(pair.substring(0, split), StandardCharsets.UTF_8),
                    URLDecoder.decode(pair.substring(split + 1), StandardCharsets.UTF_8));
        }
        return form;
    }
}
