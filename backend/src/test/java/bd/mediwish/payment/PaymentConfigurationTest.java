package bd.mediwish.payment;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 27 U-B8: the D16 start rules name the broken setting and never its value. */
class PaymentConfigurationTest {
    private static final String SECRET = "synthetic-store-secret";

    @Test
    void everyRequiredSettingIsNamedWhenBlank() {
        assertThatCode(() -> PaymentConfiguration.validate(properties("http://127.0.0.1:9", "store", SECRET,
                "http://localhost:8080", List.of("http://127.0.0.1:9")), "test")).doesNotThrowAnyException();
        refused(properties(" ", "store", SECRET, "http://a", List.of("http://b")), PaymentConfiguration.BASE_URL);
        refused(properties("http://a", "", SECRET, "http://a", List.of("http://b")), PaymentConfiguration.STORE_ID);
        refused(properties("http://a", "store", null, "http://a", List.of("http://b")), PaymentConfiguration.STORE_PASSWORD);
        refused(properties("http://a", "store", SECRET, "", List.of("http://b")), PaymentConfiguration.CALLBACK_BASE_URL);
        refused(properties("http://a", "store", SECRET, "http://a", List.of()), PaymentConfiguration.GATEWAY_PAGE_ORIGINS);
        refused(properties("http://a", "store", SECRET, "http://a", Arrays.asList(" ", null)),
                PaymentConfiguration.GATEWAY_PAGE_ORIGINS);
        refused(properties("http://a", "store", SECRET, "http://a", null), PaymentConfiguration.GATEWAY_PAGE_ORIGINS);
        refused(new PaymentProperties(Duration.ofSeconds(5), Duration.ofSeconds(20), "http://a", null),
                PaymentConfiguration.BASE_URL);
    }

    @Test
    void outsideTheLocalAndTestProfilesEveryUrlMustUseHttps() {
        var https = properties("https://sandbox.sslcommerz.com", "store", SECRET, "https://api.mediwish.test",
                List.of("https://sandbox.sslcommerz.com"));
        for (String[] profiles : new String[][] {{}, {"prod"}, {"local", "prod"}, {"local"}, {"test"}, {"local", "test"}}) {
            assertThatCode(() -> PaymentConfiguration.validate(https, profiles)).doesNotThrowAnyException();
        }
        var plain = properties("http://sandbox", "store", SECRET, "http://api", List.of("http://sandbox"));
        assertThatCode(() -> PaymentConfiguration.validate(plain, "local")).doesNotThrowAnyException();
        assertThatCode(() -> PaymentConfiguration.validate(plain, "local", "test")).doesNotThrowAnyException();
        for (String[] profiles : new String[][] {{}, {"prod"}, {"local", "prod"}}) {
            assertThatThrownBy(() -> PaymentConfiguration.validate(plain, profiles))
                    .hasMessage(PaymentConfiguration.BASE_URL + PaymentConfiguration.HTTPS_RULE);
        }
        assertThatThrownBy(() -> PaymentConfiguration.validate(properties("https://a", "store", SECRET, "http://api",
                List.of("https://b")))).hasMessage(PaymentConfiguration.CALLBACK_BASE_URL + PaymentConfiguration.HTTPS_RULE);
        assertThatThrownBy(() -> PaymentConfiguration.validate(properties("https://a", "store", SECRET, "https://api",
                List.of("https://b", "http://c")))).hasMessage(PaymentConfiguration.GATEWAY_PAGE_ORIGINS
                + PaymentConfiguration.HTTPS_RULE);
    }

    @Test
    void everyUrlSettingMustBeReadableByTheAdapterInEveryProfile() {
        String[][] cases = {
                {"sslcommerz.example", "https://api", "https://b", PaymentConfiguration.BASE_URL},
                {"https://sandbox.sslcommerz.com:abc", "https://api", "https://b", PaymentConfiguration.BASE_URL},
                {"https://a", "/callback", "https://b", PaymentConfiguration.CALLBACK_BASE_URL},
                {"https://a", "https://api", "https://*.sslcommerz.com", PaymentConfiguration.GATEWAY_PAGE_ORIGINS},
                {"https://a", "https://api", "https://user@b", PaymentConfiguration.GATEWAY_PAGE_ORIGINS},
                {"https://a", "https://api", "ftp://b", PaymentConfiguration.GATEWAY_PAGE_ORIGINS}};
        for (String[] broken : cases) {
            var properties = properties(broken[0], "store", SECRET, broken[1], List.of("https://ok", broken[2]));
            for (String[] profiles : new String[][] {{}, {"local"}, {"test"}}) {
                assertThatThrownBy(() -> PaymentConfiguration.validate(properties, profiles))
                        .as(String.join(" ", broken)).hasMessage(broken[3] + PaymentConfiguration.URL_RULE);
            }
        }
    }

    @Test
    void theBaseUrlMustBeAnOriginInEveryProfile() {
        for (String base : new String[] {"https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
                "https://sandbox.sslcommerz.com/x/", "https://sandbox.sslcommerz.com?a=b",
                "https://sandbox.sslcommerz.com/?a=b", "https://sandbox.sslcommerz.com#x",
                "https://sandbox.sslcommerz.com/#"}) {
            var properties = properties(base, "store", SECRET, "https://api", List.of("https://b"));
            for (String[] profiles : new String[][] {{}, {"local"}, {"test"}}) {
                assertThatThrownBy(() -> PaymentConfiguration.validate(properties, profiles)).as(base)
                        .hasMessage(PaymentConfiguration.BASE_URL + PaymentConfiguration.ORIGIN_RULE)
                        .message().doesNotContain("sslcommerz.com");
            }
        }
        for (String base : new String[] {"https://sandbox.sslcommerz.com", "https://sandbox.sslcommerz.com/",
                "http://127.0.0.1:9"}) {
            assertThatCode(() -> PaymentConfiguration.validate(properties(base, "store", SECRET, "https://api",
                    List.of("https://b")), "test")).as(base).doesNotThrowAnyException();
        }
    }

    @Test
    void theCallbackBaseUrlMustBeAnOriginInEveryProfile() {
        for (String callback : new String[] {"https://api.mediwish.test/api", "https://api.mediwish.test/x/",
                "https://api.mediwish.test?a=b", "https://api.mediwish.test/?", "https://api.mediwish.test#x",
                "https://api.mediwish.test/#"}) {
            var properties = properties("https://a", "store", SECRET, callback, List.of("https://b"));
            for (String[] profiles : new String[][] {{}, {"local"}, {"test"}}) {
                assertThatThrownBy(() -> PaymentConfiguration.validate(properties, profiles)).as(callback)
                        .hasMessage(PaymentConfiguration.CALLBACK_BASE_URL + PaymentConfiguration.ORIGIN_RULE)
                        .message().doesNotContain("mediwish.test");
            }
        }
        for (String callback : new String[] {"https://api.mediwish.test", "https://api.mediwish.test/",
                "http://callback.mediwish.test", "http://127.0.0.1:18115"}) {
            assertThatCode(() -> PaymentConfiguration.validate(properties("https://a", "store", SECRET, callback,
                    List.of("https://b")), "test")).as(callback).doesNotThrowAnyException();
        }
    }

    @Test
    void bothTimeoutsMustBePositiveBeforeTheGatewayIsBuilt() {
        var settings = new PaymentProperties.Sslcommerz("https://a", "store", SECRET, List.of("https://b"));
        for (Duration bad : new Duration[] {null, Duration.ZERO, Duration.ofSeconds(-1)}) {
            var connect = new PaymentProperties(bad, Duration.ofSeconds(20), "https://api", settings);
            var provider = new PaymentProperties(Duration.ofSeconds(5), bad, "https://api", settings);
            assertThatThrownBy(() -> PaymentConfiguration.validate(connect))
                    .hasMessage(PaymentConfiguration.CONNECT_TIMEOUT + PaymentConfiguration.POSITIVE_RULE);
            assertThatThrownBy(() -> new PaymentConfiguration().sslCommerzGateway(provider))
                    .hasMessage(PaymentConfiguration.PROVIDER_TIMEOUT + PaymentConfiguration.POSITIVE_RULE);
        }
    }

    @Test
    void theStartCheckRunsTheRulesBeforeTheWebServer() {
        var check = new PaymentConfiguration.StartCheck(properties("", "store", SECRET, "http://a", List.of("http://b")),
                new String[] {"test"});
        assertThat(check.getPhase()).isLessThan(org.springframework.boot.web.server.context.WebServerApplicationContext
                .START_STOP_LIFECYCLE_PHASE);
        assertThatThrownBy(check::start).hasMessage(PaymentConfiguration.BASE_URL + PaymentConfiguration.REQUIRED_RULE);
        assertThat(check.isRunning()).isFalse();
    }

    private static void refused(PaymentProperties properties, String setting) {
        assertThatThrownBy(() -> PaymentConfiguration.validate(properties, "test"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage(setting + PaymentConfiguration.REQUIRED_RULE)
                .message().doesNotContain(SECRET);
    }

    private static PaymentProperties properties(String baseUrl, String storeId, String password, String callback,
                                                List<String> origins) {
        return new PaymentProperties(Duration.ofSeconds(5), Duration.ofSeconds(20), callback,
                new PaymentProperties.Sslcommerz(baseUrl, storeId, password, origins));
    }
}
