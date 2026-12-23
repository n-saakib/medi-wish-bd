package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.function.Executable;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.categoryActive;
import static bd.mediwish.catalog.PublicCatalogIT.details;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.catalog.PublicCatalogIT.publicImage;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Tickets 23 T5 to T7: the stateless guest cart quote {@code POST /api/cart/quote} over real HTTP and PostgreSQL:
 * shape and prices, staff edits, refusals that write nothing, statement count and largest answer, the Dhaka date and
 * the anonymous answer with its CORS preflights. Every assertion reads the raw JSON, so the class compiles without any
 * production cart class. The log and database outage checks are in {@code AccountCartRegressionIT}; the read during a
 * price commit is in {@code ConcurrentAccountCartIT}.
 *
 * <p>The class owns its schema. Every case seeds its own Products under a fresh {@link SearchCatalogFixture#word()},
 * so no case depends on another's rows or on method order; the case that moves the calendar resets it in
 * {@code finally}. The static request and expectation helpers are used by many other test classes.
 */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PublicCartQuoteIT {
    static final String ROUTE = "/api/cart/quote";
    /** The {@code test} profile's local frontend origin (SecurityConfiguration.LOCAL_ALLOWED_ORIGINS). */
    static final String FRONTEND_ORIGIN = "http://127.0.0.1:3000";
    // The frontend reads the quote with readJsonResponse(response, publicCatalogMaxJsonBytes = 256 * 1024).
    static final int FRONTEND_READ_LIMIT = 262_144;
    static final int MAX_LINES = 50;
    static final Set<String> QUOTE_KEYS = Set.of("lines", "summary", "pricedOn");
    static final Set<String> LINE_KEYS = Set.of("productId", "quantity", "status", "product", "price", "lineTotal",
            "lineSaving");
    static final Set<String> PRODUCT_KEYS = Set.of("name", "genericName", "saleUnit", "image");
    static final Set<String> SUMMARY_KEYS = Set.of("items", "saving", "availableLines", "unavailableLines");
    /** V2: Products with their category, Discount candidates, main images. */
    private static final long EXPECTED_STATEMENTS = 3;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private DiscountTestApi api;
    private CatalogTestApi.Actor admin;
    private Map<String, Object> shelf;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        admin = api.actor("ADMIN");
        shelf = category(api, admin, "Cart shelf " + token());
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1, T7 smoke, R-1 (no pack conversion), R-3 (the same request again)
    @Test
    @Tag("sanity")
    @Tag("contract")
    @Tag("security")
    @Tag("regression")
    void successShapeHoldsDiscountedPlainAndUnavailableLinesInRequestOrderAndAnEmptyCart() throws Exception {
        String w = word();
        var discounted = listedWithMrp(id(shelf), Map.of("name", w + " discounted"), "120.00", "150.00");
        var upload = image(api, admin, discounted.get("id"), ProductImageTestApi.png(3, 2), "Front " + w);
        api.discount(admin, "PRODUCT", id(discounted), "PERCENTAGE", "10", TODAY, null);
        var plain = listed(api, admin, "EQUIPMENT", id(shelf), Map.of("name", w + " plain"), "80.00");
        String unknown = UUID.randomUUID().toString();
        String upperCase = ((String) discounted.get("id")).toUpperCase(Locale.ROOT);

        var request = cart(List.of(line(plain.get("id"), 2), line(unknown, 3), line(upperCase, 1)));
        var response = post(api, request);
        var quote = quoted(response);

        var discountedPrice = new LinkedHashMap<String, Object>();
        discountedPrice.put("sellingPrice", "120.00");
        discountedPrice.put("mrp", "150.00");
        discountedPrice.put("price", "108.00");
        discountedPrice.put("saving", "12.00");
        discountedPrice.put("discount", Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "10"));
        assertThat(priceRoute(api, discounted.get("id"))).isEqualTo(discountedPrice);
        var plainPrice = PublicCatalogIT.price("80.00", "80.00", "0.00", null);
        // Lines in request order; the upper-case id comes back in canonical lower case.
        var expected = expectedQuote(TODAY, List.of(available(plain, 2, null, plainPrice), unavailable(unknown, 3),
                available(discounted, 1, publicImage(upload), discountedPrice)));
        assertThat(quote).isEqualTo(expected);
        assertThat(object(quote.get("summary"))).containsEntry("items", "268.00").containsEntry("saving", "12.00")
                .containsEntry("availableLines", 2).containsEntry("unavailableLines", 1);
        var lines = items(quote, "lines");
        assertThat(lines.get(0)).containsEntry("lineTotal", "160.00").containsEntry("lineSaving", "0.00");
        assertThat(object(lines.get(0).get("price"))).containsEntry("discount", null);
        assertThat(lines.get(1)).containsEntry("status", "UNAVAILABLE").containsEntry("product", null)
                .containsEntry("price", null).containsEntry("lineTotal", null).containsEntry("lineSaving", null);
        assertThat(lines.get(2)).containsEntry("productId", discounted.get("id"));
        assertThat(object(lines.get(2).get("product"))).doesNotContainKey("id");
        assertThat(object(lines.get(2).get("price"))).as("public price")
                .isEqualTo(priceRoute(api, discounted.get("id")));
        var again = post(api, request);
        quoted(again);
        assertThat(again.body()).as("same again").isEqualTo(response.body());

        // The Sale Unit is the unit of the price: no pack conversion.
        var box = listed(api, admin, "MEDICINE", id(shelf),
                Map.of("name", w + " Box", "saleUnit", "Box of 50 strips"), "450.00");
        var boxed = quote(api, cart(List.of(line(box.get("id"), 2))));
        var strips = items(boxed, "lines").getFirst();
        assertThat(strips).as("sale unit").containsEntry("quantity", 2).containsEntry("lineTotal", "900.00")
                .containsEntry("lineSaving", "0.00");
        assertThat(object(strips.get("product"))).as("sale unit").containsEntry("saleUnit", "Box of 50 strips");
        assertThat(object(strips.get("price"))).as("sale unit").containsEntry("price", "450.00");
        assertThat(object(boxed.get("summary"))).as("sale unit").containsEntry("items", "900.00");

        // An empty list is an empty quote for today; no line, zero sums.
        assertThat(quote(api, cart(List.of()))).isEqualTo(expectedQuote(TODAY, List.of()));
    }

    // IT-2
    @Test
    @Tag("contract")
    @Tag("security")
    void activeDiscountsRepriceEveryLineWithTheGreaterSavingAndPerUnitRounding() throws Exception {
        String w = word();
        var both = category(api, admin, "Cart greater " + token());
        var categoryWins = listed(api, admin, "MEDICINE", id(both), Map.of("name", w + " category"), "110.00");
        var productWins = listed(api, admin, "MEDICINE", id(both), Map.of("name", w + " product"), "510.00");
        api.discount(admin, "CATEGORY", id(both), "PERCENTAGE", "10", TODAY, null);
        api.discount(admin, "PRODUCT", id(categoryWins), "FLAT", "5.00", TODAY, null);         // category 11.00 wins
        api.discount(admin, "PRODUCT", id(productWins), "FLAT", "60.00", TODAY, null);         // product 60.00 wins
        var rounded = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " rounded"), "33.33");
        api.discount(admin, "PRODUCT", id(rounded), "PERCENTAGE", "10", TODAY, null);          // 3.333 -> 3.33

        var quote = quote(api, cart(List.of(line(categoryWins.get("id"), 3), line(productWins.get("id"), 2),
                line(rounded.get("id"), 3))));

        var lines = items(quote, "lines");
        for (var line : lines) assertThat(object(line.get("price"))).isEqualTo(priceRoute(api, line.get("productId")));
        assertThat(object(lines.get(0).get("price"))).containsEntry("price", "99.00").containsEntry("saving", "11.00");
        assertThat(object(object(lines.get(0).get("price")).get("discount"))).containsEntry("targetType", "CATEGORY");
        assertThat(lines.get(0)).containsEntry("lineTotal", "297.00").containsEntry("lineSaving", "33.00");
        assertThat(object(lines.get(1).get("price"))).containsEntry("price", "450.00").containsEntry("saving", "60.00");
        assertThat(object(object(lines.get(1).get("price")).get("discount"))).containsEntry("targetType", "PRODUCT");
        assertThat(lines.get(1)).containsEntry("lineTotal", "900.00").containsEntry("lineSaving", "120.00");
        // The per-unit saving is rounded once, then multiplied: 3 x 3.33 = 9.99, never 10.00 from 99.99 x 10 %.
        assertThat(object(lines.get(2).get("price"))).containsEntry("price", "30.00").containsEntry("saving", "3.33");
        assertThat(lines.get(2)).containsEntry("lineTotal", "90.00").containsEntry("lineSaving", "9.99");
        assertThat(object(quote.get("summary"))).containsEntry("items", "1287.00").containsEntry("saving", "162.99")
                .containsEntry("availableLines", 3).containsEntry("unavailableLines", 0);
    }

    // IT-3, IT-4
    @Test
    @Tag("contract")
    @Tag("security")
    void deactivatedInactiveDraftAndUnknownProductsShareOneUnavailableLineAndAnInactiveCategoryKeepsItsProduct()
            throws Exception {
        String w = word();
        String edit = "next quote after a staff edit";
        var edited = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " repriced"), "100.00");
        api.discount(admin, "PRODUCT", id(edited), "PERCENTAGE", "10", TODAY, null);
        var editedBody = cart(List.of(line(edited.get("id"), 2)));
        var first = items(quote(api, editedBody), "lines").getFirst();
        assertThat(object(first.get("price"))).containsEntry("sellingPrice", "100.00").containsEntry("price", "90.00");
        assertThat(first).containsEntry("lineTotal", "180.00").containsEntry("lineSaving", "20.00");

        var repriced = api.price(admin, edited, "200.00");
        var after = items(quote(api, editedBody), "lines").getFirst();
        assertThat(object(after.get("price"))).as(edit).isEqualTo(priceRoute(api, edited.get("id")))
                .containsEntry("sellingPrice", "200.00").containsEntry("price", "180.00")
                .containsEntry("saving", "20.00");
        assertThat(after).as(edit).containsEntry("lineTotal", "360.00").containsEntry("lineSaving", "40.00");

        // D6 backend half: a renamed Product carries its new name on the next quote.
        api.edit(admin, repriced, Map.of("name", w + " renamed"));
        assertThat(object(items(quote(api, editedBody), "lines").getFirst().get("product"))).as(edit)
                .containsEntry("name", w + " renamed");

        var deactivated = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " deactivated"), "70.00");
        var body = cart(List.of(line(deactivated.get("id"), 1)));
        assertThat(items(quote(api, body), "lines").getFirst()).containsEntry("status", "AVAILABLE");
        api.edit(admin, deactivated, Map.of("active", false));

        var inactivePriced = api.price(admin, draft(api, admin, "MEDICINE", id(shelf),
                Map.of("name", w + " inactive")), "60.00");
        var unpricedDraft = draft(api, admin, "EQUIPMENT", id(shelf), Map.of("name", w + " draft"));
        String unknown = UUID.randomUUID().toString();
        var hidden = List.of((String) deactivated.get("id"), (String) inactivePriced.get("id"),
                (String) unpricedDraft.get("id"), unknown);

        var lines = new ArrayList<Map<String, Object>>();
        for (String hiddenId : hidden) lines.add(line(hiddenId, 2));
        var quote = quote(api, cart(lines));
        var expectedLines = hidden.stream().map(hiddenId -> unavailable(hiddenId, 2)).toList();
        assertThat(quote).isEqualTo(expectedQuote(TODAY, expectedLines));
        // The causes are indistinguishable: without its id every line is the same map.
        var withoutIds = new ArrayList<Map<String, Object>>();
        for (var line : items(quote, "lines")) {
            var copy = new LinkedHashMap<>(line);
            copy.remove("productId");
            withoutIds.add(copy);
        }
        assertThat(Set.copyOf(withoutIds)).hasSize(1);

        // An active Product in a deactivated Category stays readable (C1), and the quote agrees with its page.
        var closing = category(api, admin, "Cart closing " + token());
        var orphan = listed(api, admin, "MEDICINE", id(closing), Map.of("name", w + " orphan"), "200.00");
        api.discount(admin, "CATEGORY", id(closing), "PERCENTAGE", "5", TODAY, null);
        categoryActive(api, admin, closing, false);
        var page = details(api, orphan);
        var orphanLine = items(quote(api, cart(List.of(line(orphan.get("id"), 1)))), "lines").getFirst();
        assertThat(orphanLine).containsEntry("status", "AVAILABLE");
        assertThat(object(orphanLine.get("price"))).isEqualTo(page.get("price"))
                .containsEntry("price", "190.00").containsEntry("saving", "10.00");
        assertThat(object(orphanLine.get("product"))).containsEntry("name", page.get("name"))
                .containsEntry("genericName", page.get("genericName")).containsEntry("saleUnit", page.get("saleUnit"));
    }

    // IT-5, IT-6, E2, R-2, S-1: one row per rule. Values that the parser refuses are in PublicCartRequestsTest.
    @Test
    @Tag("contract")
    @Tag("security")
    @Tag("regression")
    void invalidBodiesAreBoundedNeverEchoedAndDuplicateKeysKeepTheLastValue() throws Exception {
        String w = word();
        var product = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " valid"), "70.00");
        String v = (String) product.get("id");
        assertThat(items(quote(api, cart(List.of(line(v, 1)))), "lines")).hasSize(1);
        String before = fingerprints(api);

        String m = word();
        var bodies = new LinkedHashMap<String, Object>();
        bodies.put("quantity 0", cart(List.of(line(v, 0))));
        bodies.put("unknown line key", rawLines("{\"productId\":\"" + v + "\",\"quantity\":1,\"" + m + "\":1}"));
        bodies.put("unknown top-level key", "{\"lines\":[],\"" + m + "\":1}");
        bodies.put("51 lines", cart(unknownLines(MAX_LINES + 1, 1)));
        bodies.put("a Product twice", cart(List.of(line(v, 1), line(v.toUpperCase(Locale.ROOT), 2))));
        bodies.put("broken JSON", "{\"lines\":[{\"productId\":\"" + m);
        bodies.put("client price",
                rawLines("{\"productId\":\"" + v + "\",\"quantity\":1,\"price\":\"" + m + "\"}"));
        bodies.put("id of 17,000 letters", rawLines("{\"productId\":\"" + m.repeat(1_700) + "\",\"quantity\":1}"));
        bodies.put("valid, padded above 16 KiB", padded(cart(List.of(line(v, 1)))));
        // Beyond Jackson's StreamReadConstraints nesting depth, still under 16 KiB: unreadable JSON.
        String deep = "{\"lines\":" + "[".repeat(2_000) + "\"" + m + "\"" + "]".repeat(2_000) + "}";
        assertThat(deep.length()).isLessThan(16 * 1024);
        bodies.put("nesting 2,000 deep", deep);
        // Shallow nesting, readable JSON: rejected by the line and id checks.
        bodies.put("nested lines", "{\"lines\":" + "[".repeat(50) + "{\"productId\":\"" + m + "\",\"quantity\":1}"
                + "]".repeat(50) + "}");
        bodies.put("nested id", rawLines("{\"productId\":" + ("{\"" + m + "\":").repeat(50) + "1" + "}".repeat(50)
                + ",\"quantity\":1}"));
        bodies.put("nested quantity", rawLines("{\"productId\":\"" + v + "\",\"quantity\":" + "[".repeat(50) + "1"
                + "]".repeat(50) + "}"));
        assertAll(bodies.entrySet().stream().map(row -> (Executable) () ->
                assertRefused(row.getKey(), post(api, row.getValue()), 400, m)));
        assertRefused("text/plain",
                postTextPlain(api, rawLines("{\"productId\":\"" + v + "\",\"quantity\":1,\"" + m + "\":1}")), 415, m);

        // Jackson's default through the real application mapper: a repeated key keeps its last value.
        String other = UUID.randomUUID().toString();
        var duplicateKeys = quote(api, "{\"lines\":[{\"productId\":\"" + other + "\",\"productId\":\"" + v
                + "\",\"quantity\":5,\"quantity\":2}]}");
        assertThat(items(duplicateKeys, "lines")).hasSize(1);
        assertThat(items(duplicateKeys, "lines").getFirst()).containsEntry("productId", v)
                .containsEntry("quantity", 2).containsEntry("status", "AVAILABLE");
        assertThat(quote(api, "{\"lines\":[{\"productId\":\"" + v + "\",\"quantity\":1}],\"lines\":[]}"))
                .isEqualTo(expectedQuote(TODAY, List.of()));

        // A quote with an unknown Product writes nothing either: no table has a new or changed row.
        quote(api, cart(List.of(line(v, 3), line(UUID.randomUUID().toString(), 1))));
        assertThat(fingerprints(api)).as("no quote or refusal writes a row").isEqualTo(before);
    }

    // IT-7 (V2) and the T7 payload bound, on the same 50 worst-case Products
    @Test
    @Tag("contract")
    @Tag("security")
    void statementCountIsIndependentOfTheListedLineCount() throws Exception {
        var products = worstCase();
        String w = word();
        var inactive = api.price(admin, draft(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " off")), "9.00");
        var unpriced = draft(api, admin, "EQUIPMENT", id(shelf), Map.of("name", w + " draft"));
        var statistics = api.application().bean(EntityManagerFactory.class)
                .unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        var one = cart(List.of(line(products.getFirst().get("id"), 1)));
        quote(api, one);                                                                        // warm-up

        long single = statements(statistics, one, 1);
        var all = new ArrayList<Map<String, Object>>();
        for (var product : products) all.add(line(product.get("id"), 1));
        long fifty = statements(statistics, cart(all), MAX_LINES);
        long unavailable = statements(statistics, cart(List.of(line(inactive.get("id"), 1),
                line(unpriced.get("id"), 1), line(UUID.randomUUID().toString(), 1))), 3);
        long empty = statements(statistics, cart(List.of()), 0);

        assertThat(single).as("one listed line: Products, Discount candidates, main images")
                .isEqualTo(EXPECTED_STATEMENTS);
        assertThat(fifty).as("fifty listed lines cost the same as one").isEqualTo(single);
        assertThat(unavailable).as("no listed line: the Product read only").isEqualTo(1);
        assertThat(empty).as("an empty cart reads nothing").isZero();

        // The largest answer: all 50 lines at quantity 99.
        var lines = new ArrayList<Map<String, Object>>();
        for (var product : products) lines.add(line(product.get("id"), 99));
        var response = post(api, cart(lines));
        var quote = quoted(response);
        assertThat(items(quote, "lines")).as("largest answer").hasSize(MAX_LINES).allSatisfy(line -> {
            assertThat(line).containsEntry("status", "AVAILABLE");
            assertThat(object(line.get("product")).get("image")).isNotNull();
            assertThat(object(line.get("price")).get("discount")).isNotNull();
        });
        assertThat(items(quote, "lines")).extracting(line -> line.get("productId"))
                .as("largest answer in request order")
                .containsExactlyElementsOf(products.stream().map(p -> p.get("id")).toList());
        assertThat(items(quote, "lines").getFirst()).as("largest answer").containsEntry("lineTotal", "890999999.01")
                .containsEntry("lineSaving", "99000000.00");
        assertThat(object(quote.get("summary"))).as("largest answer").containsEntry("availableLines", MAX_LINES)
                .containsEntry("items", "44549999950.50").containsEntry("saving", "4950000000.00");
        assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).as("largest answer")
                .isLessThan(FRONTEND_READ_LIMIT);
    }

    // IT-8
    @Test
    @Tag("contract")
    @Tag("security")
    void quotesFollowTheDhakaDateAndOneQuoteUsesOneDate() throws Exception {
        String w = word();
        var starting = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " starting"), "120.00");
        api.discount(admin, "PRODUCT", id(starting), "FLAT", "30.00", TODAY.plusDays(1), null);
        var startingBody = cart(List.of(line(starting.get("id"), 2)));
        var ending = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " ending"), "100.00");
        api.discount(admin, "PRODUCT", id(ending), "PERCENTAGE", "25", TODAY, TODAY);
        var endingBody = cart(List.of(line(ending.get("id"), 2)));

        var today = quote(api, startingBody);
        assertThat(today).containsEntry("pricedOn", TODAY.toString());
        assertThat(object(items(today, "lines").getFirst().get("price")))
                .isEqualTo(PublicCatalogIT.price("120.00", "120.00", "0.00", null));
        try {
            // (a) The date moves: a Discount starting tomorrow applies on the first quote of the new day.
            api.today(TODAY.plusDays(1));
            var tomorrow = quote(api, startingBody);
            assertThat(tomorrow).containsEntry("pricedOn", TODAY.plusDays(1).toString());
            var line = items(tomorrow, "lines").getFirst();
            assertThat(object(line.get("price"))).isEqualTo(priceRoute(api, starting.get("id")))
                    .isEqualTo(PublicCatalogIT.price("120.00", "90.00", "30.00",
                            Map.of("targetType", "PRODUCT", "kind", "FLAT", "value", "30.00")));
            assertThat(line).containsEntry("lineTotal", "180.00").containsEntry("lineSaving", "60.00");

            // (b) Midnight passes inside one quote: it keeps the date it read first, for the price and pricedOn.
            api.today(TODAY);
            var calendar = api.application().bean(MovableDiscountCalendar.Calendar.class);
            calendar.advanceAfterFirstRead(TODAY, TODAY.plusDays(1));
            var armed = quote(api, endingBody);
            assertThat(armed).containsEntry("pricedOn", TODAY.toString());
            assertThat(object(items(armed, "lines").getFirst().get("price"))).containsEntry("price", "75.00")
                    .containsEntry("saving", "25.00");
            assertThat(items(armed, "lines").getFirst()).containsEntry("lineSaving", "50.00");
            var next = quote(api, endingBody);
            assertThat(next).as("the next quote is after midnight").containsEntry("pricedOn",
                    TODAY.plusDays(1).toString());
            assertThat(object(items(next, "lines").getFirst().get("price")))
                    .isEqualTo(PublicCatalogIT.price("100.00", "100.00", "0.00", null));
        } finally {
            api.today(TODAY);
        }
    }

    // IT-9; the preflights of the account cart replace Ticket 24 IT-10's
    @Test
    @Tag("contract")
    @Tag("security")
    void everyCallerGetsTheSameAnonymousQuoteAndCorsIsAllowed() throws Exception {
        String w = word();
        var product = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " shared"), "75.00");
        var body = cart(List.of(line(product.get("id"), 2), line(UUID.randomUUID().toString(), 1)));
        String json = JSON.writeValueAsString(body);

        var anonymous = quote(api, body);
        var customer = api.actor("CUSTOMER");
        var signedOut = api.actor("ADMIN");
        String staffRead = "/api/staff/discounts?status=ACTIVE&size=20";
        assertThat(api.send("GET", staffRead, signedOut, null).statusCode()).isEqualTo(200);
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.userId())).isOne();
        assertError(api.send("GET", staffRead, signedOut, null), 401, "AUTHENTICATION_REQUIRED");
        var callers = List.of(api.send("POST", ROUTE, customer, body), api.send("POST", ROUTE, admin, body),
                api.send("POST", ROUTE, signedOut, body),
                post(api, body, Map.of("Authorization", "Bearer invalid")),
                // No CSRF header, no cookie, no Origin.
                api.application().send("POST", ROUTE, Map.of("Content-Type", "application/json"), json));
        for (var response : callers) assertThat(quoted(response)).isEqualTo(anonymous);

        String cartLine = AccountCartApi.CART + "/lines/" + UUID.randomUUID();
        for (String[] request : new String[][]{{"POST", ROUTE, "content-type"},
                {"PUT", cartLine, "authorization,content-type"}, {"DELETE", cartLine, "authorization,content-type"}}) {
            var preflight = api.application().send("OPTIONS", request[1], Map.of("Origin", FRONTEND_ORIGIN,
                    "Access-Control-Request-Method", request[0], "Access-Control-Request-Headers", request[2]), null);
            assertThat(preflight.statusCode()).as(request[0]).isIn(200, 204);
            assertThat(preflight.headers().firstValue("Access-Control-Allow-Origin")).as(request[0])
                    .hasValue(FRONTEND_ORIGIN);
            assertThat(preflight.headers().firstValue("Access-Control-Allow-Methods").orElseThrow())
                    .contains(request[0]);
        }
        var crossOrigin = post(api, body, Map.of("Origin", FRONTEND_ORIGIN));
        assertThat(quoted(crossOrigin)).isEqualTo(anonymous);
        assertThat(crossOrigin.headers().firstValue("Access-Control-Allow-Origin")).hasValue(FRONTEND_ORIGIN);

    }

    // ---- Shared request and expectation helpers (also used by other test classes) ----

    /** {@code body}'s JSON padded with whitespace past the 16 KiB public body limit. */
    static String padded(Object body) {
        String json = encode(body);
        return json.substring(0, json.length() - 1) + " ".repeat(17 * 1024) + "}";
    }

    /** A JSON body sent as {@code text/plain}: answered {@code 415 INVALID_REQUEST}. */
    static HttpResponse<String> postTextPlain(DiscountTestApi api, Object body) throws Exception {
        return api.application().send("POST", ROUTE, Map.of("Content-Type", "text/plain"), encode(body));
    }

    static Map<String, Object> line(Object productId, int quantity) {
        var line = new LinkedHashMap<String, Object>();
        line.put("productId", productId);
        line.put("quantity", quantity);
        return line;
    }

    static Map<String, Object> cart(List<Map<String, Object>> lines) {
        var body = new LinkedHashMap<String, Object>();
        body.put("lines", lines);
        return body;
    }

    /** {@code {"lines":[...]}} with each line written exactly as given. */
    static String rawLines(String... lines) {
        return "{\"lines\":[" + String.join(",", lines) + "]}";
    }

    /** {@code count} distinct random ids: every line is UNAVAILABLE. */
    static List<Map<String, Object>> unknownLines(int count, int quantity) {
        var lines = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < count; i++) lines.add(line(UUID.randomUUID().toString(), quantity));
        return lines;
    }

    static String encode(Object body) {
        return body instanceof String raw ? raw : JSON.writeValueAsString(body);
    }

    /** One anonymous quote; a String body is sent exactly as written, always as {@code application/json}. */
    static HttpResponse<String> post(DiscountTestApi api, Object body) throws Exception {
        return post(api, body, Map.of());
    }

    static HttpResponse<String> post(DiscountTestApi api, Object body, Map<String, String> headers) throws Exception {
        var all = new HashMap<String, String>(headers);
        all.putIfAbsent("Content-Type", "application/json");
        return api.application().send("POST", ROUTE, all, encode(body));
    }

    /**
     * A {@code 200} quote. The status is asserted first: before Ticket 23 the CSRF filter answers {@code 403}. Then the
     * public-read headers (JSON, no cookie) and the contract shape.
     */
    static Map<String, Object> quoted(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("quote status").isEqualTo(200);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(type ->
                assertThat(type).startsWith("application/json"));
        var quote = json(response);
        assertQuoteShape(quote);
        return quote;
    }

    static Map<String, Object> quote(DiscountTestApi api, Object body) throws Exception {
        return quoted(post(api, body));
    }

    /**
     * Section 4.2: exact keys at every level with explicit nulls on UNAVAILABLE lines, 2-decimal money, {@code
     * lineTotal + lineSaving = sellingPrice x quantity}, and a summary that sums the AVAILABLE lines only.
     */
    static void assertQuoteShape(Map<String, Object> quote) {
        assertThat(quote.keySet()).containsExactlyInAnyOrderElementsOf(QUOTE_KEYS);
        assertThat((String) quote.get("pricedOn")).matches("\\d{4}-\\d{2}-\\d{2}");
        var summary = object(quote.get("summary"));
        assertThat(summary.keySet()).containsExactlyInAnyOrderElementsOf(SUMMARY_KEYS);
        BigDecimal itemsSum = BigDecimal.ZERO;
        BigDecimal savingSum = BigDecimal.ZERO;
        int available = 0;
        int unavailable = 0;
        for (var line : items(quote, "lines")) {
            assertThat(line.keySet()).containsExactlyInAnyOrderElementsOf(LINE_KEYS);
            assertThat((String) line.get("productId")).matches(bd.mediwish.testsupport.TestApplication.UUID_PATTERN);
            assertThat(line.get("quantity")).isInstanceOf(Integer.class);
            if ("AVAILABLE".equals(line.get("status"))) {
                available++;
                var product = object(line.get("product"));
                assertThat(product.keySet()).containsExactlyInAnyOrderElementsOf(PRODUCT_KEYS);
                if (product.get("image") != null) {
                    assertThat(object(product.get("image")).keySet())
                            .containsExactlyInAnyOrderElementsOf(PublicCatalogIT.IMAGE_KEYS);
                }
                var price = object(line.get("price"));
                PublicCatalogIT.assertPriceShape(price);
                assertThat((String) line.get("lineTotal")).matches("\\d{1,12}\\.\\d{2}");
                assertThat((String) line.get("lineSaving")).matches("\\d{1,12}\\.\\d{2}");
                var lineTotal = new BigDecimal((String) line.get("lineTotal"));
                var lineSaving = new BigDecimal((String) line.get("lineSaving"));
                int quantity = (Integer) line.get("quantity");
                assertThat(line).as("line money is the per-unit value times the quantity")
                        .containsEntry("lineTotal", times(price.get("price"), quantity))
                        .containsEntry("lineSaving", times(price.get("saving"), quantity));
                assertThat(lineTotal.add(lineSaving)).isEqualByComparingTo(
                        new BigDecimal(times(price.get("sellingPrice"), (Integer) line.get("quantity"))));
                itemsSum = itemsSum.add(lineTotal);
                savingSum = savingSum.add(lineSaving);
            } else {
                unavailable++;
                assertThat(line).containsEntry("status", "UNAVAILABLE").containsEntry("product", null)
                        .containsEntry("price", null).containsEntry("lineTotal", null)
                        .containsEntry("lineSaving", null);
            }
        }
        assertThat(summary).containsEntry("items", itemsSum.setScale(2, RoundingMode.UNNECESSARY).toPlainString())
                .containsEntry("saving", savingSum.setScale(2, RoundingMode.UNNECESSARY).toPlainString())
                .containsEntry("availableLines", available).containsEntry("unavailableLines", unavailable);
    }

    /** {@code unit x quantity} as a 2-decimal string. */
    static String times(Object unit, int quantity) {
        return new BigDecimal((String) unit).multiply(BigDecimal.valueOf(quantity))
                .setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }

    /** The expected AVAILABLE line of a staff Product JSON at the given public price. */
    static Map<String, Object> available(Map<String, Object> product, int quantity, Object image,
            Map<String, Object> price) {
        var cartProduct = new LinkedHashMap<String, Object>();
        cartProduct.put("name", product.get("name"));
        cartProduct.put("genericName", product.get("genericName"));
        cartProduct.put("saleUnit", product.get("saleUnit"));
        cartProduct.put("image", image);
        var line = new LinkedHashMap<String, Object>();
        line.put("productId", product.get("id"));
        line.put("quantity", quantity);
        line.put("status", "AVAILABLE");
        line.put("product", cartProduct);
        line.put("price", price);
        line.put("lineTotal", times(price.get("price"), quantity));
        line.put("lineSaving", times(price.get("saving"), quantity));
        return line;
    }

    /** The expected UNAVAILABLE line: explicit nulls, id in lower case. */
    static Map<String, Object> unavailable(String productId, int quantity) {
        var line = new LinkedHashMap<String, Object>();
        line.put("productId", productId.toLowerCase(Locale.ROOT));
        line.put("quantity", quantity);
        line.put("status", "UNAVAILABLE");
        line.put("product", null);
        line.put("price", null);
        line.put("lineTotal", null);
        line.put("lineSaving", null);
        return line;
    }

    /** The whole expected quote; the summary sums the AVAILABLE lines. */
    static Map<String, Object> expectedQuote(LocalDate pricedOn, List<Map<String, Object>> lines) {
        BigDecimal itemsSum = new BigDecimal("0.00");
        BigDecimal savingSum = new BigDecimal("0.00");
        int available = 0;
        for (var line : lines) {
            if (!"AVAILABLE".equals(line.get("status"))) continue;
            available++;
            itemsSum = itemsSum.add(new BigDecimal((String) line.get("lineTotal")));
            savingSum = savingSum.add(new BigDecimal((String) line.get("lineSaving")));
        }
        var summary = new LinkedHashMap<String, Object>();
        summary.put("items", itemsSum.toPlainString());
        summary.put("saving", savingSum.toPlainString());
        summary.put("availableLines", available);
        summary.put("unavailableLines", lines.size() - available);
        var quote = new LinkedHashMap<String, Object>();
        quote.put("lines", lines);
        quote.put("summary", summary);
        quote.put("pricedOn", pricedOn.toString());
        return quote;
    }

    // ---- Fixture helpers ----

    /** The bounded {@code INVALID_REQUEST} envelope, without the marker or a cookie. */
    private static void assertRefused(String row, HttpResponse<String> response, int status, String marker) {
        assertThat(response.statusCode()).as(row).isEqualTo(status);
        assertError(response, status, "INVALID_REQUEST");
        assertThat(response.headers().allValues("Set-Cookie")).as(row).isEmpty();
        assertOmits(response, List.of(marker));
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

    private long statements(Statistics statistics, Map<String, Object> body, int lines) throws Exception {
        statistics.clear();
        var quote = quote(api, body);
        long count = statistics.getPrepareStatementCount();
        assertThat(items(quote, "lines")).hasSize(lines);
        return count;
    }

    private Map<String, Object> listedWithMrp(UUID categoryId, Map<String, Object> fields, String sellingPrice,
            String mrp) throws Exception {
        var draft = draft(api, admin, "MEDICINE", categoryId, fields);
        var pricing = new LinkedHashMap<String, Object>();
        pricing.put("sellingPrice", sellingPrice);
        pricing.put("mrp", mrp);
        pricing.put("version", draft.get("version"));
        var priced = successful(api.send("PUT", "/api/staff/products/" + draft.get("id") + "/pricing", admin,
                pricing), 200);
        return api.edit(admin, priced, Map.of("active", true));
    }

    /**
     * 50 listed Products: maximum-length name, generic name, Sale Unit and alt text, the largest selling price
     * 9,999,999.99 and two Discounts (10 % wins), so at quantity 99 each line total (890,999,999.01) already exceeds
     * the 7-digit {@code Money} limit (E11).
     */
    private List<Map<String, Object>> worstCase() throws Exception {
        String w = word();
        var category = category(api, admin, "Cart payload " + token());
        var products = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < MAX_LINES; i++) {
            String start = w + " %02d ".formatted(i);
            var fields = new LinkedHashMap<String, Object>();
            fields.put("name", sized(start, 160));
            fields.put("genericName", sized(start, 200));
            fields.put("saleUnit", sized(start, 80));
            var product = listed(api, admin, "MEDICINE", id(category), fields, "9999999.99");
            image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), sized(start, 160));
            products.add(product);
        }
        api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);
        api.discount(admin, "PRODUCT", id(products.getFirst()), "FLAT", "15.00", TODAY, null);
        return List.copyOf(products);
    }

    /** Distinct ASCII text of exactly {@code length} characters. */
    private static String sized(String start, int length) {
        assertThat(start.length()).isLessThan(length);
        return start + "x".repeat(length - start.length());
    }
}
