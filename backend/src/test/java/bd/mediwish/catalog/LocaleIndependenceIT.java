package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.PublicCartQuoteIT.cart;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 IT-65-03 (AC4, AC8): the data an API returns does not depend on the language. With the default language
 * Bangla, the same read under {@code Accept-Language: bn}, {@code en} and no header returns bodies that are byte-equal
 * apart from the per-response request ID and the generation time stamps: a Product, a cart quote, a staff Order detail,
 * a report summary, the catalog export as CSV and XLSX and the report CSV. Headers, file names, money and date formats
 * are the same and no Bengali digit appears in any of them.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-65-03 API data and exports are locale independent (@cross-22-65, @cross-51-65)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LocaleIndependenceIT {
    private static final Pattern VOLATILE = Pattern.compile(
            "\"(requestId|asOf|dataAsOf|generatedAt)\":\"[^\"]*\"");
    /** A time stamp as the report CSV writes it ({@code generatedAt}, {@code dataAsOf}, {@code asOf}). */
    private static final Pattern CSV_TIME = Pattern.compile(
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(\\+06:00|Z)");
    private static final Pattern BENGALI_DIGIT = Pattern.compile("[\\u09E6-\\u09EF]");
    private static final List<String> LANGUAGES = java.util.Arrays.asList("bn", "en", null);

    private DiscountTestApi api;
    private CatalogTestApi.Actor admin;
    private String productId;
    private String orderId;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        api.application().restart(Map.of("app.i18n.default-locale", "bn"));
        api.today(TODAY);
        var checkout = new CheckoutApi(api);
        admin = api.actor("ADMIN");
        var shelf = PublicCatalogIT.category(api, admin, "Locale shelf " + PublicCatalogIT.token());
        var product = PublicCatalogIT.listed(api, admin, "MEDICINE", id(shelf),
                Map.of("name", "Locale Napa " + PublicCatalogIT.token()), "70.50");
        productId = (String) product.get("id");
        orderId = new ManualReviewTestApi(checkout).plain(api.actor("CUSTOMER")).id();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @DisplayName("IT-65-03 JSON reads are byte-equal across languages apart from request ID and generation times")
    void jsonBodiesDoNotDependOnTheLanguage() throws Exception {
        var reads = new java.util.LinkedHashMap<String, Read>();
        reads.put("product", new Read("GET", "/api/products/" + productId, null, null));
        reads.put("cart quote", new Read("POST", PublicCartQuoteIT.ROUTE, null,
                encode(cart(List.of(line(productId, 2))))));
        reads.put("staff order detail", new Read("GET", CheckoutApi.STAFF_ORDERS + "/" + orderId, admin.token(), null));
        reads.put("report summary", new Read("GET", ReportTestApi.ROUTE + "?period=TODAY", admin.token(), null));
        for (var read : reads.entrySet()) {
            String baseline = null;
            for (String language : LANGUAGES) {
                var response = read.getValue().send(language);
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
    }

    @Test
    @DisplayName("IT-65-03 the catalog export CSV and XLSX keep their headers, file names and cells in every language")
    void catalogExportsDoNotDependOnTheLanguage() throws Exception {
        for (String format : List.of("csv", "xlsx")) {
            HttpResponse<byte[]> baseline = null;
            for (String language : LANGUAGES) {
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
    }

    @Test
    @DisplayName("IT-65-03 the report CSV keeps its header, file name and values in every language")
    void reportCsvDoesNotDependOnTheLanguage() throws Exception {
        List<String> texts = new ArrayList<>();
        HttpResponse<byte[]> baseline = null;
        for (String language : LANGUAGES) {
            var response = download(ReportTestApi.EXPORT_ROUTE + "?period=TODAY", language);
            String where = "report CSV with Accept-Language " + language;
            assertThat(response.statusCode()).as(where).isEqualTo(200);
            if (baseline == null) baseline = response;
            assertThat(response.headers().allValues("Content-Type")).as(where)
                    .isEqualTo(baseline.headers().allValues("Content-Type"));
            assertThat(response.headers().allValues("Content-Disposition")).as(where)
                    .isEqualTo(baseline.headers().allValues("Content-Disposition"));
            String text = new String(response.body(), java.nio.charset.StandardCharsets.UTF_8);
            assertThat(BENGALI_DIGIT.matcher(text).find()).as(where + " Bengali digit").isFalse();
            texts.add(CSV_TIME.matcher(text).replaceAll("<time>"));
        }
        assertThat(texts).as("report CSV apart from time stamps").containsOnly(texts.getFirst());
    }

    /** One read of the API, repeated with each language. */
    private final class Read {
        private final String method;
        private final String path;
        private final String token;
        private final String body;

        Read(String method, String path, String token, String body) {
            this.method = method;
            this.path = path;
            this.token = token;
            this.body = body;
        }

        HttpResponse<String> send(String language) throws Exception {
            var headers = new HashMap<String, String>();
            if (token != null) headers.put("Authorization", "Bearer " + token);
            if (language != null) headers.put("Accept-Language", language);
            if (body != null) headers.put("Content-Type", "application/json");
            return api.application().send(method, path, headers, body);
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
}
