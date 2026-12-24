package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.categoryActive;
import static bd.mediwish.catalog.PublicCatalogIT.checked;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.ok;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.catalog.PublicCatalogIT.publicImage;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.PAGE_SIZE;
import static bd.mediwish.catalog.SearchCatalogFixture.ROUTE;
import static bd.mediwish.catalog.SearchCatalogFixture.assertSearchPage;
import static bd.mediwish.catalog.SearchCatalogFixture.body;
import static bd.mediwish.catalog.SearchCatalogFixture.ids;
import static bd.mediwish.catalog.SearchCatalogFixture.names;
import static bd.mediwish.catalog.SearchCatalogFixture.post;
import static bd.mediwish.catalog.SearchCatalogFixture.search;
import static bd.mediwish.catalog.SearchCatalogFixture.total;
import static bd.mediwish.catalog.SearchCatalogFixture.typo;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@code POST /api/products/search} over real HTTP and PostgreSQL (Tickets 19 and 68): contract, matching and order,
 * filters and current prices, limits, privacy, literal wildcards, statement counts, freshness after staff edits and
 * consistent pages under overlapping edits.
 *
 * <p>The class owns its schema. Category A holds the price fixture {@code a}–{@code f}; category B holds {@code g}
 * and is deactivated. Every other case seeds its own Products under a fresh {@link SearchCatalogFixture#word()}, so
 * no case depends on another's rows or on method order. The query text is never put in an assertion description.
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PublicSearchIT {
    /** The {@code test} profile's local frontend origin (SecurityConfiguration.LOCAL_ALLOWED_ORIGINS). */
    private static final String FRONTEND_ORIGIN = "http://127.0.0.1:3000";
    private static final Set<String> STAFF_KEYS = Set.of("version", "status", "active", "updatedAt");
    private static final List<String> BUCKETS = List.of("ANY", "UNDER_100", "FROM_100_TO_500", "OVER_500");
    private static final List<String> SORTS = List.of("BEST_MATCH", "PRICE_ASC", "PRICE_DESC");
    private static final long EXPECTED_STATEMENTS = 5;

    private DiscountTestApi api;
    private CatalogTestApi.Actor admin;
    private Map<String, Object> categoryA;
    private Map<String, Object> categoryB;
    /** The price fixture's word and its Products {@code a}–{@code g}. */
    private String priced;
    private final Map<String, Map<String, Object>> p = new LinkedHashMap<>();
    /** Equal current prices: ordered by {@code lower(name)}, then id, in both price sorts. */
    private Map<String, Object> ties;
    private String tieWord;
    private List<Object> tieAscending;
    private List<Object> tieDescending;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        admin = api.actor("ADMIN");
        categoryA = category(api, admin, "Search A " + token());
        categoryB = category(api, admin, "Search B " + token());
        priced = word();
        p.put("a", product(categoryA, priced + " a", "99.99"));
        p.put("b", product(categoryA, priced + " b", "100.00"));
        p.put("c", product(categoryA, priced + " c", "500.00"));
        p.put("d", product(categoryA, priced + " d", "500.01"));
        p.put("e", product(categoryA, priced + " e", "104.00"));
        p.put("f", product(categoryA, priced + " f", "520.00"));
        p.put("g", product(categoryB, priced + " g", "300.00"));
        api.discount(admin, "PRODUCT", id(p.get("e")), "FLAT", "5.00", TODAY, null);        // current 99.00
        api.discount(admin, "PRODUCT", id(p.get("f")), "PERCENTAGE", "10", TODAY, null);    // current 468.00
        categoryB = categoryActive(api, admin, categoryB, false);

        ties = category(api, admin, "Search ties " + token());
        tieWord = word();
        var cheapest = product(ties, tieWord + " zz", "10.00");
        var tb = product(ties, tieWord + " Tb", "50.00");
        var ta = product(ties, tieWord + " ta", "50.00");
        var tc = product(ties, tieWord + " tc", "60.00");
        api.discount(admin, "PRODUCT", id(tc), "FLAT", "10.00", TODAY, null);                // current 50.00
        var td = new ArrayList<Object>(List.of(product(ties, tieWord + " td", "50.00").get("id"),
                product(ties, tieWord + " TD", "50.00").get("id")));
        td.sort(Comparator.comparing(Object::toString));                                    // equal lower(name): id
        var dearest = product(ties, tieWord + " aa", "90.00");
        var equal = new ArrayList<Object>(List.of(ta.get("id"), tb.get("id"), tc.get("id")));
        equal.addAll(td);
        tieAscending = new ArrayList<>(List.of(cheapest.get("id")));
        tieAscending.addAll(equal);
        tieAscending.add(dearest.get("id"));
        tieDescending = new ArrayList<>(List.of(dearest.get("id")));
        tieDescending.addAll(equal);
        tieDescending.add(cheapest.get("id"));
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    void contractShapeHeadersAndDefaults() throws Exception {
        String w = word();
        var own = category(api, admin, "Contract " + token());
        var a = listedWithMrp(own, fields("name", w + " one"), "120.00", "150.00");
        var upload = image(api, admin, a.get("id"), ProductImageTestApi.png(3, 2), "Front of pack");
        api.discount(admin, "PRODUCT", id(a), "PERCENTAGE", "10", TODAY, null);
        var b = product(own, w + " two", "80.00");

        HttpResponse<String> response = post(api, body(w));
        var page = assertSearchPage(successful(response, 200), body(w));
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(page).containsEntry("page", 0).containsEntry("size", 24).containsEntry("totalItems", 2);
        assertThat(names(page)).containsExactly(a.get("name"), b.get("name"));
        var cards = items(page, "items");
        assertThat(cards.get(0).get("image")).isEqualTo(publicImage(upload));
        assertThat(cards.get(1).get("image")).isNull();
        var expected = new LinkedHashMap<String, Object>();
        expected.put("sellingPrice", "120.00");
        expected.put("mrp", "150.00");
        expected.put("price", "108.00");
        expected.put("saving", "12.00");
        expected.put("discount", Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "10"));
        assertThat(object(cards.get(0).get("price"))).isEqualTo(expected);
        for (var card : cards) assertThat(object(card.get("price"))).isEqualTo(priceRoute(api, card.get("id")));
        // Search cards are the Ticket 17 public cards, unchanged.
        assertThat(cards).isEqualTo(items(ok(api, "/api/categories/" + own.get("id") + "/products"), "items"));
        assertThat(keys(page)).doesNotContainAnyElementsOf(STAFF_KEYS);
        String rest = response.body().replace((String) a.get("name"), "").replace((String) b.get("name"), "");
        assertThat(rest.contains(w)).as("the query is not echoed").isFalse();

        var explicit = successful(post(api, body(w, "categoryId", null, "price", "ANY", "sort", "BEST_MATCH",
                "page", 0)), 200);
        assertThat(explicit).isEqualTo(page);

        // A session, of any role, or a bad token changes nothing. No CSRF token or cookie is needed.
        var customer = api.actor("CUSTOMER");
        for (var other : List.of(checked(api.send("POST", ROUTE, admin, body(w))),
                checked(api.send("POST", ROUTE, customer, body(w))),
                post(api, body(w), Map.of("Authorization", "Bearer invalid")))) {
            assertThat(successful(other, 200)).isEqualTo(page);
        }

        // The local frontend origin is allowed, with its preflight.
        var preflight = api.application().send("OPTIONS", ROUTE, Map.of("Origin", FRONTEND_ORIGIN,
                "Access-Control-Request-Method", "POST", "Access-Control-Request-Headers", "content-type"), null);
        assertThat(preflight.statusCode()).isIn(200, 204);
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Origin")).hasValue(FRONTEND_ORIGIN);
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Methods").orElseThrow()).contains("POST");
        var crossOrigin = post(api, body(w), Map.of("Origin", FRONTEND_ORIGIN));
        assertThat(successful(crossOrigin, 200)).isEqualTo(page);
        assertThat(crossOrigin.headers().firstValue("Access-Control-Allow-Origin")).hasValue(FRONTEND_ORIGIN);

        markupAndUnicodeAreDataOnly();
    }

    @Test
    void everySearchedFieldMatchesAndUnsearchedFieldsDoNot() throws Exception {
        String wn = word(), wb = word(), wg = word(), wm = word(), wd = word(), wf = word(), ws = word(), wc = word();
        var shelf = category(api, admin, "Shelf " + wc);
        var target = listed(api, admin, "MEDICINE", id(shelf), fields("name", "Aa " + wn + " forte", "brandName", wb,
                "genericName", wg, "manufacturer", wm, "description", "Line one " + wd + " line two",
                "dosageForm", "Tablet " + wf, "saleUnit", "Box " + ws), "120.00");
        var prefixed = product(shelf, wn + " first", "120.00");
        Object p = target.get("id");
        Object q = prefixed.get("id");

        // Name prefix (tier 1) before name contains (tier 2); a name substring finds both.
        assertThat(ids(search(api, body(wn)))).containsExactly(q, p);
        assertThat(ids(search(api, body(wn.substring(2, 8))))).containsExactlyInAnyOrder(q, p);
        for (String field : List.of(wb, wg, wm, wd)) assertThat(ids(search(api, body(field)))).containsExactly(p);

        // Case, surrounding and repeated spaces do not change the result.
        assertThat(ids(search(api, body("  " + wb.toUpperCase(Locale.ROOT) + "  ")))).containsExactly(p);
        var clean = search(api, body("aa " + wn + " forte"));
        assertThat(ids(clean)).startsWith(p);
        assertThat(search(api, body("  AA   " + wn.toUpperCase(Locale.ROOT) + "   Forte "))).isEqualTo(clean);

        // Dosage form, Sale Unit and category name are not searched.
        for (String unsearched : List.of(wf, ws, wc)) {
            var page = search(api, body(unsearched));
            assertThat(total(page)).isZero();
            assertThat(items(page, "items")).isEmpty();
        }
    }

    @Test
    void typoPartialAndShortQueryRules() throws Exception {
        String w = word();
        var target = product(categoryA, w + " 500", "120.00");
        assertThat(ids(search(api, body(typo(w))))).contains(target.get("id"));
        assertThat(ids(search(api, body(w.substring(0, 5))))).contains(target.get("id"));
        assertThat(total(search(api, body(word())))).isZero();

        // Short queries carry this case's category (only its own rows can match).
        var shortQueries = category(api, admin, "Short " + token());
        String c = (String) shortQueries.get("id");
        var named = product(shortQueries, "Qz" + word(), "120.00");
        var described = listed(api, admin, "MEDICINE", id(shortQueries),
                fields("name", "Desc " + word(), "description", "qz note qzq"), "120.00");
        var close = product(shortQueries, "Kemo" + word(), "120.00");
        // 2 characters: name, brand, generic or manufacturer substring; no description, no typo matching.
        assertThat(ids(search(api, body("qz", "categoryId", c)))).containsExactly(named.get("id"));
        // 3 characters: description is searched.
        assertThat(ids(search(api, body("qzq", "categoryId", c)))).containsExactly(described.get("id"));
        // 3 characters: no typo matching, although "Qz…" is close.
        assertThat(total(search(api, body("qzx", "categoryId", c)))).isZero();
        // 4 characters: a typo matches.
        assertThat(ids(search(api, body("kemx", "categoryId", c)))).containsExactly(close.get("id"));
    }

    @Test
    void bestMatchOrderIsTierThenScoreThenNameThenId() throws Exception {
        String w = word();
        var own = category(api, admin, "Tiers " + token());
        var p1 = tiered(own, w + " alpha");
        var p2 = tiered(own, w + " alpha");
        var p3 = tiered(own, w + " beta");
        var p4 = tiered(own, "Kb " + word(), "brandName", w);
        var p5 = tiered(own, "Kc " + word(), "genericName", "Salt " + w);
        var p6 = tiered(own, "Mid " + w + " gamma");
        var p7 = tiered(own, "Na " + word(), "manufacturer", w + " Labs");
        var p8 = tiered(own, "Nb " + word(), "description", "About " + w + ".");
        var p9 = tiered(own, typo(w) + " delta");
        // One wrong letter near the end (about 0.727) and one in the middle (typo, about 0.571): both well above
        // the 0.45 threshold, with different scores.
        var p10 = tiered(own, w.substring(0, 8) + "x" + w.charAt(9) + " epsilon");

        var first = search(api, body(w));

        double score9 = score(w, p9);
        double score10 = score(w, p10);
        assertThat(score9).as("tier-4 scores differ").isNotEqualTo(score10);
        var tier4 = score9 > score10 ? List.of(p9.get("id"), p10.get("id")) : List.of(p10.get("id"), p9.get("id"));
        var tier1Ties = new ArrayList<Object>(List.of(p1.get("id"), p2.get("id")));
        tier1Ties.sort(Comparator.comparing(Object::toString));
        var expected = new ArrayList<>(tier1Ties);
        for (var product : List.of(p3, p4, p5, p6, p7, p8)) expected.add(product.get("id"));
        expected.addAll(tier4);

        assertThat(total(first)).isEqualTo(10);
        assertThat(ids(first)).containsExactlyElementsOf(expected);
        for (int i = 0; i < 3; i++) assertThat(ids(search(api, body(w)))).containsExactlyElementsOf(expected);
        assertThat(ids(search(api, body(w.toUpperCase(Locale.ROOT))))).containsExactlyElementsOf(expected);
    }

    @Test
    void categoryAndPriceFiltersAndPriceSortsUseTheCurrentPrice() throws Exception {
        // The category filter.
        String a = (String) categoryA.get("id");
        var everything = search(api, body(priced));
        assertThat(total(everything)).isEqualTo(7);
        // The Product of the deactivated category B is still found.
        assertThat(ids(everything)).containsExactlyInAnyOrderElementsOf(idsOf("a", "b", "c", "d", "e", "f", "g"));

        var inA = search(api, body(priced, "categoryId", a));
        assertThat(ids(inA)).containsExactlyElementsOf(idsOf("a", "b", "c", "d", "e", "f"));
        assertThat(total(inA)).isEqualTo(6);
        assertThat(search(api, body(priced, "categoryId", a.toUpperCase(Locale.ROOT)))).isEqualTo(inA);

        // The deactivated category B still filters by its id, and its Product is bucketed by the current price.
        String b = (String) categoryB.get("id");
        assertThat(ids(search(api, body(priced, "categoryId", b)))).containsExactlyElementsOf(idsOf("g"));
        assertThat(bucket(priced, b, "FROM_100_TO_500")).containsExactlyElementsOf(idsOf("g"));
        assertThat(bucket(priced, b, "OVER_500")).isEmpty();

        var unknown = search(api, body(priced, "categoryId", UUID.randomUUID().toString()));
        assertThat(total(unknown)).isZero();
        assertThat(items(unknown, "items")).isEmpty();

        // Buckets use the current price.
        assertThat(bucket(priced, a, "UNDER_100")).containsExactlyInAnyOrderElementsOf(idsOf("a", "e"));
        assertThat(bucket(priced, a, "FROM_100_TO_500")).containsExactlyInAnyOrderElementsOf(idsOf("b", "c", "f"));
        assertThat(bucket(priced, a, "OVER_500")).containsExactlyInAnyOrderElementsOf(idsOf("d"));
        assertThat(bucket(priced, a, "ANY")).containsExactlyInAnyOrderElementsOf(idsOf("a", "b", "c", "d", "e", "f"));

        // A FLAT and a PERCENTAGE Discount each move a Product across an edge on the next search.
        String w = word();
        var moving = category(api, admin, "Moving " + token());
        String m = (String) moving.get("id");
        var down = product(moving, w + " x", "510.00");
        var under = product(moving, w + " y", "100.00");
        assertThat(bucket(w, m, "OVER_500")).containsExactly(down.get("id"));
        assertThat(bucket(w, m, "FROM_100_TO_500")).containsExactly(under.get("id"));
        assertThat(bucket(w, m, "UNDER_100")).isEmpty();
        api.discount(admin, "PRODUCT", id(down), "FLAT", "20.00", TODAY, null);              // 490.00
        api.discount(admin, "PRODUCT", id(under), "PERCENTAGE", "1", TODAY, null);           // 99.00
        assertThat(bucket(w, m, "OVER_500")).isEmpty();
        assertThat(bucket(w, m, "FROM_100_TO_500")).containsExactly(down.get("id"));
        assertThat(bucket(w, m, "UNDER_100")).containsExactly(under.get("id"));
        var moved = search(api, body(w, "categoryId", m, "sort", "PRICE_ASC"));
        assertThat(items(moved, "items")).extracting(card -> object(card.get("price")).get("price"))
                .containsExactly("99.00", "490.00");

        // A Category Discount and a smaller Product Discount: the greater saving decides the bucket.
        String g = word();
        var both = category(api, admin, "Greater " + token());
        var greater = product(both, g + " h", "110.00");
        api.discount(admin, "CATEGORY", id(both), "PERCENTAGE", "10", TODAY, null);          // saving 11.00
        api.discount(admin, "PRODUCT", id(greater), "FLAT", "5.00", TODAY, null);           // saving 5.00
        var cheap = search(api, body(g, "categoryId", both.get("id"), "price", "UNDER_100"));
        assertThat(ids(cheap)).containsExactly(greater.get("id"));
        var price = object(items(cheap, "items").getFirst().get("price"));
        assertThat(price).containsEntry("price", "99.00").containsEntry("saving", "11.00");
        assertThat(object(price.get("discount"))).containsEntry("targetType", "CATEGORY");
        assertThat(bucket(g, (String) both.get("id"), "FROM_100_TO_500")).isEmpty();

        // Price sorts.
        var ascending = idsOf("e", "a", "b", "f", "c", "d");
        var up = search(api, body(priced, "categoryId", a, "sort", "PRICE_ASC"));
        assertThat(ids(up)).containsExactlyElementsOf(ascending);
        assertOrdered(up, "PRICE_ASC");
        var descending = search(api, body(priced, "categoryId", a, "sort", "PRICE_DESC"));
        assertThat(ids(descending)).containsExactlyElementsOf(ascending.reversed());

        String t = (String) ties.get("id");
        assertThat(ids(search(api, body(tieWord, "categoryId", t, "sort", "PRICE_ASC"))))
                .containsExactlyElementsOf(tieAscending);
        assertThat(ids(search(api, body(tieWord, "categoryId", t, "sort", "PRICE_DESC"))))
                .containsExactlyElementsOf(tieDescending);

        // Sorts combine with a bucket and a category.
        assertThat(ids(search(api, body(priced, "categoryId", a, "price", "FROM_100_TO_500", "sort", "PRICE_ASC"))))
                .containsExactlyElementsOf(idsOf("b", "f", "c"));
        assertThat(ids(search(api, body(priced, "categoryId", a, "price", "FROM_100_TO_500", "sort", "PRICE_DESC"))))
                .containsExactlyElementsOf(idsOf("c", "f", "b"));
    }

    @Test
    void everyCardPriceEqualsThePriceRoute() throws Exception {
        // SQL price = Java price: every card of every bucket and sort of the price and tie fixtures.
        var fixtures = Map.of(priced, (String) categoryA.get("id"), tieWord, (String) ties.get("id"));
        int cards = 0;
        for (var fixture : fixtures.entrySet()) {
            for (String bucket : BUCKETS) {
                for (String sort : SORTS) {
                    var page = search(api, body(fixture.getKey(), "categoryId", fixture.getValue(), "price", bucket,
                            "sort", sort));
                    cards += assertCardsArePriceRoutePrices(page, bucket);
                    if (!sort.equals("BEST_MATCH")) assertOrdered(page, sort);
                }
            }
        }
        assertThat(cards).isPositive();

        // Category vs Product Discounts (the greater saving wins), half-up rounding, and a Category FLAT Discount
        // that is not below a Product's price (ignored: the Product keeps its undiscounted price).
        String x = word();
        var greaterCategory = category(api, admin, "Greater card " + token());
        var greater = product(greaterCategory, x + " a", "110.00");
        var productWins = product(greaterCategory, x + " b", "510.00");
        api.discount(admin, "CATEGORY", id(greaterCategory), "PERCENTAGE", "10", TODAY, null);
        api.discount(admin, "PRODUCT", id(greater), "FLAT", "5.00", TODAY, null);          // category wins: 99.00
        api.discount(admin, "PRODUCT", id(productWins), "FLAT", "60.00", TODAY, null);     // product wins: 450.00
        var plain = category(api, admin, "Rounding card " + token());
        var halfUp = product(plain, x + " c", "100.50");
        api.discount(admin, "PRODUCT", id(halfUp), "PERCENTAGE", "1", TODAY, null);         // 1.005 -> 1.01: 99.49
        var flatCategory = category(api, admin, "Flat card " + token());
        var ignored = product(flatCategory, x + " d", "100.00");
        var applied = product(flatCategory, x + " e", "150.00");
        api.discount(admin, "CATEGORY", id(flatCategory), "FLAT", "100.00", TODAY, null);   // ignored / 50.00
        for (var category : List.of(greaterCategory, plain, flatCategory)) {
            for (String bucket : BUCKETS) {
                for (String sort : SORTS) {
                    var page = search(api, body(x, "categoryId", category.get("id"), "price", bucket, "sort", sort));
                    assertCardsArePriceRoutePrices(page, bucket);
                    if (!sort.equals("BEST_MATCH")) assertOrdered(page, sort);
                }
            }
        }
        var mixed = search(api, body(x, "sort", "PRICE_ASC"));
        assertThat(ids(mixed)).containsExactly(applied.get("id"), greater.get("id"), halfUp.get("id"),
                ignored.get("id"), productWins.get("id"));
        assertThat(items(mixed, "items")).extracting(card -> object(card.get("price")).get("price"))
                .containsExactly("50.00", "99.00", "99.49", "100.00", "450.00");
        assertCardsArePriceRoutePrices(mixed, "ANY");
        var rounded = object(items(search(api, body(x, "categoryId", plain.get("id"), "price", "UNDER_100")),
                "items").getFirst().get("price"));
        assertThat(rounded).containsEntry("saving", "1.01").containsEntry("price", "99.49");
        var categoryWins = object(items(search(api, body(x, "categoryId", greaterCategory.get("id"),
                "price", "UNDER_100")), "items").getFirst().get("price"));
        assertThat(object(categoryWins.get("discount"))).containsEntry("targetType", "CATEGORY");
        assertThat(bucket(x, (String) flatCategory.get("id"), "UNDER_100")).containsExactly(applied.get("id"));
        assertThat(bucket(x, (String) flatCategory.get("id"), "FROM_100_TO_500")).containsExactly(ignored.get("id"));
        assertThat(bucket(x, (String) greaterCategory.get("id"), "FROM_100_TO_500"))
                .containsExactly(productWins.get("id"));

        // A Discount that starts tomorrow and one that ends today: buckets and sorts follow the new day.
        String w = word();
        var day = category(api, admin, "Day " + token());
        String d = (String) day.get("id");
        var starting = product(day, w + " p", "120.00");
        var ending = product(day, w + " q", "110.00");
        api.discount(admin, "PRODUCT", id(starting), "FLAT", "30.00", TODAY.plusDays(1), null);
        api.discount(admin, "PRODUCT", id(ending), "PERCENTAGE", "20", TODAY, TODAY);
        assertThat(bucket(w, d, "UNDER_100")).containsExactly(ending.get("id"));                 // 88.00
        assertThat(bucket(w, d, "FROM_100_TO_500")).containsExactly(starting.get("id"));         // 120.00
        var today = search(api, body(w, "categoryId", d, "sort", "PRICE_ASC"));
        assertThat(ids(today)).containsExactly(ending.get("id"), starting.get("id"));
        assertCardsArePriceRoutePrices(today, "ANY");
        try {
            api.today(TODAY.plusDays(1));
            assertThat(bucket(w, d, "UNDER_100")).containsExactly(starting.get("id"));           // 90.00
            assertThat(bucket(w, d, "FROM_100_TO_500")).containsExactly(ending.get("id"));       // 110.00
            var tomorrow = search(api, body(w, "categoryId", d, "sort", "PRICE_ASC"));
            assertThat(ids(tomorrow)).containsExactly(starting.get("id"), ending.get("id"));
            assertThat(items(tomorrow, "items")).extracting(card -> object(card.get("price")).get("price"))
                    .containsExactly("90.00", "110.00");
            assertCardsArePriceRoutePrices(tomorrow, "ANY");
        } finally {
            api.today(TODAY);
        }
    }

    @Test
    void paginationAndCaps() throws Exception {
        String w = word();
        var own = category(api, admin, "Pages " + token());
        var expected = new ArrayList<Object>();
        for (int i = 1; i <= 30; i++) expected.add(product(own, w + " %02d".formatted(i), "80.00").get("id"));

        var first = search(api, body(w));
        assertThat(total(first)).isEqualTo(30);
        assertThat(ids(first)).containsExactlyElementsOf(expected.subList(0, 24));
        var second = search(api, body(w, "page", 1));
        assertThat(total(second)).isEqualTo(30);
        assertThat(ids(second)).containsExactlyElementsOf(expected.subList(24, 30));
        for (int page : new int[] {2, 9}) {
            var past = search(api, body(w, "page", page));
            assertThat(total(past)).isEqualTo(30);
            assertThat(items(past, "items")).isEmpty();
        }

        for (Object page : List.of(10, -1)) assertError(post(api, body(w, "page", page)), 400, "INVALID_REQUEST");
        for (String q : List.of(w.substring(0, 1), "", "   ", " " + w.charAt(0) + " ", letters(101))) {
            assertError(post(api, body(q)), 400, "INVALID_REQUEST");
        }
        assertThat(total(search(api, body(letters(100))))).isZero();
    }

    @Test
    void invalidRequestsAreBoundedAndSearchTextNeverReachesLogsOrBodies(CapturedOutput output) throws Exception {
        String w = word();
        product(category(api, admin, "Privacy " + token()), w + " private", "80.00");
        // Every valid and invalid search carries a marker word that no answer and no log line may have.
        String typoed = typo(w);
        String missing = word();
        String m = word();
        var markers = List.of(typoed, missing, m);

        var found = post(api, body(typoed));
        assertThat(total(successful(found, 200))).isOne();
        var empty = post(api, body(missing));
        assertThat(total(successful(empty, 200))).isZero();
        // A 200 body holds card fields only: neither query is echoed.
        assertOmits(found, markers);
        assertOmits(empty, markers);

        // One row per kind of refusal; PublicSearchRequestsTest has the others.
        var invalidBodies = new LinkedHashMap<String, Object>();
        invalidBodies.put("wrong JSON", "{\"q\":\"" + m);
        invalidBodies.put("unknown field", body(m, "size", 5));
        invalidBodies.put("wrong type", body(m, "page", "x"));
        invalidBodies.put("unknown sort", body(m, "sort", "NAME_" + m));
        invalidBodies.put("page 10", body(m, "page", 10));
        invalidBodies.put("overlong query", body(m.repeat(11)));
        for (var invalid : invalidBodies.entrySet()) {
            var response = post(api, invalid.getValue());
            assertThat(response.statusCode()).as(invalid.getKey()).isEqualTo(400);
            assertError(response, 400, "INVALID_REQUEST");
            assertOmits(response, markers);
        }

        String logs = output.getAll();
        // Positive control: the request log is captured, and it names only the status.
        assertThat(logs).contains("HTTP response status=200").contains("HTTP response status=400");
        assertOmits("log", logs, markers);
    }

    @Test
    void wildcardAndQuoteCharactersMatchLiterally() throws Exception {
        var own = category(api, admin, "Wildcards " + token());
        String c = (String) own.get("id");
        var percent = literal(own, "a%b");
        var underscore = literal(own, "a_b");
        var backslash = literal(own, "a\\b");
        literal(own, "axb");
        long before = api.database().single("SELECT count(*) FROM products", Long.class);

        assertThat(ids(search(api, body("a%b", "categoryId", c)))).containsExactly(percent.get("id"));
        assertThat(ids(search(api, body("a_b", "categoryId", c)))).containsExactly(underscore.get("id"));
        assertThat(ids(search(api, body("a\\b", "categoryId", c)))).containsExactly(backslash.get("id"));
        assertThat(total(search(api, body("%%", "categoryId", c)))).isZero();
        assertThat(total(search(api, body("__", "categoryId", c)))).isZero();

        for (String quoted : List.of("' or 1=1 --", "'; drop table products; --")) {
            assertThat(total(search(api, body(quoted, "categoryId", c)))).isZero();
        }
        assertThat(api.database().single("SELECT count(*) FROM products", Long.class)).isEqualTo(before);
        assertThat(api.database().single("SELECT count(*) FROM products WHERE category_id = ?", Long.class, id(own)))
                .isEqualTo(4);
        assertThat(ids(search(api, body("a%b", "categoryId", c)))).containsExactly(percent.get("id"));
    }

    @Test
    void searchStatementCountDoesNotGrowWithCardsFiltersOrSorts() throws Exception {
        String w = word();
        var small = category(api, admin, "Search queries small " + token());
        var large = category(api, admin, "Search queries large " + token());
        pictured(api, admin, id(small), w + " single");
        for (int i = 0; i < PAGE_SIZE; i++) pictured(api, admin, id(large), w + " %02d".formatted(i));
        var statistics = api.application().bean(EntityManagerFactory.class)
                .unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        var smallBody = body(w, "categoryId", small.get("id"));
        var largeBody = body(w, "categoryId", large.get("id"));
        search(api, smallBody);                                                           // warm-up

        long page1 = count(statistics, api, smallBody, 1);
        long page24 = count(statistics, api, largeBody, PAGE_SIZE);
        assertThat(page1).as("one-card search cost").isEqualTo(EXPECTED_STATEMENTS);
        assertThat(page24).as("search cost is independent of the card count").isEqualTo(page1);

        var counts = new LinkedHashMap<String, Long>();
        counts.put("page1", page1);
        counts.put("page24", page24);
        counts.put("bucket", count(statistics, api, body(w, "categoryId", large.get("id"),
                "price", "UNDER_100"), PAGE_SIZE));
        for (String sort : List.of("BEST_MATCH", "PRICE_ASC", "PRICE_DESC")) {
            counts.put(sort, count(statistics, api, body(w, "categoryId", large.get("id"), "sort", sort),
                    PAGE_SIZE));
        }
        counts.put("unfiltered", count(statistics, api, body(w), PAGE_SIZE));
        for (var entry : counts.entrySet()) {
            assertThat(entry.getValue()).as(entry.getKey()).isEqualTo(page1);
        }
        long empty = count(statistics, api, body(w, "categoryId", small.get("id"), "price", "OVER_500"), 0);
        assertThat(empty).as("an empty page costs no more than a full page").isLessThanOrEqualTo(page24);
        counts.put("empty", empty);
        System.out.println("T19 SQL counts: " + counts);
    }

    @Test
    void staffEditsShowOnTheNextSearchAndUnlistedProductsNeverAppear() throws Exception {
        String w = word();
        String renamed = word();
        var own = category(api, admin, "Freshness " + token());
        var product = PublicCatalogIT.draft(api, admin, "MEDICINE", id(own), fields("name", w + " fresh"));
        assertUnlisted(w, "draft");
        product = api.price(admin, product, "80.00");
        assertUnlisted(w, "priced, still inactive");
        product = api.edit(admin, product, Map.of("active", true));
        assertThat(ids(search(api, body(w)))).containsExactly(product.get("id"));

        product = api.edit(admin, product, Map.of("name", renamed + " fresh", "saleUnit", "Box of 3"));
        assertThat(total(search(api, body(w)))).isZero();
        var card = items(search(api, body(renamed)), "items").getFirst();
        assertThat(card).containsEntry("id", product.get("id")).containsEntry("name", renamed + " fresh")
                .containsEntry("saleUnit", "Box of 3");

        product = api.price(admin, product, "120.00");
        assertThat(ids(search(api, body(renamed, "price", "FROM_100_TO_500")))).containsExactly(product.get("id"));
        assertThat(total(search(api, body(renamed, "price", "UNDER_100")))).isZero();

        var discount = api.discount(admin, "PRODUCT", id(product), "FLAT", "30.00", TODAY, null);  // 90.00
        var under = search(api, body(renamed, "price", "UNDER_100"));
        assertThat(ids(under)).containsExactly(product.get("id"));
        assertThat(object(items(under, "items").getFirst().get("price"))).containsEntry("price", "90.00")
                .isEqualTo(priceRoute(api, product.get("id")));

        api.end(admin, discount);
        var ended = search(api, body(renamed));
        assertThat(object(items(ended, "items").getFirst().get("price")))
                .isEqualTo(priceRoute(api, product.get("id")));
        // The SQL bucket path follows the ended Discount too.
        assertThat(total(search(api, body(renamed, "price", "UNDER_100")))).isZero();
        var back = search(api, body(renamed, "price", "FROM_100_TO_500"));
        assertThat(ids(back)).containsExactly(product.get("id"));
        assertThat(object(items(back, "items").getFirst().get("price"))).containsEntry("price", "120.00");

        product = api.edit(admin, product, Map.of("active", false));
        assertUnlisted(renamed, "deactivated");
        product = api.edit(admin, product, Map.of("active", true));
        assertThat(ids(search(api, body(renamed)))).containsExactly(product.get("id"));
    }

    @Test
    void overlappingSearchesDuringEditsReturnConsistentPages() throws Exception {
        // Its own application: overlapping requests share a four-connection pool.
        try (var api = DiscountTestApi.start(10)) {
            var admin = api.actor("ADMIN");
            String w = word();
            var own = category(api, admin, "Overlap " + token());
            var products = new ArrayList<Map<String, Object>>();
            for (int i = 0; i < 6; i++) products.add(listed(api, admin, "MEDICINE", id(own),
                    fields("name", w + " %02d".formatted(i)), "200.00"));
            api.discount(admin, "CATEGORY", id(own), "PERCENTAGE", "10", TODAY, null);
            assertThat(total(search(api, body(w)))).isEqualTo(6);

            var start = new CountDownLatch(1);
            var pool = Executors.newFixedThreadPool(9);
            try {
                List<Future<Integer>> searchers = new ArrayList<>();
                for (int s = 0; s < 8; s++) {
                    searchers.add(pool.submit((Callable<Integer>) () -> {
                        assertThat(start.await(30, TimeUnit.SECONDS)).isTrue();
                        int cards = 0;
                        for (int round = 0; round < 5; round++) {
                            var page = search(api, body(w, "categoryId", own.get("id")));
                            assertThat(total(page)).isEqualTo(6);
                            for (var card : items(page, "items")) {
                                var price = object(card.get("price"));
                                assertThat(new BigDecimal((String) price.get("price"))
                                        .add(new BigDecimal((String) price.get("saving"))))
                                        .isEqualByComparingTo(new BigDecimal((String) price.get("sellingPrice")));
                                cards++;
                            }
                        }
                        return cards;
                    }));
                }
                Future<Map<String, Object>> writer = pool.submit(() -> {
                    assertThat(start.await(30, TimeUnit.SECONDS)).isTrue();
                    var edited = products.getFirst();
                    for (int round = 1; round <= 5; round++) {
                        edited = api.price(admin, edited, "%d.00".formatted(200 + round));
                    }
                    return edited;
                });
                start.countDown();
                for (var searcher : searchers) assertThat(searcher.get(120, TimeUnit.SECONDS)).isEqualTo(30);
                var edited = writer.get(120, TimeUnit.SECONDS);

                var last = search(api, body(w, "categoryId", own.get("id")));
                var card = items(last, "items").stream().filter(c -> c.get("id").equals(edited.get("id"))).findFirst()
                        .orElseThrow();
                var price = object(card.get("price"));
                assertThat(price).isEqualTo(priceRoute(api, edited.get("id")));
                assertThat(price.get("sellingPrice")).isEqualTo(api.database().single(
                        "SELECT selling_price::text FROM products WHERE id = ?", String.class, id(edited)));
            } finally {
                pool.shutdownNow();
                assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
            }
        }
    }

    // ---- Fixture helpers ----

    private void markupAndUnicodeAreDataOnly() throws Exception {
        String w = word();
        String name = "<script>alert(1)</script> " + w + " \"quoted\" & 'single'";
        var own = category(api, admin, "Markup " + token());
        var markup = product(own, name, "80.00");
        var response = post(api, body(w));
        var page = successful(response, 200);
        assertThat(ids(page)).containsExactly(markup.get("id"));
        assertThat(items(page, "items").getFirst().get("name")).isEqualTo(name);
        assertThat(response.headers().firstValue("Content-Type").orElseThrow()).startsWith("application/json");

        String marker = word();
        var query = post(api, body("<img src=x onerror=" + marker + ">"));
        assertThat(query.statusCode()).isIn(200, 400);
        assertOmits(query, List.of(marker));

        for (String unicode : List.of("নাপা", "Paracétamol")) {
            var unicodePage = search(api, body(unicode));
            assertThat(total(unicodePage)).isNotNegative();
        }
    }

    private void assertUnlisted(String q, String state) throws Exception {
        for (String bucket : BUCKETS) {
            for (String sort : SORTS) {
                var page = search(api, body(q, "price", bucket, "sort", sort));
                assertThat(total(page)).as(state).isZero();
                assertThat(items(page, "items")).as(state).isEmpty();
            }
        }
    }

    private static long count(Statistics statistics, DiscountTestApi api, Map<String, Object> body, int cards)
            throws Exception {
        statistics.clear();
        var page = search(api, body);
        long statements = statistics.getPrepareStatementCount();
        assertThat(items(page, "items")).hasSize(cards);
        return statements;
    }

    /** An active Product with one PNG and a Product Discount. */
    private static Map<String, Object> pictured(DiscountTestApi api, CatalogTestApi.Actor admin, UUID categoryId,
            String name) throws Exception {
        var product = listed(api, admin, "EQUIPMENT", categoryId, Map.of("name", name), "100.00");
        image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), null);
        api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
        return product;
    }

    private Map<String, Object> product(Map<String, Object> category, String name, String sellingPrice)
            throws Exception {
        return listed(api, admin, "MEDICINE", id(category), fields("name", name), sellingPrice);
    }

    /** A tier-fixture Product: explicit brand, generic and manufacturer, so the defaults cannot match. */
    private Map<String, Object> tiered(Map<String, Object> category, String name, Object... overrides)
            throws Exception {
        var fields = fields("name", name, "brandName", "Brand " + word(), "genericName", "Generic " + word(),
                "manufacturer", "Maker " + word());
        fields.putAll(fields(overrides));
        return listed(api, admin, "MEDICINE", id(category), fields, "120.00");
    }

    /** A three-character name, with fields that hold none of {@code % _ \}. */
    private Map<String, Object> literal(Map<String, Object> category, String name) throws Exception {
        return listed(api, admin, "MEDICINE", id(category), fields("name", name, "brandName", "Brand one",
                "genericName", "Generic one", "manufacturer", "Maker one"), "120.00");
    }

    private Map<String, Object> listedWithMrp(Map<String, Object> category, Map<String, Object> fields,
            String sellingPrice, String mrp) throws Exception {
        var draft = PublicCatalogIT.draft(api, admin, "MEDICINE", id(category), fields);
        var pricing = new LinkedHashMap<String, Object>();
        pricing.put("sellingPrice", sellingPrice);
        pricing.put("mrp", mrp);
        pricing.put("version", draft.get("version"));
        var priced = successful(api.send("PUT", "/api/staff/products/" + draft.get("id") + "/pricing", admin,
                pricing), 200);
        return api.edit(admin, priced, Map.of("active", true));
    }

    private static Map<String, Object> fields(Object... keyValues) {
        Map<String, Object> fields = new HashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) fields.put((String) keyValues[i], keyValues[i + 1]);
        return fields;
    }

    private List<Object> idsOf(String... keys) {
        return java.util.Arrays.stream(keys).map(key -> p.get(key).get("id")).toList();
    }

    private List<Object> bucket(String q, String categoryId, String bucket) throws Exception {
        return ids(search(api, body(q, "categoryId", categoryId, "price", bucket)));
    }

    /** The best of the four similarity scores the search ranks tier 4 by (read with SQL, never guessed). */
    private double score(String q, Map<String, Object> product) throws Exception {
        return api.database().single("SELECT greatest(word_similarity(?, name), "
                + "word_similarity(?, coalesce(brand_name, '')), word_similarity(?, coalesce(generic_name, '')), "
                + "word_similarity(?, coalesce(manufacturer, '')))::float8 FROM products WHERE id = ?",
                Double.class, q, q, q, q, id(product));
    }

    /** Each card's price equals the price route's and lies inside the bucket; returns the card count. */
    private int assertCardsArePriceRoutePrices(Map<String, Object> page, String bucket) throws Exception {
        var cards = items(page, "items");
        for (var card : cards) {
            var price = object(card.get("price"));
            assertThat(price).isEqualTo(priceRoute(api, card.get("id")));
            var current = new BigDecimal((String) price.get("price"));
            switch (bucket) {
                case "UNDER_100" -> assertThat(current).isLessThan(new BigDecimal("100.00"));
                case "FROM_100_TO_500" -> assertThat(current).isBetween(new BigDecimal("100.00"), new BigDecimal("500.00"));
                case "OVER_500" -> assertThat(current).isGreaterThan(new BigDecimal("500.00"));
                default -> { }
            }
        }
        return cards.size();
    }

    private static void assertOrdered(Map<String, Object> page, String sort) {
        var prices = items(page, "items").stream()
                .map(card -> new BigDecimal((String) object(card.get("price")).get("price"))).toList();
        var sorted = new ArrayList<>(prices);
        sorted.sort(sort.equals("PRICE_ASC") ? Comparator.naturalOrder() : Comparator.reverseOrder());
        assertThat(prices).containsExactlyElementsOf(sorted);
    }

    private static String letters(int count) {
        var text = new StringBuilder(count);
        while (text.length() < count) text.append(word());
        return text.substring(0, count);
    }

    /** Every JSON object key at any depth. */
    private static Set<String> keys(Object value) {
        Set<String> keys = new HashSet<>();
        if (value instanceof Map<?, ?> map) {
            map.forEach((key, child) -> {
                keys.add((String) key);
                keys.addAll(keys(child));
            });
        } else if (value instanceof Collection<?> list) {
            list.forEach(child -> keys.addAll(keys(child)));
        }
        return keys;
    }
}
