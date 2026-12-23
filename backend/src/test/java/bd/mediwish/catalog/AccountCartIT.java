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

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static bd.mediwish.catalog.AccountCartApi.CART;
import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.AccountCartApi.lineIds;
import static bd.mediwish.catalog.AccountCartApi.lines;
import static bd.mediwish.catalog.AccountCartRegressionIT.quantities;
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
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Tickets 24 T5 to T7: the signed-in account cart over real HTTP and PostgreSQL: commands, merge, prices, the line
 * limit, refusals, statement counts and the largest answer. Ownership, account closure, logs and the lost database are
 * in {@code AccountCartRegressionIT}; races are in {@code ConcurrentAccountCartIT}. Each case registers its own Users
 * and Products; the 50 worst-case Products (longest multi-byte text, a main image, Discounts) are seeded once.
 */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountCartIT {
    /** A Bengali letter: one UTF-16 unit that validation counts once and UTF-8 writes as three bytes. */
    private static final String WIDE = "ক";

    private DiscountTestApi api;
    private AccountCartApi carts;
    private CatalogTestApi.Actor admin;
    private Map<String, Object> shelf;
    private List<String> worstCaseProducts;
    /** 52 cheap listed Products for the line limit; seeded on first use. */
    private List<String> many;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        carts = new AccountCartApi(api);
        admin = api.actor("ADMIN");
        shelf = category(api, admin, "Account cart shelf " + token());
        worstCaseProducts = worstCase();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1, T7 sanity. Each command is also sent twice (Rec-1): the second answer is equal and writes nothing.
    @Test
    @Tag("sanity")
    @Tag("contract")
    @Tag("security")
    void commandsRoundTripInStoredOrderAndPriceLikeTheGuestQuote() throws Exception {
        var customer = api.actor("CUSTOMER");
        var empty = cart(carts.get(customer));
        assertThat(lines(empty)).isEmpty();
        assertThat(empty.get("seenPrices")).isEqualTo(List.of());
        assertThat(empty).containsEntry("merge", null);
        assertThat(object(object(empty.get("cart")).get("summary"))).containsEntry("items", "0.00")
                .containsEntry("availableLines", 0);

        String a = product("120.00");
        String b = product("80.00");
        assertThat(lineIds(twice(customer, () -> carts.put(customer, a, 2)))).containsExactly(a);
        assertThat(lineIds(twice(customer, () -> carts.put(customer, b.toUpperCase(Locale.ROOT), 1))))
                .containsExactly(a, b);
        var changed = twice(customer, () -> carts.put(customer, a, 5));
        assertThat(lineIds(changed)).containsExactly(a, b);
        assertThat(lines(changed).getFirst()).containsEntry("quantity", 5);
        // A removed line is gone; removing it again is a no-op answered with the cart.
        var last = twice(customer, () -> carts.delete(customer, b));
        assertThat(lineIds(last)).containsExactly(a);
        assertThat(last).containsEntry("merge", null);

        assertThat(cart(carts.get(customer))).isEqualTo(last);
        assertThat(last.get("cart")).isEqualTo(PublicCartQuoteIT.quote(api, PublicCartQuoteIT.cart(List.of(line(a, 5)))));
        assertThat(object(lines(last).getFirst().get("price"))).as("the public price route")
                .isEqualTo(PublicCatalogIT.priceRoute(api, a));
    }

    // IT-3
    @Test
    @Tag("contract")
    @Tag("security")
    void aMergeSumsCapsAppendsAndReportsEachGuestLine() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("10.00");
        String b = product("20.00");
        String c = product("30.00");
        String d = UUID.randomUUID().toString();
        cart(carts.put(customer, a, 1));
        cart(carts.put(customer, c, 98));
        UUID mergeId = UUID.randomUUID();

        var merged = cart(carts.merge(customer, mergeId.toString().toUpperCase(Locale.ROOT),
                List.of(line(a, 2), line(b, 1), line(c, 5), line(d, 1))));

        assertThat(lineIds(merged)).containsExactly(a, c, b);
        assertThat(lines(merged)).extracting(line -> line.get("quantity")).containsExactly(3, 99, 1);
        var merge = new LinkedHashMap<String, Object>();
        merge.put("mergeId", mergeId.toString());
        merge.put("replayed", false);
        merge.put("merged", List.of(a, b, c));
        merge.put("capped", List.of(c));
        merge.put("notMerged", List.of(Map.of("productId", d, "reason", "UNAVAILABLE")));
        assertThat(merged.get("merge")).isEqualTo(merge);
        assertThat(merged.get("seenPrices")).isEqualTo(List.of());
        assertThat(carts.merges(customer.userId())).isOne();
        assertThat(cart(carts.get(customer))).containsEntry("merge", null);
    }

    // IT-4, R-1
    @Test
    @Tag("contract")
    @Tag("security")
    @Tag("regression")
    void aMergeIdIsAppliedOnceAndAnyRepeatIsAReplay() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("10.00");
        String b = product("12.00");
        String gone = UUID.randomUUID().toString();
        cart(carts.put(customer, a, 1));
        UUID mergeId = UUID.randomUUID();
        var guest = List.of(line(a, 2), line(b, 1), line(gone, 1));
        var first = cart(carts.merge(customer, mergeId, guest));
        var outcome = new LinkedHashMap<>(object(first.get("merge")));
        assertThat(outcome).containsEntry("mergeId", mergeId.toString()).containsEntry("replayed", false)
                .containsEntry("merged", List.of(a, b)).containsEntry("capped", List.of())
                .containsEntry("notMerged", List.of(Map.of("productId", gone, "reason", "UNAVAILABLE")));
        assertThat(lines(first)).extracting(line -> line.get("quantity")).containsExactly(3, 1);
        var stored = carts.fingerprint(customer.userId());

        // Five sends in all, the last with other lines: the stored outcome every time, and no row changes.
        outcome.put("replayed", true);
        var repeats = List.of(guest, guest, guest, List.of(line(b, 7)));
        for (int send = 0; send < repeats.size(); send++) {
            var replay = cart(carts.merge(customer, mergeId, repeats.get(send)));
            assertThat(replay.get("merge")).as("send %d", send + 2).isEqualTo(outcome);
            assertThat(replay.get("cart")).as("send %d", send + 2).isEqualTo(first.get("cart"));
            assertThat(carts.fingerprint(customer.userId())).as("send %d", send + 2).isEqualTo(stored);
        }
        assertThat(carts.merges(customer.userId())).isOne();
        assertThat(cart(carts.get(customer)).get("cart")).isEqualTo(first.get("cart"));
        // A new id is a new selection: it sums again (documented behavior).
        var again = cart(carts.merge(customer, UUID.randomUUID(), List.of(line(a, 2))));
        assertThat(lines(again).getFirst()).containsEntry("quantity", 5);
        assertThat(carts.merges(customer.userId())).isEqualTo(2);
    }

    // IT-5
    @Test
    @Tag("contract")
    @Tag("security")
    void linesAreRepricedOnEveryReadAndSeenPricesMoveOnlyWhenAcknowledged() throws Exception {
        var customer = api.actor("CUSTOMER");
        var both = category(api, admin, "Account cart greater " + token());
        var product = listed(api, admin, "MEDICINE", id(both), Map.of("name", word() + " repriced"), "100.00");
        String p = (String) product.get("id");
        api.discount(admin, "CATEGORY", id(both), "PERCENTAGE", "10", TODAY, null);
        api.discount(admin, "PRODUCT", id(product), "FLAT", "15.00", TODAY, null);           // product 15.00 wins

        var added = cart(carts.put(customer, p, 2));
        assertThat(object(lines(added).getFirst().get("price"))).containsEntry("price", "85.00")
                .containsEntry("saving", "15.00");
        assertThat(added.get("seenPrices")).as("a new line has no seen price").isEqualTo(List.of());
        var seen = cart(carts.seen(customer));
        assertThat(seen.get("seenPrices")).isEqualTo(List.of(Map.of("productId", p, "price", "85.00")));

        api.price(admin, api.get(admin, p), "200.00");
        var repriced = cart(carts.get(customer));
        assertThat(object(lines(repriced).getFirst().get("price"))).containsEntry("sellingPrice", "200.00")
                .containsEntry("price", "180.00").containsEntry("saving", "20.00");               // category 20.00 wins
        assertThat(repriced.get("seenPrices")).isEqualTo(List.of(Map.of("productId", p, "price", "85.00")));
        assertThat(cart(carts.seen(customer)).get("seenPrices"))
                .isEqualTo(List.of(Map.of("productId", p, "price", "180.00")));

        String fresh = product("5.00");
        assertThat(cart(carts.put(customer, fresh, 1)).get("seenPrices"))
                .isEqualTo(List.of(Map.of("productId", p, "price", "180.00")));
        // A forged body on seen-prices is ignored: the server price is stored.
        var forged = api.send("PUT", CART + "/seen-prices", customer,
                Map.of("seenPrices", List.of(Map.of("productId", p, "price", "0.01"))));
        assertThat(cart(forged).get("seenPrices")).isEqualTo(List.of(Map.of("productId", p, "price", "180.00"),
                Map.of("productId", fresh, "price", "5.00")));
    }

    // IT-6
    @Test
    @Tag("contract")
    @Tag("security")
    void onlyListedProductsCanBeAddedAndAnUnlistedLineStaysAsUnavailable() throws Exception {
        var customer = api.actor("CUSTOMER");
        String w = word();
        var inactive = api.price(admin, draft(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " off")), "9.00");
        var unpriced = draft(api, admin, "EQUIPMENT", id(shelf), Map.of("name", w + " draft"));
        var bodies = new ArrayList<String>();
        for (Object hidden : List.of(UUID.randomUUID(), inactive.get("id"), unpriced.get("id"))) {
            var response = carts.put(customer, hidden, 1);
            assertError(response, 404, "NOT_FOUND");
            bodies.add(json(response).get("message").toString());
        }
        assertThat(bodies).containsOnly(bodies.getFirst());
        assertThat(carts.fingerprint(customer.userId())).isEmpty();

        var kept = listed(api, admin, "MEDICINE", id(shelf), Map.of("name", w + " kept"), "60.00");
        String gone = product("70.00");
        cart(carts.put(customer, kept.get("id"), 2));
        cart(carts.put(customer, gone, 1));
        var deactivated = api.edit(admin, api.get(admin, kept.get("id")), Map.of("active", false));
        api.edit(admin, api.get(admin, gone), Map.of("active", false));

        var hidden = cart(carts.get(customer));
        assertThat(lines(hidden)).containsExactly(PublicCartQuoteIT.unavailable((String) kept.get("id"), 2),
                PublicCartQuoteIT.unavailable(gone, 1));
        assertThat(object(object(hidden.get("cart")).get("summary"))).containsEntry("items", "0.00")
                .containsEntry("unavailableLines", 2);
        // An existing line of an unlisted Product can still change and be removed.
        assertThat(lines(cart(carts.put(customer, gone, 4))).get(1)).containsEntry("quantity", 4);
        assertThat(lineIds(cart(carts.delete(customer, gone)))).containsExactly(kept.get("id"));

        api.edit(admin, deactivated, Map.of("active", true));
        assertThat(lines(cart(carts.get(customer))).getFirst()).containsEntry("status", "AVAILABLE")
                .containsEntry("lineTotal", "120.00");
    }

    // IT-7 (the limit)
    @Test
    @Tag("contract")
    @Tag("security")
    void fiftyLinesAreTheLimitForPutsAndMerges() throws Exception {
        var products = many();
        var full = api.actor("CUSTOMER");
        carts.seedLines(full, products.subList(0, MAX_LINES));
        var before = carts.fingerprint(full.userId());
        assertError(carts.put(full, products.get(MAX_LINES), 1), 409, "CART_FULL");
        assertThat(carts.fingerprint(full.userId())).isEqualTo(before);
        assertThat(lines(cart(carts.put(full, products.getFirst(), 7))).getFirst()).containsEntry("quantity", 7);
        var fullMerge = cart(carts.merge(full, UUID.randomUUID(), List.of(line(products.get(1), 1),
                line(products.get(MAX_LINES), 1))));
        assertThat(object(fullMerge.get("merge"))).containsEntry("merged", List.of(products.get(1)))
                .containsEntry("notMerged", List.of(Map.of("productId", products.get(MAX_LINES), "reason", "CART_FULL")));
        // Room opens when a line goes: the Product that did not fit is then the fiftieth.
        assertThat(lines(cart(carts.delete(full, products.getFirst())))).hasSize(MAX_LINES - 1);
        assertThat(lines(cart(carts.put(full, products.get(MAX_LINES), 1)))).hasSize(MAX_LINES);

        var almost = api.actor("CUSTOMER");
        carts.seedLines(almost, products.subList(0, MAX_LINES - 1));
        var merged = cart(carts.merge(almost, UUID.randomUUID(), List.of(line(products.get(49), 1),
                line(products.get(50), 1), line(products.get(51), 1))));
        assertThat(lines(merged)).hasSize(MAX_LINES);
        assertThat(object(merged.get("merge"))).containsEntry("merged", List.of(products.get(49)))
                .containsEntry("notMerged", List.of(Map.of("productId", products.get(50), "reason", "CART_FULL"),
                        Map.of("productId", products.get(51), "reason", "CART_FULL")));
    }

    // IT-7 (refusals), S-2: one row per rule. Other shapes of a value are parser rules; media types and roles are in
    // RouteAccessIT.
    @Test
    @Tag("contract")
    @Tag("security")
    @Tag("regression")
    void tamperedMergeAndLineBodiesAreBoundedRefusalsThatChangeNothing() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product("21.00");
        String b = product("22.00");
        cart(carts.put(customer, a, 2));
        cart(carts.merge(customer, UUID.randomUUID(), List.of(line(b, 1))));
        var before = carts.fingerprint(customer.userId());
        long merges = carts.merges(customer.userId());

        String m = word();
        String x = UUID.randomUUID().toString();
        String one = "{\"productId\":\"" + a + "\",\"quantity\":1}";
        var rows = new LinkedHashMap<String, Callable<HttpResponse<String>>>();
        rows.put("PUT of a malformed Product id",
                () -> api.send("PUT", CART + "/lines/" + m, customer, Map.of("quantity", 1)));
        rows.put("DELETE of a malformed Product id", () -> api.send("DELETE", CART + "/lines/" + m, customer, null));
        var lineBodies = new LinkedHashMap<String, String>();
        lineBodies.put("quantity 0", "{\"quantity\":0}");
        lineBodies.put("quantity 100", "{\"quantity\":100}");
        lineBodies.put("quantity as text", "{\"quantity\":\"1\"}");
        lineBodies.put("unknown key in a line body", "{\"quantity\":1,\"" + m + "\":1}");
        lineBodies.forEach((name, body) ->
                rows.put(name, () -> api.send("PUT", CART + "/lines/" + a, customer, body)));
        var mergeBodies = new LinkedHashMap<String, String>();
        mergeBodies.put("no merge id", "{\"lines\":[" + one + "]}");
        mergeBodies.put("no lines", mergeWith(x, ""));
        mergeBodies.put("51 lines", mergeWith(x, IntStream.rangeClosed(0, MAX_LINES)
                .mapToObj(i -> "{\"productId\":\"" + UUID.randomUUID() + "\",\"quantity\":1}")
                .collect(Collectors.joining(","))));
        mergeBodies.put("a Product twice", mergeWith(x, one + "," + one));
        mergeBodies.put("client price",
                mergeWith(x, "{\"productId\":\"" + a + "\",\"quantity\":1,\"price\":\"" + m + "\"}"));
        mergeBodies.put("unknown key in a merge body",
                "{\"mergeId\":\"" + x + "\",\"" + m + "\":1,\"lines\":[" + one + "]}");
        // Beyond Jackson's nesting depth and still under 16 KiB: unreadable JSON.
        String deep = "{\"mergeId\":\"" + x + "\",\"lines\":" + "[".repeat(2_000) + "\"" + m + "\""
                + "]".repeat(2_000) + "}";
        assertThat(deep.length()).isLessThan(16 * 1024);
        mergeBodies.put("nesting 2,000 deep", deep);
        mergeBodies.forEach((name, body) -> rows.put(name, () -> api.send("POST", CART + "/merges", customer, body)));
        assertAll(rows.entrySet().stream().map(row -> (Executable) () -> {
            var response = row.getValue().call();
            assertThat(response.statusCode()).as(row.getKey()).isEqualTo(400);
            assertError(response, 400, "INVALID_REQUEST");
            assertOmits(response, List.of(m, x, a));
            assertThat(carts.fingerprint(customer.userId())).as(row.getKey()).isEqualTo(before);
        }));
        assertThat(carts.merges(customer.userId())).isEqualTo(merges);
        // The refused merge id was never recorded: its first valid use is a first application.
        assertThat(object(cart(api.send("POST", CART + "/merges", customer, mergeWith(x, one))).get("merge")))
                .containsEntry("replayed", false);

        // The 16 KiB body limit: exactly 16 KiB is read, one byte more is refused.
        String quantity = "{\"quantity\":1}";
        String exact = quantity.substring(0, quantity.length() - 1) + " ".repeat(16 * 1024 - quantity.length()) + "}";
        assertThat(exact).hasSize(16 * 1024);
        assertThat(quantities(cart(api.send("PUT", CART + "/lines/" + a, customer, exact)))).containsEntry(a, 1);
        var stored = carts.fingerprint(customer.userId());
        assertError(api.send("PUT", CART + "/lines/" + a, customer, " " + exact), 400, "INVALID_REQUEST");
        assertThat(carts.fingerprint(customer.userId())).isEqualTo(stored);
    }

    // V4 (and IT-11): every count includes the Bearer filter's own session and User reads.
    @Test
    void readsAndCommandsCostBoundedStatementsAndMergesGrowOnlyByTheirWrittenRows() throws Exception {
        var small = api.actor("CUSTOMER");
        carts.seedLines(small, worstCaseProducts.subList(0, 1));
        var big = api.actor("CUSTOMER");
        carts.seedLines(big, worstCaseProducts.subList(0, MAX_LINES - 1));
        String added = worstCaseProducts.get(MAX_LINES - 1);
        var warm = api.actor("CUSTOMER");
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        var counts = new LinkedHashMap<String, Long>();
        try {
            statistics.setStatisticsEnabled(true);
            cart(carts.put(warm, worstCaseProducts.getFirst(), 1));                             // warm-up of every route
            cart(carts.put(warm, worstCaseProducts.getFirst(), 2));
            cart(carts.get(warm));
            cart(carts.seen(warm));
            cart(carts.delete(warm, worstCaseProducts.getFirst()));
            cart(carts.merge(warm, UUID.randomUUID(), List.of(line(worstCaseProducts.getFirst(), 1))));

            counts.put("get1", count(statistics, () -> carts.get(small), 1));
            counts.put("get49", count(statistics, () -> carts.get(big), MAX_LINES - 1));
            counts.put("putExisting1", count(statistics, () -> carts.put(small, worstCaseProducts.getFirst(), 5), 1));
            counts.put("putExisting49",
                    count(statistics, () -> carts.put(big, worstCaseProducts.getFirst(), 5), MAX_LINES - 1));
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
            var oneLine = List.of(line(worstCaseProducts.getFirst(), 1));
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
        // The Bearer check (3) plus the owner's state, the lines, Products, Discounts and images.
        assertThat(counts.get("get1")).as("a read: Bearer check plus the cart statements").isBetween(5L, 8L);

        // Recorded 2026-12-05, each including the Bearer filter's 3: GET 7 (1 and 49 lines); PUT existing line 11;
        // PUT new line 14; DELETE 10; seen-prices 13 for 1 newly seen line, 61 for 49, 12 when nothing changed;
        // merge 14 for 1 appended line, 63 for 50; merge summing 15 for 1 line, 64 for 50; merge replay 10.
        // Reads, single-line commands, unchanged seen prices and replays are constant in the line count.
        assertThat(counts.get("get49")).as("read, 49 lines vs 1").isEqualTo(counts.get("get1"));
        assertThat(counts.get("putExisting49")).as("PUT existing, 49 lines vs 1").isEqualTo(counts.get("putExisting1"));
        assertThat(counts.get("putNew49")).as("PUT new, 49 lines vs 1").isEqualTo(counts.get("putNew1"));
        assertThat(counts.get("delete50")).as("DELETE, 50 lines vs 2").isEqualTo(counts.get("delete2"));
        assertThat(counts.get("seenAgain49")).as("unchanged seen prices, 49 lines vs 1")
                .isEqualTo(counts.get("seenAgain1"));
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

    /** Sends a cart command twice: the second answer is equal and no row changes. Returns the answer. */
    private Map<String, Object> twice(CatalogTestApi.Actor actor, Callable<HttpResponse<String>> command)
            throws Exception {
        var first = cart(command.call());
        var stored = carts.fingerprint(actor.userId());
        assertThat(cart(command.call())).as("the same command again").isEqualTo(first);
        assertThat(carts.fingerprint(actor.userId())).as("rows after the same command again").isEqualTo(stored);
        return first;
    }

    private static String mergeWith(String mergeId, String rawLines) {
        return "{\"mergeId\":\"" + mergeId + "\",\"lines\":[" + rawLines + "]}";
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

    /** All 50 Products as guest lines of the given quantity. */
    private List<Map<String, Object>> guest(int quantity) {
        var lines = new ArrayList<Map<String, Object>>();
        for (String product : worstCaseProducts) lines.add(line(product, quantity));
        return lines;
    }

    private String product(String price) throws Exception {
        return (String) listed(api, admin, "MEDICINE", id(shelf), Map.of("name", word() + " cart"), price).get("id");
    }

    private List<String> many() throws Exception {
        if (many != null) return many;
        var category = category(api, admin, "Account cart many " + token());
        var ids = new ArrayList<String>();
        for (int i = 0; i < MAX_LINES + 2; i++) {
            ids.add((String) listed(api, admin, "EQUIPMENT", id(category), Map.of("name", word() + " many"), "3.00")
                    .get("id"));
        }
        many = List.copyOf(ids);
        return many;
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
