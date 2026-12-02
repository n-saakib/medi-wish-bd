package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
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
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.body;
import static bd.mediwish.catalog.SearchCatalogFixture.ids;
import static bd.mediwish.catalog.SearchCatalogFixture.post;
import static bd.mediwish.catalog.SearchCatalogFixture.search;
import static bd.mediwish.catalog.SearchCatalogFixture.total;
import static bd.mediwish.catalog.SearchCatalogFixture.typo;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 19 regression and privacy acceptance (e2e test plan section 8.3): visibility, freshness after staff edits,
 * search text kept out of logs and error bodies, markup and Unicode as data, and consistent pages under overlapping
 * edits. Written test-first: each case fails on its first search.
 */
@Tag("integration")
@Tag("regression")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PublicSearchRegressionIT {
    private static final List<String> BUCKETS = List.of("ANY", "UNDER_100", "FROM_100_TO_500", "OVER_500");
    private static final List<String> SORTS = List.of("BEST_MATCH", "PRICE_ASC", "PRICE_DESC");

    private DiscountTestApi api;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(10);  // overlapping requests share a four-connection pool
        admin = api.actor("ADMIN");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    void inactiveAndUnpricedProductsNeverAppearAndReactivationShowsThemAgain() throws Exception {
        String w = word();
        var own = category(api, admin, "Visibility " + token());
        var live = product(own, w + " live", "80.00");
        var off = api.edit(admin, product(own, w + " off", "80.00"), Map.of("active", false));
        PublicCatalogIT.draft(api, admin, "MEDICINE", id(own), fields("name", w + " draft"));
        assertOnly(w, live);

        off = api.edit(admin, off, Map.of("active", true));
        assertThat(ids(search(api, body(w)))).containsExactlyInAnyOrder(live.get("id"), off.get("id"));
        api.edit(admin, off, Map.of("active", false));
        assertOnly(w, live);
    }

    @Test
    void catalogAndPriceEditsShowOnTheNextSearch() throws Exception {
        String w = word();
        String renamed = word();
        var own = category(api, admin, "Freshness " + token());
        var product = product(own, w + " fresh", "80.00");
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
    }

    @Test
    void searchTextNeverReachesLogsOrErrorBodies(CapturedOutput output) throws Exception {
        String w = word();
        product(category(api, admin, "Privacy " + token()), w + " private", "80.00");
        String typoed = typo(w);
        String missing = word();
        String pageMarker = word();
        String controlMarker = word();
        String sortMarker = word();
        String sortQuery = word();
        var markers = List.of(typoed, missing, pageMarker, controlMarker, sortMarker, sortQuery);

        var found = post(api, body(typoed));
        assertThat(total(successful(found, 200))).isOne();
        var empty = post(api, body(missing));
        assertThat(total(successful(empty, 200))).isZero();
        // A 200 body holds card fields only: neither query is echoed.
        assertOmits(found, markers);
        assertOmits(empty, markers);
        var rejected = List.of(post(api, body(pageMarker, "page", 10)),
                post(api, body(controlMarker + "\u0000")),
                post(api, body(sortQuery, "sort", "NAME_" + sortMarker)));
        for (var response : rejected) {
            assertError(response, 400, "INVALID_REQUEST");
            assertOmits(response, markers);
        }

        String logs = output.getAll();
        // Positive control: the request log is captured, and it names only the status.
        assertThat(logs).contains("HTTP response status=200").contains("HTTP response status=400");
        assertOmits("log", logs, markers);
    }

    @Test
    void markupAndUnicodeAreDataOnly() throws Exception {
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

    @Test
    void overlappingSearchesDuringEditsReturnConsistentPages() throws Exception {
        String w = word();
        var own = category(api, admin, "Overlap " + token());
        var products = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < 6; i++) products.add(product(own, w + " %02d".formatted(i), "200.00"));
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

    private void assertOnly(String q, Map<String, Object> live) throws Exception {
        for (String bucket : BUCKETS) {
            for (String sort : SORTS) {
                var page = search(api, body(q, "price", bucket, "sort", sort));
                if (bucket.equals("ANY") || bucket.equals("UNDER_100")) {
                    assertThat(ids(page)).containsExactly(live.get("id"));
                    assertThat(total(page)).isOne();
                } else {
                    assertThat(total(page)).isZero();
                }
            }
        }
    }

    private Map<String, Object> product(Map<String, Object> category, String name, String sellingPrice)
            throws Exception {
        return listed(api, admin, "MEDICINE", id(category), fields("name", name), sellingPrice);
    }

    private static Map<String, Object> fields(Object... keyValues) {
        Map<String, Object> fields = new HashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) fields.put((String) keyValues[i], keyValues[i + 1]);
        return fields;
    }
}
