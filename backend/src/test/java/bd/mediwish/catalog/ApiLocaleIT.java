package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.UUID;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.PublicCartQuoteIT.cart;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 IT-65-01 (AC3, narrowed): the error envelope under each {@code Accept-Language} on every error path of the
 * API (controller validation, security filter, role check, unknown resource, the error page and a domain conflict).
 * The application runs with {@code app.i18n.default-locale=bn}. Status, {@code code}, the key set, the content type and
 * the request ID are the same in every locale; only {@code message} follows the locale: the Bangla bundle value for an
 * absent, {@code bn}, unmatched ({@code fr}) or malformed header and the English value for {@code en}. Until T4 adds
 * {@code messages_bn.properties} and the resolution in {@code ApiErrors}, the Bangla bundle check and every Bangla
 * expectation fail.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-65-01 error envelope under each locale (@cross-03-65, @cross-14-65, @cross-25-65)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ApiLocaleIT {
    /** {@code null} sends no header at all ({@code java.net.http} adds none). */
    private static final List<String> LANGUAGES = java.util.Arrays.asList(null, "bn", "en", "fr", ";;q=x");
    private static final Pattern BENGALI = Pattern.compile("\\p{InBengali}");
    private static final Locale BANGLA = Locale.forLanguageTag("bn");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor customer;
    private String product;

    @FunctionalInterface
    private interface Call {
        HttpResponse<String> with(String language) throws Exception;
    }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        api.application().restart(Map.of("app.i18n.default-locale", "bn"));
        api.today(TODAY);
        checkout = new CheckoutApi(api);
        customer = api.actor("CUSTOMER");
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @DisplayName("IT-65-01 the Bangla bundle exists and differs from the English one for the codes this case uses")
    void theBanglaBundleHoldsBanglaText() {
        for (String code : List.of("INVALID_REQUEST", "AUTHENTICATION_REQUIRED", "ACCESS_DENIED", "NOT_FOUND",
                "PLACEMENT_CONFLICT")) {
            assertThat(bangla(code)).as("bn " + code).matches(text -> BENGALI.matcher(text).find());
            assertThat(bangla(code)).as("bn differs from en " + code).isNotEqualTo(english(code));
        }
    }

    @Test
    @DisplayName("IT-65-01 every error path answers the same status, code, keys, type and request ID in every locale")
    void everyErrorPathChangesOnlyTheMessage() throws Exception {
        var conflict = conflictCall();
        var paths = new LinkedHashMap<String, Object[]>();
        paths.put("controller validation", new Object[]{400, "INVALID_REQUEST",
                (Call) language -> call("POST", PublicCartQuoteIT.ROUTE, null, language, "{\"lines\": 5}")});
        paths.put("security filter", new Object[]{401, "AUTHENTICATION_REQUIRED",
                (Call) language -> call("GET", "/api/staff/products", null, language, null)});
        paths.put("role check", new Object[]{403, "ACCESS_DENIED",
                (Call) language -> call("GET", "/api/staff/products", customer.token(), language, null)});
        paths.put("unknown resource", new Object[]{404, "NOT_FOUND",
                (Call) language -> call("GET", "/api/products/" + UUID.randomUUID(), null, language, null)});
        paths.put("error page", new Object[]{400, "INVALID_REQUEST",
                (Call) language -> call("POST", "/api/user/me/%2e%2e/me/closure", customer.token(), language, "{}")});
        paths.put("domain conflict", new Object[]{409, "PLACEMENT_CONFLICT", conflict});

        for (var path : paths.entrySet()) {
            int status = (Integer) path.getValue()[0];
            String code = (String) path.getValue()[1];
            var call = (Call) path.getValue()[2];
            List<String> keys = null;
            String contentType = null;
            for (String language : LANGUAGES) {
                var response = call.with(language);
                String where = path.getKey() + " with Accept-Language " + language;
                assertThat(response.statusCode()).as(where).isEqualTo(status);
                var body = json(response);
                assertThat(body).as(where).containsEntry("code", code);
                assertThat(body.get("requestId")).as(where).isEqualTo(
                        response.headers().firstValue("X-Request-ID").orElseThrow());
                assertThat(response.body().getBytes(StandardCharsets.UTF_8)).as(where + " body bytes")
                        .hasSizeLessThan(512);
                var thisKeys = new ArrayList<>(body.keySet());
                var thisType = response.headers().firstValue("Content-Type").orElseThrow();
                assertThat(thisType).as(where).startsWith("application/json");
                if (keys == null) {
                    keys = thisKeys;
                    contentType = thisType;
                }
                assertThat(thisKeys).as(where + " keys").isEqualTo(keys);
                assertThat(thisType).as(where + " content type").isEqualTo(contentType);
                String expected = "en".equals(language) ? english(code) : bangla(code);
                assertThat(body.get("message")).as(where + " message").isEqualTo(expected);
            }
        }
    }

    @Test
    @DisplayName("IT-65-01 positive control: valid input is 2xx in every locale")
    void validInputSucceedsInEveryLocale() throws Exception {
        for (String language : LANGUAGES) {
            var response = call("POST", PublicCartQuoteIT.ROUTE, null, language,
                    encode(cart(List.of(line(product, 1)))));
            assertThat(response.statusCode()).as("quote with Accept-Language " + language).isEqualTo(200);
        }
    }

    /** A placement id reused with other details, in the same guest session, with the given language. */
    private Call conflictCall() throws Exception {
        var guest = checkout.guest();
        var lines = List.of(line(product, 1));
        var first = checkout.body(UUID.randomUUID(), lines);
        CheckoutApi.placed(checkout.placeGuest(guest, first), 201, true);
        var changed = new LinkedHashMap<>(first);
        changed.put("address", CheckoutApi.address());
        return language -> {
            var headers = new HashMap<>(CheckoutApi.csrfHeaders(guest.csrf(), guest.binding()));
            headers.put("Content-Type", "application/json");
            if (language != null) headers.put("Accept-Language", language);
            return api.application().send("POST", CheckoutApi.GUEST_ORDERS, headers, encode(changed));
        };
    }

    private HttpResponse<String> call(String method, String path, String token, String language, String body)
            throws Exception {
        var headers = new HashMap<String, String>();
        if (token != null) headers.put("Authorization", "Bearer " + token);
        if (language != null) headers.put("Accept-Language", language);
        if (body != null) headers.put("Content-Type", "application/json");
        return api.application().send(method, path, headers, body);
    }

    private static String english(String code) {
        return ResourceBundle.getBundle("messages", Locale.ROOT).getString("error." + code);
    }

    private static String bangla(String code) {
        return ResourceBundle.getBundle("messages", BANGLA).getString("error." + code);
    }
}
