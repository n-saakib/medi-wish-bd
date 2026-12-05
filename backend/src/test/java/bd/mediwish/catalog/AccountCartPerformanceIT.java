package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.AccountCartApi.lines;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static bd.mediwish.catalog.PublicCartQuoteIT.FRONTEND_READ_LIMIT;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 24 T7 nonfunctional checks of the account cart: V4 statement counts of the read and every command, the
 * worst-case 50-line response against the frontend read limit, and an informational local latency record. All cases
 * share 50 worst-case Products (maximum-length multi-byte text, a main image, Discounts) seeded once.
 */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountCartPerformanceIT {
    /** A Bengali letter: one UTF-16 unit that validation counts once and UTF-8 writes as three bytes. */
    private static final String WIDE = "ক";
    private static final int RUNS = 5;

    private DiscountTestApi api;
    private AccountCartApi carts;
    private CatalogTestApi.Actor admin;
    private List<String> products;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        carts = new AccountCartApi(api);
        admin = api.actor("ADMIN");
        products = worstCase();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // V4: every count includes the Bearer filter's own session and User reads.
    @Test
    void readsAndCommandsCostBoundedStatementsAndMergesGrowOnlyByTheirWrittenRows() throws Exception {
        var small = api.actor("CUSTOMER");
        carts.seedLines(small, products.subList(0, 1));
        var big = api.actor("CUSTOMER");
        carts.seedLines(big, products.subList(0, MAX_LINES - 1));
        String added = products.get(MAX_LINES - 1);
        var warm = api.actor("CUSTOMER");
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        var counts = new LinkedHashMap<String, Long>();
        try {
            statistics.setStatisticsEnabled(true);
            cart(carts.put(warm, products.getFirst(), 1));                                      // warm-up of every route
            cart(carts.put(warm, products.getFirst(), 2));
            cart(carts.get(warm));
            cart(carts.seen(warm));
            cart(carts.delete(warm, products.getFirst()));
            cart(carts.merge(warm, UUID.randomUUID(), List.of(line(products.getFirst(), 1))));

            counts.put("get1", count(statistics, () -> carts.get(small), 1));
            counts.put("get49", count(statistics, () -> carts.get(big), MAX_LINES - 1));
            counts.put("putExisting1", count(statistics, () -> carts.put(small, products.getFirst(), 5), 1));
            counts.put("putExisting49", count(statistics, () -> carts.put(big, products.getFirst(), 5), MAX_LINES - 1));
            counts.put("putNew1", count(statistics, () -> carts.put(small, added, 1), 2));
            counts.put("putNew49", count(statistics, () -> carts.put(big, added, 1), MAX_LINES));
            counts.put("delete2", count(statistics, () -> carts.delete(small, added), 1));
            counts.put("delete50", count(statistics, () -> carts.delete(big, added), MAX_LINES - 1));
            counts.put("seenFirst1", count(statistics, () -> carts.seen(small), 1));
            counts.put("seenFirst49", count(statistics, () -> carts.seen(big), MAX_LINES - 1));
            counts.put("seenAgain1", count(statistics, () -> carts.seen(small), 1));
            counts.put("seenAgain49", count(statistics, () -> carts.seen(big), MAX_LINES - 1));

            var mergeOne = api.actor("CUSTOMER");
            var mergeFifty = api.actor("CUSTOMER");
            UUID oneId = UUID.randomUUID();
            UUID fiftyId = UUID.randomUUID();
            var oneLine = List.of(line(products.getFirst(), 1));
            var fiftyLines = guest(1);
            counts.put("merge1", count(statistics, () -> carts.merge(mergeOne, oneId, oneLine), 1));
            counts.put("merge50", count(statistics, () -> carts.merge(mergeFifty, fiftyId, fiftyLines), MAX_LINES));
            counts.put("mergeSum1", count(statistics, () -> carts.merge(mergeOne, UUID.randomUUID(), oneLine), 1));
            counts.put("mergeSum50", count(statistics, () -> carts.merge(mergeFifty, UUID.randomUUID(), fiftyLines),
                    MAX_LINES));
            counts.put("replay1", count(statistics, () -> carts.merge(mergeOne, oneId, oneLine), 1));
            counts.put("replay50", count(statistics, () -> carts.merge(mergeFifty, fiftyId, fiftyLines), MAX_LINES));
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
        System.out.println("T7 account cart statements: " + counts);

        // Recorded 2026-12-05, each including the Bearer filter's 3: GET 7 (1 and 49 lines); PUT existing line 11;
        // PUT new line 14; DELETE 10; seen-prices 13 for 1 newly seen line, 61 for 49, 12 when nothing changed;
        // merge 14 for 1 appended line, 63 for 50; merge summing 15 for 1 line, 64 for 50; merge replay 10.
        // Reads, single-line commands, unchanged seen prices and replays are constant in the line count.
        assertThat(counts.get("get49")).as("read, 49 lines vs 1").isEqualTo(counts.get("get1"));
        assertThat(counts.get("putExisting49")).as("PUT existing, 49 lines vs 1").isEqualTo(counts.get("putExisting1"));
        assertThat(counts.get("putNew49")).as("PUT new, 49 lines vs 1").isEqualTo(counts.get("putNew1"));
        assertThat(counts.get("delete50")).as("DELETE, 50 lines vs 2").isEqualTo(counts.get("delete2"));
        assertThat(counts.get("seenAgain49")).as("unchanged seen prices, 49 lines vs 1").isEqualTo(counts.get("seenAgain1"));
        assertThat(counts.get("replay50")).as("merge replay, 50 lines vs 1").isEqualTo(counts.get("replay1"));
        for (String constant : List.of("get1", "putExisting1", "putNew1", "delete2", "seenAgain1", "replay1")) {
            assertThat(counts.get(constant)).as(constant).isPositive().isLessThanOrEqualTo(16);
        }
        // Writes grow by exactly one statement per written row, never by a read per line (no N+1): newly seen prices
        // are one UPDATE each, a merge one INSERT per appended line or one UPDATE per summed line.
        assertThat(counts.get("seenFirst49") - counts.get("seenFirst1")).as("one UPDATE per newly seen price")
                .isEqualTo(MAX_LINES - 2);
        assertThat(counts.get("merge50") - counts.get("merge1")).as("one INSERT per appended line")
                .isEqualTo(MAX_LINES - 1);
        assertThat(counts.get("mergeSum50") - counts.get("mergeSum1")).as("one UPDATE per summed line")
                .isEqualTo(MAX_LINES - 1);
    }

    // T7 size bound
    @Test
    void aWorstCaseFiftyLineAccountCartStaysBelowTheFrontendReadLimit() throws Exception {
        var customer = api.actor("CUSTOMER");
        assertThat(lines(cart(carts.merge(customer, UUID.randomUUID(), guest(99))))).hasSize(MAX_LINES);
        cart(carts.seen(customer));
        // A second selection of the same Products: every line merged and capped, with 50 seen prices.
        var response = carts.merge(customer, UUID.randomUUID(), guest(1));
        var body = cart(response);
        assertThat(lines(body)).hasSize(MAX_LINES).allSatisfy(line -> {
            assertThat(line).containsEntry("status", "AVAILABLE").containsEntry("quantity", 99);
            assertThat(object(line.get("product")).get("image")).isNotNull();
            assertThat(object(line.get("price")).get("discount")).isNotNull();
        });
        assertThat((String) object(lines(body).getFirst().get("product")).get("name")).hasSize(160);
        assertThat((List<?>) body.get("seenPrices")).hasSize(MAX_LINES);
        assertThat((List<?>) object(body.get("merge")).get("capped")).hasSize(MAX_LINES);
        int merged = response.body().getBytes(StandardCharsets.UTF_8).length;
        int read = carts.get(customer).body().getBytes(StandardCharsets.UTF_8).length;
        // Recorded 2026-12-05: merge 116,525 bytes, GET 112,525 bytes, limit 262,144 (about 44 % of it).
        System.out.printf("T7 account cart bytes: merge50=%d, get50=%d, limit=%d%n", merged, read, FRONTEND_READ_LIMIT);
        assertThat(merged).as("worst-case merge response").isLessThan(FRONTEND_READ_LIMIT);
        assertThat(read).as("worst-case read").isLessThan(merged).isLessThan(FRONTEND_READ_LIMIT);
    }

    // T7 latency record (informational; Q23 belongs to Ticket 59)
    @Test
    void recordsLocalLatencyOfAFiftyLineReadAndMerge() throws Exception {
        var reader = api.actor("CUSTOMER");
        cart(carts.merge(reader, UUID.randomUUID(), guest(1)));
        for (int i = 0; i < 2; i++) cart(carts.get(reader));                                   // warm-up
        var reads = new ArrayList<Long>();
        for (int i = 0; i < RUNS; i++) reads.add(timed(() -> carts.get(reader)));
        var merges = new ArrayList<Long>();
        for (int i = 0; i < RUNS; i++) {
            var customer = api.actor("CUSTOMER");
            UUID mergeId = UUID.randomUUID();
            var lines = guest(1);
            merges.add(timed(() -> carts.merge(customer, mergeId, lines)));
        }
        // Recorded 2026-12-05 on the local Windows cluster: GET 11-19 ms, merge 31-65 ms (medians of 5 warm runs,
        // two suite runs).
        long readMedian = median(reads);
        long mergeMedian = median(merges);
        System.out.printf("T7 account cart latency ms (median of %d local runs): get50=%d, merge50=%d%n", RUNS,
                readMedian, mergeMedian);
        assertThat(readMedian).as("generous sanity bound only").isLessThan(5_000);
        assertThat(mergeMedian).as("generous sanity bound only").isLessThan(5_000);
    }

    /** Prepared statements of one {@code 200} cart request with {@code size} lines in its answer. */
    private static long count(Statistics statistics, Callable<HttpResponse<String>> request, int size)
            throws Exception {
        statistics.clear();
        var response = request.call();
        long statements = statistics.getPrepareStatementCount();
        assertThat(lines(cart(response))).hasSize(size);
        return statements;
    }

    /** Wall milliseconds of one {@code 200} 50-line cart request. */
    private static long timed(Callable<HttpResponse<String>> request) throws Exception {
        long start = System.nanoTime();
        var response = request.call();
        long elapsed = (System.nanoTime() - start) / 1_000_000;
        assertThat(lines(cart(response))).hasSize(MAX_LINES);
        return elapsed;
    }

    private static long median(List<Long> values) {
        var sorted = values.stream().sorted().toList();
        return sorted.get(sorted.size() / 2);
    }

    /** All 50 Products as guest lines of the given quantity. */
    private List<Map<String, Object>> guest(int quantity) {
        var lines = new ArrayList<Map<String, Object>>();
        for (String product : products) lines.add(line(product, quantity));
        return lines;
    }

    /**
     * 50 listed Products with the longest text validation allows, in three-byte UTF-8 letters (name 160, generic name
     * 200, Sale Unit 80, main image alt text 160), selling price and MRP 9,999,999.99, and two Discounts (10 % wins).
     */
    private List<String> worstCase() throws Exception {
        String w = word();
        var shelf = category(api, admin, "Account cart payload " + token());
        var ids = new ArrayList<String>();
        for (int i = 0; i < MAX_LINES; i++) {
            String start = w + " %02d ".formatted(i);
            var fields = new LinkedHashMap<String, Object>();
            fields.put("name", sized(start, 160));
            fields.put("genericName", sized(start, 200));
            fields.put("saleUnit", sized(start, 80));
            var created = draft(api, admin, "MEDICINE", id(shelf), fields);
            assertThat(created).containsEntry("name", fields.get("name"));
            var pricing = new LinkedHashMap<String, Object>();
            pricing.put("sellingPrice", "9999999.99");
            pricing.put("mrp", "9999999.99");
            pricing.put("version", created.get("version"));
            var priced = successful(api.send("PUT", "/api/staff/products/" + created.get("id") + "/pricing", admin,
                    pricing), 200);
            var product = api.edit(admin, priced, Map.of("active", true));
            String altText = sized(start, 160);
            assertThat(image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), altText))
                    .containsEntry("altText", altText);
            ids.add((String) product.get("id"));
        }
        api.discount(admin, "CATEGORY", id(shelf), "PERCENTAGE", "10", TODAY, null);
        api.discount(admin, "PRODUCT", UUID.fromString(ids.getFirst()), "FLAT", "15.00", TODAY, null);
        return List.copyOf(ids);
    }

    /** {@code start} then three-byte letters, exactly {@code length} UTF-16 units. */
    private static String sized(String start, int length) {
        assertThat(start.length()).isLessThan(length);
        return start + WIDE.repeat(length - start.length());
    }
}
