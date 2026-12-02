package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.PAGE_SIZE;
import static bd.mediwish.catalog.SearchCatalogFixture.body;
import static bd.mediwish.catalog.SearchCatalogFixture.post;
import static bd.mediwish.catalog.SearchCatalogFixture.search;
import static bd.mediwish.catalog.SearchCatalogFixture.total;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 19 search statement counts, worst-case payload size and recorded short-query timings (e2e test plan section
 * 8.4). The timings only catch a hang; they are not a latency target. Written test-first: each case fails on its
 * first search.
 */
@Tag("integration")
class PublicSearchQueriesIT {
    // The frontend reads public JSON with readJsonResponse(response, 256 * 1024).
    private static final int FRONTEND_READ_LIMIT = 262_144;
    private static final long EXPECTED_STATEMENTS = 5;
    private static final long HANG_MILLIS = 5_000;

    @Test
    void searchStatementCountDoesNotGrowWithCardsFiltersOrSorts() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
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
    }

    @Test
    void fullPageStaysBelowTheFrontendReadLimitAndShortQueriesAreRecorded() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var catalog = SearchCatalogFixture.seedCatalog(api, admin);

            String w = word();
            var large = category(api, admin, "Search payload " + token());
            for (int i = 0; i < PAGE_SIZE; i++) {
                String start = w + " %02d ".formatted(i);
                var fields = new LinkedHashMap<String, Object>();
                fields.put("name", sized(start, 160));
                fields.put("brandName", sized(start, 120));
                fields.put("genericName", sized(start, 200));
                fields.put("manufacturer", sized(start, 120));
                fields.put("saleUnit", sized(start, 80));
                fields.put("description", sized(start, 4_000));
                var product = listed(api, admin, "MEDICINE", id(large), fields, "9999.99");
                image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), sized(start, 160));
                api.discount(admin, "PRODUCT", id(product), "FLAT", "15.00", TODAY, null);
            }
            var response = post(api, body(w, "categoryId", large.get("id")));
            var page = successful(response, 200);
            assertThat(total(page)).isEqualTo(PAGE_SIZE);
            assertThat(items(page, "items")).hasSize(PAGE_SIZE).allSatisfy(card -> {
                assertThat(card.get("image")).isNotNull();
                assertThat(object(card.get("price")).get("discount")).isNotNull();
            });
            int pageBytes = response.body().getBytes(StandardCharsets.UTF_8).length;
            assertThat(pageBytes).isLessThan(FRONTEND_READ_LIMIT);

            // Short queries carry the relevance catalog's category; timings are recorded, not targets.
            String categoryId = catalog.categoryId().toString();
            var timings = new LinkedHashMap<String, Long>();
            int n = 0;
            for (String q : List.of("na", "nap", "napa", "nappa", "ac", "ace", "se", "sec", "ph", "pha")) {
                long started = System.nanoTime();
                search(api, body(q, "categoryId", categoryId));
                long millis = (System.nanoTime() - started) / 1_000_000;
                // Recorded by position and length only: the query text stays out of the output.
                timings.put("q" + (++n) + "(len " + q.length() + ")", millis);
                assertThat(millis).as("short query " + n + " finished").isLessThan(HANG_MILLIS);
            }
            System.out.printf("T19 payload bytes: page24=%d limit=%d; short query millis: %s%n", pageBytes,
                    FRONTEND_READ_LIMIT, timings);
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

    /** Distinct ASCII text of exactly {@code length} characters. */
    private static String sized(String start, int length) {
        assertThat(start.length()).isLessThan(length);
        return start + "x".repeat(length - start.length());
    }
}
