package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.PublicCartQuoteIT.cart;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 language rules over real HTTP and PostgreSQL, on one application that runs with
 * {@code app.i18n.default-locale=bn}, a lookup limit of 1000 per client and of 2 per Tracking Number and client
 * (no test but {@code guestLookupSharesOneLimiterBucket} may look up a guest Order more than twice).
 *
 * <p>IT-65-01: the error envelope differs between languages only in {@code message}. IT-65-03: data and exports do not
 * depend on the language. IT-65-04: {@code Accept-Language} is untrusted input. IT-65-05: Bengali digits (U+09E6 to
 * U+09EF) are accepted only in typed numeric fields and stored as Latin digits; passwords, search text and every other
 * text are never changed, so a search for {@code Napa ৫০০} finds no Product named {@code Napa 500} (recorded
 * limitation). Refund and collection amounts are not part of these cases.
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ApiLocaleIT {
    /** {@code null} sends no header at all ({@code java.net.http} adds none). */
    private static final List<String> LANGUAGES = Arrays.asList(null, "bn", "en", "fr", ";;q=x");
    private static final List<String> DATA_LANGUAGES = Arrays.asList("bn", "en", null);
    private static final Pattern BENGALI = Pattern.compile("\\p{InBengali}");
    private static final Pattern BENGALI_DIGIT = Pattern.compile("[\\u09E6-\\u09EF]");
    private static final Locale BANGLA = Locale.forLanguageTag("bn");
    /** A value no real header, path or message contains: it must never appear in a log line or a response. */
    private static final String MARKER = "zq9marker";
    private static final Pattern CODE = Pattern.compile("\"code\":\"([A-Z_]+)\"");
    private static final Pattern MESSAGE = Pattern.compile("\"message\":\"((?:[^\"\\\\]|\\\\.)*)\"");
    private static final Pattern VOLATILE = Pattern.compile(
            "\"(requestId|asOf|dataAsOf|generatedAt)\":\"[^\"]*\"");
    /** A time stamp as the report CSV writes it ({@code generatedAt}, {@code dataAsOf}, {@code asOf}). */
    private static final Pattern CSV_TIME = Pattern.compile(
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(\\+06:00|Z)");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor admin;
    private CatalogTestApi.Actor customer;
    private String product;

    @FunctionalInterface
    private interface Call {
        HttpResponse<String> with(String language) throws Exception;
    }

    /** One read of the API, repeated with each language. */
    private record Read(String method, String path, String token, String body) {}

    /** What the raw socket read: status, header lines (lower-cased names) and the body text. */
    private record Raw(int status, List<String> headers, String body) {
        String code() {
            Matcher matcher = CODE.matcher(body);
            return matcher.find() ? matcher.group(1) : null;
        }

        String message() {
            Matcher matcher = MESSAGE.matcher(body);
            return matcher.find() ? matcher.group(1) : null;
        }
    }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        // Two lookups of one Tracking Number are allowed from one address; the harness default of 1000 is lowered.
        api.application().restart(Map.of("app.i18n.default-locale", "bn",
                "app.guest-orders.lookup-limits.per-client", "1000",
                "app.guest-orders.lookup-limits.per-tracking-number-and-client", "2"));
        api.today(TODAY);
        checkout = new CheckoutApi(api);
        admin = api.actor("ADMIN");
        customer = api.actor("CUSTOMER");
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @Tag("contract")
    @DisplayName("IT-65-01 @cross-03-65 @cross-14-65 @cross-25-65 every error path answers the same status, code, keys, "
            + "type and request ID in every locale")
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
            assertThat(bangla(code)).as("bn " + code).matches(text -> BENGALI.matcher(text).find());
            assertThat(bangla(code)).as("bn differs from en " + code).isNotEqualTo(english(code));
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
    @Tag("security")
    @DisplayName("IT-65-04 @cross-03-65 @cross-14-65 odd, oversized, injected and repeated Accept-Language headers "
            + "never cause a 5xx")
    void untrustedValuesAreAnsweredLikeNoHeaderOrRefused(CapturedOutput output) throws Exception {
        for (String path : List.of("/api/products/" + UUID.randomUUID(), "/api/staff/products")) {
            var baseline = raw(path, List.of());
            assertThat(baseline.status()).as("baseline " + path).isIn(401, 404);
            assertThat(baseline.code()).isNotNull();
            assertThat(raw(path, List.of("Accept-Language: en")).status()).as("control en " + path)
                    .isEqualTo(baseline.status());

            var cases = new LinkedHashMap<String, List<String>>();
            cases.put("garbage", List.of("Accept-Language: " + MARKER + ";;q=x"));
            cases.put("empty", List.of("Accept-Language: "));
            cases.put("star and bad weight", List.of("Accept-Language: *;q=, " + MARKER + ";q=9.9"));
            cases.put("only separators", List.of("Accept-Language: ,,,;;;==="));
            cases.put("non-ASCII bytes", List.of("Accept-Language: " + MARKER + "\u00e9\u00ff"));
            cases.put("control characters", List.of("Accept-Language: bn\u0001\u0002" + MARKER));
            cases.put("NUL", List.of("Accept-Language: bn\u0000" + MARKER));
            cases.put("bare CR", List.of("Accept-Language: bn\rX-Injected: " + MARKER));
            cases.put("obsolete line folding", List.of("Accept-Language: bn\r\n X-Injected: " + MARKER));
            cases.put("encoded line break", List.of("Accept-Language: bn%0d%0aX-Injected:" + MARKER));
            cases.put("8 KB value", List.of("Accept-Language: " + MARKER + "a".repeat(8 * 1024)));
            cases.put("64 KB value", List.of("Accept-Language: " + MARKER + "a".repeat(64 * 1024)));
            cases.put("repeated", List.of("Accept-Language: bn", "Accept-Language: en", "Accept-Language: " + MARKER));
            cases.put("many repeated", Collections.nCopies(200, "Accept-Language: bn;q=0.5"));
            for (var attempt : cases.entrySet()) {
                String where = attempt.getKey() + " on " + path;
                var answer = raw(path, attempt.getValue());
                assertThat(answer.status()).as(where).isLessThan(500);
                if (answer.status() == baseline.status()) {
                    assertThat(answer.code()).as(where + " code").isEqualTo(baseline.code());
                    assertThat(answer.message()).as(where + " message").isEqualTo(baseline.message());
                } else {
                    assertThat(answer.status()).as(where).isIn(400, 431);
                }
                assertThat(answer.headers()).as(where + " headers").noneMatch(line ->
                        line.startsWith("x-injected") || line.startsWith("set-cookie"));
                assertThat(answer.body()).as(where + " body").doesNotContain(MARKER);
                assertThat(String.join("\n", answer.headers())).as(where).doesNotContain(MARKER);
            }
        }
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=").doesNotContain(MARKER);
    }

    @Test
    @Tag("regression")
    @DisplayName("IT-65-03 @cross-22-65 @cross-51-65 API data and exports are the same in every language")
    void dataAndExportsDoNotDependOnTheLanguage() throws Exception {
        var shelf = PublicCatalogIT.category(api, admin, "Locale shelf " + token());
        var listed = PublicCatalogIT.listed(api, admin, "MEDICINE", id(shelf),
                Map.of("name", "Locale Napa " + token()), "70.50");
        String productId = (String) listed.get("id");
        String orderId = new ManualReviewTestApi(checkout).plain(api.actor("CUSTOMER")).id();

        var reads = new LinkedHashMap<String, Read>();
        reads.put("product", new Read("GET", "/api/products/" + productId, null, null));
        reads.put("cart quote", new Read("POST", PublicCartQuoteIT.ROUTE, null,
                encode(cart(List.of(line(productId, 2))))));
        reads.put("staff order detail", new Read("GET", CheckoutApi.STAFF_ORDERS + "/" + orderId, admin.token(), null));
        reads.put("report summary", new Read("GET", ReportTestApi.ROUTE + "?period=TODAY", admin.token(), null));
        for (var read : reads.entrySet()) {
            String baseline = null;
            // The cart quote is also sent with an unmatched and a malformed header: valid input is 2xx in every locale.
            for (String language : read.getKey().equals("cart quote") ? LANGUAGES : DATA_LANGUAGES) {
                var request = read.getValue();
                var response = call(request.method(), request.path(), request.token(), language, request.body());
                String where = read.getKey() + " with Accept-Language " + language;
                assertThat(response.statusCode()).as(where).isEqualTo(200);
                assertThat(response.headers().firstValue("Content-Type").orElseThrow()).as(where)
                        .startsWith("application/json");
                assertThat(BENGALI_DIGIT.matcher(response.body()).find()).as(where + " Bengali digit").isFalse();
                String normalised = VOLATILE.matcher(response.body()).replaceAll("\"$1\":\"\"");
                if (baseline == null) baseline = normalised;
                assertThat(normalised).as(where).isEqualTo(baseline);
            }
        }

        for (String format : List.of("csv", "xlsx")) {
            HttpResponse<byte[]> baseline = null;
            for (String language : DATA_LANGUAGES) {
                var response = download(CatalogExportIT.EXPORT + "?format=" + format, language);
                String where = format + " with Accept-Language " + language;
                assertThat(response.statusCode()).as(where).isEqualTo(200);
                assertThat(response.headers().allValues("Content-Type")).as(where).hasSize(1);
                assertThat(response.headers().allValues("Content-Disposition")).as(where).hasSize(1);
                if (baseline == null) baseline = response;
                assertThat(response.headers().allValues("Content-Type")).as(where)
                        .isEqualTo(baseline.headers().allValues("Content-Type"));
                assertThat(response.headers().allValues("Content-Disposition")).as(where)
                        .isEqualTo(baseline.headers().allValues("Content-Disposition"));
                var rows = CatalogExportIT.parse(format, response.body());
                assertThat(rows.getFirst()).as(where + " header row").isEqualTo(CatalogExportIT.HEADER_NAMES);
                assertThat(rows).as(where + " cells").isEqualTo(CatalogExportIT.parse(format, baseline.body()));
                if (format.equals("csv")) {
                    assertThat(response.body()).as(where + " bytes").isEqualTo(baseline.body());
                }
            }
        }

        List<String> texts = new ArrayList<>();
        HttpResponse<byte[]> reportBaseline = null;
        for (String language : DATA_LANGUAGES) {
            var response = download(ReportTestApi.EXPORT_ROUTE + "?period=TODAY", language);
            String where = "report CSV with Accept-Language " + language;
            assertThat(response.statusCode()).as(where).isEqualTo(200);
            if (reportBaseline == null) reportBaseline = response;
            assertThat(response.headers().allValues("Content-Type")).as(where)
                    .isEqualTo(reportBaseline.headers().allValues("Content-Type"));
            assertThat(response.headers().allValues("Content-Disposition")).as(where)
                    .isEqualTo(reportBaseline.headers().allValues("Content-Disposition"));
            String text = new String(response.body(), StandardCharsets.UTF_8);
            assertThat(BENGALI_DIGIT.matcher(text).find()).as(where + " Bengali digit").isFalse();
            texts.add(CSV_TIME.matcher(text).replaceAll("<time>"));
        }
        assertThat(texts).as("report CSV apart from time stamps").containsOnly(texts.getFirst());
    }

    @Test
    @Tag("security")
    @DisplayName("IT-65-05 @cross-02-65 @cross-17-65 @cross-23-65 a mobile typed in Bengali digits is stored as Latin; "
            + "a password with Bengali digits opens only with the exact string")
    void aMobileIsNormalisedAndAPasswordNever(CapturedOutput output) throws Exception {
        String latin = mobile();
        String bengali = bengali(latin);
        String suffix = token().substring(0, 4);
        String exact = "Pw-" + bengali("123456") + "-" + suffix;
        String latinVariant = "Pw-123456-" + suffix;
        String username = "bd_" + token();

        var registered = register(username, bengali, exact);
        assertThat(registered.statusCode()).as("registration with Bengali digits").isEqualTo(201);
        assertThat(json(registered)).containsEntry("mobile", latin);
        assertThat(api.database().single("SELECT mobile FROM users WHERE username = ?", String.class, username))
                .as("stored mobile").isEqualTo(latin);

        var duplicate = register("bd_" + token(), latin, "Synthetic-" + token() + "-2");
        assertThat(duplicate.statusCode()).as("Latin registration of the same number").isEqualTo(409);
        assertThat(json(duplicate)).containsEntry("code", "DUPLICATE_USER");
        var duplicateBengali = register("bd_" + token(), bengali, "Synthetic-" + token() + "-3");
        assertThat(duplicateBengali.statusCode()).as("Bengali registration of the same number").isEqualTo(409);
        assertThat(json(duplicateBengali)).containsEntry("code", "DUPLICATE_USER");

        var identifiers = Map.of("Bengali-digit mobile", bengali, "Latin mobile", latin, "username", username);
        for (var identifier : identifiers.entrySet()) {
            assertThat(login(identifier.getValue(), exact).statusCode()).as("sign-in by " + identifier.getKey())
                    .isEqualTo(200);
        }
        for (var identifier : identifiers.entrySet()) {
            for (String password : List.of(exact + "x", latinVariant)) {
                String where = (password.equals(latinVariant) ? "Latin-digit variant of the password" : "wrong password")
                        + " with the " + identifier.getKey();
                var refused = login(identifier.getValue(), password);
                assertThat(refused.statusCode()).as(where).isEqualTo(401);
                assertThat(json(refused)).as(where).containsEntry("code", "AUTHENTICATION_FAILED");
            }
        }
        assertOmits("captured output", output.getAll(), List.of(latin, bengali, exact, latinVariant));
    }

    @Test
    @Tag("security")
    @DisplayName("IT-65-05 a staff price and a percent Discount typed in Bengali digits are stored as Latin and quote "
            + "the same")
    void pricesAndPercentDiscountsAreNormalised() throws Exception {
        var shelf = PublicCatalogIT.category(api, admin, "Digits shelf " + token());
        var typed = api.activeProduct(admin, id(shelf), "\u09ED\u09E6.\u09EB\u09E6");
        var plain = api.activeProduct(admin, id(shelf), "70.50");
        assertThat(api.get(admin, typed.get("id")).get("sellingPrice")).as("stored price").isEqualTo("70.50");

        var discount = api.discount(admin, "PRODUCT", UUID.fromString((String) typed.get("id")), "PERCENTAGE",
                "\u09E7\u09E6", TODAY, null);
        api.discount(admin, "PRODUCT", UUID.fromString((String) plain.get("id")), "PERCENTAGE", "10", TODAY, null);

        assertThat(new BigDecimal(String.valueOf(discount.get("value")))).as("stored percent")
                .isEqualByComparingTo("10");
        var typedPrice = PublicCatalogIT.priceRoute(api, typed.get("id"));
        assertThat(typedPrice).isEqualTo(PublicCatalogIT.priceRoute(api, plain.get("id")))
                .containsEntry("price", "63.45").containsEntry("saving", "7.05");
    }

    @Test
    @Tag("security")
    @DisplayName("IT-65-05 a Tracking Number typed in Bengali digits is the same Order and the same limiter bucket")
    void guestLookupSharesOneLimiterBucket(CapturedOutput output) throws Exception {
        String product = checkout.product("12.00");
        var placed = placeGuest(checkout, List.of(line(product, 1)), mobile());
        for (int tries = 0; tries < 5 && !hasDigit(placed.trackingNumber()); tries++) {
            placed = placeGuest(checkout, List.of(line(product, 1)), mobile());
        }
        String latin = placed.trackingNumber();
        String bengali = bengali(latin);
        assertThat(bengali).as("a Tracking Number with a digit to type in Bengali").isNotEqualTo(latin);

        open(checkout, latin, placed.password());
        assertThat(checkout.lookupGuest(bengali, placed.password()).statusCode()).as("Bengali-digit lookup")
                .isEqualTo(204);
        for (String third : List.of(latin, bengali)) {
            var refused = checkout.lookupGuest(third, placed.password());
            assertThat(refused.statusCode()).as("third lookup in either script").isEqualTo(429);
            assertThat(json(refused)).containsEntry("code", "TOO_MANY_ATTEMPTS");
            assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
        }
        assertOmits("captured output", output.getAll(), List.of(latin, bengali, placed.password()));
    }

    @Test
    @Tag("security")
    @DisplayName("IT-65-05 search text is not normalised: a digits-only Bengali query finds nothing the Latin one finds")
    void searchTextKeepsItsDigits() throws Exception {
        String token = token().toLowerCase(Locale.ROOT);
        var shelf = PublicCatalogIT.category(api, admin, "Search digits " + token);
        var product = PublicCatalogIT.listed(api, admin, "MEDICINE", id(shelf),
                Map.of("name", token + " Napa 500"), "70.00");
        String category = id(shelf).toString();

        // Digits-only queries keep the fuzzy tier out (under four characters), so a hit can only come from the
        // digits themselves; the category scope keeps every other Product out of the comparison.
        var control = SearchCatalogFixture.search(api, Map.of("q", "500", "categoryId", category));
        assertThat(SearchCatalogFixture.ids(control)).as("control: Latin digits").contains(product.get("id"));

        var typed = SearchCatalogFixture.post(api, Map.of("q", bengali("500"), "categoryId", category));
        assertThat(typed.statusCode()).as("Bengali-digit search").isEqualTo(200);
        var page = SearchCatalogFixture.assertSearchPage(json(typed), Map.of("categoryId", category));
        assertThat(SearchCatalogFixture.ids(page)).as("recorded limitation: the digits are not mapped")
                .doesNotContain(product.get("id"));

        // A mixed query is accepted as typed; whether it still matches by the shared word is the fuzzy tier's
        // business (word_similarity), so only the status is asserted here.
        var mixed = SearchCatalogFixture.post(api, Map.of("q", token + " Napa " + bengali("500")));
        assertThat(mixed.statusCode()).as("mixed-script search is accepted").isEqualTo(200);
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

    private HttpResponse<String> register(String username, String mobile, String password) throws Exception {
        return api.send("POST", "/api/auth/register", null, Map.of("username", username, "mobile", mobile,
                "email", username + "@example.test", "password", password));
    }

    private HttpResponse<String> login(String identifier, String password) throws Exception {
        return api.send("POST", "/api/auth/login", null, Map.of("identifier", identifier, "password", password));
    }

    private static String token() {
        return PublicCatalogIT.token();
    }

    private static boolean hasDigit(String text) {
        return text.chars().anyMatch(c -> c >= '0' && c <= '9');
    }

    /** Each Latin digit replaced by the Bengali digit of the same value (U+09E6 + n). */
    private static String bengali(String text) {
        var typed = new StringBuilder();
        for (char c : text.toCharArray()) typed.append(c >= '0' && c <= '9' ? (char) ('\u09E6' + (c - '0')) : c);
        return typed.toString();
    }

    /** A {@code GET} over a plain socket with exactly the given extra header lines; the answer is read to the end. */
    private Raw raw(String path, List<String> extraHeaders) throws IOException {
        var uri = api.application().uri("/");
        var request = new ByteArrayOutputStream();
        request.write(("GET " + path + " HTTP/1.1\r\nHost: " + uri.getHost() + ":" + uri.getPort() + "\r\n"
                + "Connection: close\r\nAccept: application/json\r\n").getBytes(StandardCharsets.ISO_8859_1));
        for (String header : extraHeaders) request.write((header + "\r\n").getBytes(StandardCharsets.ISO_8859_1));
        request.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
        try (var socket = new Socket()) {
            socket.connect(new InetSocketAddress(uri.getHost(), uri.getPort()), 5_000);
            socket.setSoTimeout(10_000);
            try {
                socket.getOutputStream().write(request.toByteArray());
                socket.getOutputStream().flush();
            } catch (IOException refusedWhileWriting) {
                // The server may close on an oversized request before it is all sent; read what it answered.
            }
            var answer = new ByteArrayOutputStream();
            try {
                socket.getInputStream().transferTo(answer);
            } catch (IOException reset) {
                // A reset after the status line is still an answer; an empty one fails below.
            }
            String text = answer.toString(StandardCharsets.UTF_8);
            assertThat(text).as("the server answered " + path).startsWith("HTTP/1.1 ");
            int status = Integer.parseInt(text.substring(9, 12));
            int split = text.indexOf("\r\n\r\n");
            String head = split < 0 ? text : text.substring(0, split);
            String body = split < 0 ? "" : text.substring(split + 4);
            var lines = head.lines().skip(1).map(line -> line.toLowerCase(Locale.ROOT)).toList();
            return new Raw(status, lines, body);
        }
    }

    private HttpResponse<byte[]> download(String pathAndQuery, String language) throws Exception {
        var request = HttpRequest.newBuilder(api.application().uri(pathAndQuery)).timeout(Duration.ofSeconds(30))
                .header("Authorization", "Bearer " + admin.token()).GET();
        if (language != null) request.header("Accept-Language", language);
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        }
    }

    private static String english(String code) {
        return ResourceBundle.getBundle("messages", Locale.ROOT).getString("error." + code);
    }

    private static String bangla(String code) {
        return ResourceBundle.getBundle("messages", BANGLA).getString("error." + code);
    }
}
