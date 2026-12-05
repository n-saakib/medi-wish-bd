package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestApplication;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.ROUTE;
import static bd.mediwish.catalog.PublicCartQuoteIT.cart;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.invalidBodies;
import static bd.mediwish.catalog.PublicCartQuoteIT.padded;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCartQuoteIT.post;
import static bd.mediwish.catalog.PublicCartQuoteIT.postTextPlain;
import static bd.mediwish.catalog.PublicCartQuoteIT.quote;
import static bd.mediwish.catalog.PublicCartQuoteIT.quoted;
import static bd.mediwish.catalog.PublicCartQuoteIT.rawLines;
import static bd.mediwish.catalog.PublicCartQuoteIT.unknownLines;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 23 T6 backend regression, security and recovery guards for {@code POST /api/cart/quote} over real HTTP and
 * PostgreSQL: R-1 (no pack conversion), R-2 (no row changes), R-3 (replay), S-1 (oversized and nested bodies), S-2
 * (logs), Rec-1 (API restart) and Rec-2 (database outage through a disconnectable proxy). C-1 lives in
 * {@code ConcurrentCartQuoteIT}. Every assertion reads the raw JSON, so the class compiles without any production cart
 * class.
 *
 * <p>Written test-first. Before T4 wires the route, every case fails on its first quote: an anonymous {@code POST}
 * without a CSRF token answers {@code 403 ACCESS_DENIED} from the CSRF filter (not {@code 401}), and a {@code GET}
 * answers {@code 401 AUTHENTICATION_REQUIRED}. Each case therefore asserts the quote status first. Each case owns its
 * schema and application.
 */
@Tag("integration")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
class PublicCartRegressionIT {

    // R-1
    @Test
    void aBoxOfStripsIsPricedPerSaleUnitWithoutPackConversion() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Cart pack " + token());
            var box = listed(api, admin, "MEDICINE", id(category), Map.of("name", "Box " + word(),
                    "saleUnit", "Box of 50 strips"), "450.00");

            var quote = quote(api, cart(List.of(line(box.get("id"), 2))));

            var priced = items(quote, "lines").getFirst();
            assertThat(priced).containsEntry("quantity", 2).containsEntry("lineTotal", "900.00")
                    .containsEntry("lineSaving", "0.00");
            assertThat(object(priced.get("product"))).containsEntry("saleUnit", "Box of 50 strips");
            assertThat(object(priced.get("price"))).containsEntry("price", "450.00");
            assertThat(object(quote.get("summary"))).containsEntry("items", "900.00");
        }
    }

    // R-2
    @Test
    void quotingAndRejectedQuotesChangeNoRowInAnyTable() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Cart rows " + token());
            var product = listed(api, admin, "MEDICINE", id(category), Map.of("name", "Rows " + word()), "64.00");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            var unpriced = draft(api, admin, "EQUIPMENT", id(category), Map.of());
            String v = (String) product.get("id");
            var valid = cart(List.of(line(v, 3), line(unpriced.get("id"), 1), line(UUID.randomUUID().toString(), 1)));
            quote(api, valid);                                                                   // status first

            String before = fingerprints(api);
            assertThat(cartRows(api)).as("account cart rows before").isZero();
            quote(api, valid);
            quote(api, cart(List.of()));
            var invalid = new ArrayList<Object>(invalidBodies(v, word()));
            invalid.add(padded(cart(unknownLines(MAX_LINES, 99))));                              // over 16 KiB
            for (Object body : invalid) assertError(post(api, body), 400, "INVALID_REQUEST");
            assertError(postTextPlain(api, valid), 415, "INVALID_REQUEST");
            assertThat(fingerprints(api)).as("no table changed").isEqualTo(before);
            // E1: the guest quote stores no cart. Ticket 24's account cart tables exist but stay empty.
            assertThat(cartRows(api)).as("account cart rows after").isZero();
        }
    }

    private static long cartRows(DiscountTestApi api) throws Exception {
        return api.database().single("SELECT (SELECT count(*) FROM cart_lines) + (SELECT count(*) FROM cart_merges)",
                Long.class);
    }

    // R-3
    @Test
    void aReplayedQuoteReturnsTheSameBodyAndChangesNothing() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Cart replay " + token());
            var product = listed(api, admin, "MEDICINE", id(category), Map.of("name", "Replay " + word()), "12.50");
            var body = cart(List.of(line(product.get("id"), 1), line(UUID.randomUUID().toString(), 2)));
            var first = post(api, body);
            quoted(first);

            String before = fingerprints(api);
            for (int i = 0; i < 3; i++) {
                var replay = post(api, body);
                quoted(replay);
                assertThat(replay.body()).as("replay %d", i + 1).isEqualTo(first.body());
            }
            assertThat(fingerprints(api)).as("replays changed no table").isEqualTo(before);
            assertThat(items(quote(api, body), "lines").getFirst()).containsEntry("quantity", 1);
        }
    }

    // S-1
    @Test
    @Tag("security")
    void oversizedAndDeeplyNestedBodiesAreBoundedAndNeverEchoed() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Cart nesting " + token());
            var product = listed(api, admin, "MEDICINE", id(category), Map.of("name", "Nest " + word()), "20.00");
            String v = (String) product.get("id");
            quote(api, cart(List.of(line(v, 1))));                                                 // status first

            String m = word();
            String valid = encode(cart(List.of(line(v, 1))));
            var bodies = new ArrayList<String>();
            bodies.add(rawLines("{\"productId\":\"" + m.repeat(1_700) + "\",\"quantity\":1}"));  // 17,000 letters
            bodies.add(valid.substring(0, valid.length() - 1) + " ".repeat(17 * 1024) + "}");     // valid, over 16 KiB
            // Beyond Jackson's StreamReadConstraints nesting depth, still under 16 KiB: unreadable JSON.
            String deep = "{\"lines\":" + "[".repeat(2_000) + "\"" + m + "\"" + "]".repeat(2_000) + "}";
            assertThat(deep.length()).isLessThan(16 * 1024);
            bodies.add(deep);
            // Shallow nesting, readable JSON: rejected by the line and id checks.
            bodies.add("{\"lines\":" + "[".repeat(50) + "{\"productId\":\"" + m + "\",\"quantity\":1}"
                    + "]".repeat(50) + "}");
            bodies.add(rawLines("{\"productId\":" + ("{\"" + m + "\":").repeat(50) + "1" + "}".repeat(50)
                    + ",\"quantity\":1}"));
            bodies.add(rawLines("{\"productId\":\"" + v + "\",\"quantity\":" + "[".repeat(50) + "1"
                    + "]".repeat(50) + "}"));
            for (String invalid : bodies) {
                var response = post(api, invalid);
                assertError(response, 400, "INVALID_REQUEST");
                assertOmits(response, List.of(m));
            }
        }
    }

    // S-2
    @Test
    @Tag("security")
    void logsOmitProductIdsNamesAndRejectedValues(CapturedOutput output) throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            String prefix = "Cartlog " + token() + " ";
            var category = category(api, admin, prefix + "category");
            var first = listed(api, admin, "MEDICINE", id(category), Map.of("name", prefix + "one"), "70.00");
            var second = listed(api, admin, "EQUIPMENT", id(category), Map.of("name", prefix + "two"), "40.00");
            api.discount(admin, "PRODUCT", id(first), "PERCENTAGE", "10", TODAY, null);
            var hidden = draft(api, admin, "MEDICINE", id(category), Map.of("name", prefix + "draft"));
            String unknown = UUID.randomUUID().toString();
            String v = (String) first.get("id");
            String w = word();

            quote(api, cart(List.of(line(v, 2), line(second.get("id"), 1), line(hidden.get("id"), 1),
                    line(unknown, 1))));
            for (Object invalid : List.of(
                    rawLines("{\"productId\":\"" + v + "\",\"quantity\":1,\"price\":\"" + w + "\"}"),
                    rawLines("{\"productId\":\"" + v + "\",\"quantity\":1,\"" + w + "\":1}"),
                    rawLines("{\"productId\":\"" + unknown + "\",\"quantity\":0}"),
                    cart(List.of(line(second.get("id"), 1), line(second.get("id"), 1))),
                    "{\"lines\":[{\"productId\":\"" + w)) {
                assertError(post(api, invalid), 400, "INVALID_REQUEST");
            }
            for (Object invalid : invalidBodies(v, w)) assertError(post(api, invalid), 400, "INVALID_REQUEST");
            assertError(post(api, padded(cart(List.of(line(v, 1), line(second.get("id"), 1))))), 400,
                    "INVALID_REQUEST");
            assertError(postTextPlain(api, cart(List.of(line(v, 1)))), 415, "INVALID_REQUEST");

            // Positive control: request logging reached the captured output, so the omission check is meaningful.
            assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(prefix, v,
                    (String) second.get("id"), (String) hidden.get("id"), unknown, w));
        }
    }

    // Rec-1
    @Test
    @Tag("recovery")
    void aQuoteAfterAnApiRestartReturnsTheSameBody() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Cart restart " + token());
            var product = listed(api, admin, "MEDICINE", id(category), Map.of("name", "Restart " + word()), "55.00");
            api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "20", TODAY, null);
            var body = cart(List.of(line(product.get("id"), 2), line(UUID.randomUUID().toString(), 1)));
            var before = post(api, body);
            quoted(before);

            api.restart(TODAY);

            var after = post(api, body);
            quoted(after);
            assertThat(after.body()).isEqualTo(before.body());
        }
    }

    // Rec-2
    @Test
    @Tag("recovery")
    void aDatabaseOutageIsABoundedInternalErrorAndTheQuoteRecoversWithoutRestart() throws Exception {
        try (var api = DiscountTestApi.start();
             var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 3), MovableDiscountCalendar.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Cart outage " + token());
            var product = listed(api, admin, "MEDICINE", id(category), Map.of("name", "Outage " + word()), "48.00");
            api.discount(admin, "PRODUCT", id(product), "FLAT", "8.00", TODAY, null);
            String json = encode(cart(List.of(line(product.get("id"), 3), line(UUID.randomUUID().toString(), 1))));
            var headers = Map.of("Content-Type", "application/json");
            var before = proxied.send("POST", ROUTE, headers, json);
            quoted(before);

            proxy.disconnect();
            try {
                var failed = proxied.send("POST", ROUTE, headers, json);
                assertError(failed, 500, "INTERNAL_ERROR");
                assertThat(failed.headers().allValues("Set-Cookie")).isEmpty();
                assertOmits(failed, List.of((String) product.get("id")));
            } finally {
                proxy.reconnect();
            }

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", ROUTE, headers, json);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            quoted(recovered);
            assertThat(recovered.body()).isEqualTo(before.body());
        }
    }

    /**
     * The row count and content hash of every table in this run's schema, as one JSON text (the backend port of the
     * browser suite's {@code tableFingerprints}). Equal texts before and after prove that no table was rewritten.
     */
    static String fingerprints(DiscountTestApi api) throws Exception {
        List<String> tables = api.database().query("SELECT table_name FROM information_schema.tables "
                + "WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name",
                result -> result.getString(1));
        assertThat(tables).isNotEmpty().allMatch(table -> table.matches("[a-z_][a-z0-9_]*"));
        String counts = tables.stream().map(table -> "SELECT '" + table + "' AS t, (SELECT count(*) || ':' || "
                + "coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') FROM " + table + " x) AS v")
                .collect(Collectors.joining(" UNION ALL "));
        return api.database().single("SELECT json_object_agg(t, v ORDER BY t)::text FROM (" + counts + ") fingerprints",
                String.class);
    }
}
