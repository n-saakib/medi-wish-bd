package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.AccountCartApi.cart;
import static bd.mediwish.catalog.AccountCartApi.lines;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.catalog.SearchCatalogFixture.word;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 24 T6 C-1 (concurrent identical merges), C-2 (concurrent different merges and commands, the 50-line limit
 * under a burst), C-3/IT-12 with Ticket 23 C-1 (one consistent price snapshot per cart read and guest quote, V3).
 * The snapshot case runs its own application with the explicit, non-scanned {@code @Primary}
 * {@link ConcurrentDiscountIT.PausedPrices}, which pauses inside
 * {@code CurrentPrices.forProducts(Collection, LocalDate)} after the Products were read; there is no production hook.
 * No sleeps.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ConcurrentAccountCartIT {
    private DiscountTestApi api;
    private AccountCartApi carts;
    private CatalogTestApi.Actor admin;
    private Map<String, Object> shelf;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        carts = new AccountCartApi(api);
        admin = api.actor("ADMIN");
        shelf = category(api, admin, "Concurrent account cart " + token());
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // C-1
    @Test
    void sixIdenticalMergesReleasedTogetherApplyOnce() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product();
        String b = product();
        cart(carts.put(customer, a, 1));
        UUID mergeId = UUID.randomUUID();
        var guest = List.of(line(a, 2), line(b, 3));
        int parallel = 6;
        var barrier = new CyclicBarrier(parallel);
        var replies = new ArrayList<Future<HttpResponse<String>>>();
        try (var executor = Executors.newFixedThreadPool(parallel)) {
            for (int i = 0; i < parallel; i++) {
                replies.add(executor.submit(() -> {
                    barrier.await(10, TimeUnit.SECONDS);
                    return carts.merge(customer, mergeId, guest);
                }));
            }
            int first = 0;
            for (var reply : replies) {
                var response = cart(reply.get(30, TimeUnit.SECONDS));
                var merge = object(response.get("merge"));
                if (Boolean.FALSE.equals(merge.get("replayed"))) first++;
                assertThat(merge).containsEntry("merged", List.of(a, b)).containsEntry("notMerged", List.of());
                assertThat(lines(response)).extracting(line -> line.get("quantity")).containsExactly(3, 3);
            }
            assertThat(first).as("exactly one first application").isOne();
        }
        assertThat(carts.merges(customer.userId())).isOne();
        assertThat(lines(cart(carts.get(customer)))).extracting(line -> line.get("quantity")).containsExactly(3, 3);
    }

    // C-2 (a)
    @Test
    void fourDifferentMergesOfOneProductSumToNinetyNineAndOnlyTheLastIsCapped() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product();
        int parallel = 4;
        var replies = race(parallel, i -> carts.merge(customer, UUID.randomUUID(), List.of(line(a, 30))));
        int capped = 0;
        for (var reply : replies) {
            var response = cart(reply);
            var merge = object(response.get("merge"));
            assertThat(merge).containsEntry("replayed", false).containsEntry("merged", List.of(a))
                    .containsEntry("notMerged", List.of());
            int quantity = (Integer) lines(response).getFirst().get("quantity");
            assertThat(quantity).as("never above 99").isBetween(30, 99);
            if (merge.get("capped").equals(List.of(a))) {
                capped++;
                assertThat(quantity).as("the capping merge is the last write").isEqualTo(99);
            } else {
                assertThat(merge).containsEntry("capped", List.of());
            }
        }
        // 30 + 30 + 30 = 90; the fourth applied merge passes 99 and is the only one capped.
        assertThat(capped).isOne();
        assertThat(lines(cart(carts.get(customer)))).singleElement().satisfies(line ->
                assertThat(line).containsEntry("quantity", 99));
        assertThat(carts.merges(customer.userId())).isEqualTo(4);
    }

    // C-2 (b)
    @Test
    void aMergeRacingAPutAndADeleteOnOneLineEndsInASerialOrder() throws Exception {
        var customer = api.actor("CUSTOMER");
        String a = product();
        // From a line of 5, merge +3, PUT 10 and DELETE in any serial order end as: absent (DELETE last), 10 (PUT
        // last), 3 (PUT, DELETE, merge) or 13 (DELETE, PUT, merge). 8 (5 + 3) or any other value would be a lost update.
        var serialOutcomes = Set.of(0, 10, 3, 13);
        var observed = new java.util.HashSet<Integer>();
        for (int round = 0; round < 6; round++) {
            cart(carts.put(customer, a, 5));
            long mergesBefore = carts.merges(customer.userId());
            var replies = race(3, i -> switch (i) {
                case 0 -> carts.merge(customer, UUID.randomUUID(), List.of(line(a, 3)));
                case 1 -> carts.put(customer, a, 10);
                default -> carts.delete(customer, a);
            });
            for (var reply : replies) cart(reply);
            var stored = api.database().query("SELECT quantity FROM cart_lines WHERE user_id = ? AND product_id = ?",
                    row -> row.getInt(1), customer.userId(), UUID.fromString(a));
            int quantity = stored.isEmpty() ? 0 : stored.getFirst();
            assertThat(serialOutcomes).as("round %d ends in a serial order", round).contains(quantity);
            var read = lines(cart(carts.get(customer)));
            assertThat(read.isEmpty() ? 0 : read.getFirst().get("quantity")).isEqualTo(quantity);
            assertThat(carts.merges(customer.userId())).isEqualTo(mergesBefore + 1);
            observed.add(quantity);
        }
        assertThat(observed).isSubsetOf(serialOutcomes);
        System.out.printf("T24 C-2(b) final quantities observed (0 = removed): %s%n", new java.util.TreeSet<>(observed));
    }

    // C-2 (c)
    @Test
    void fiftyOneFirstTimeLinesRacingIntoFortyNineLeaveExactlyFiftyAndNoDeadlock() throws Exception {
        var products = new ArrayList<String>();
        for (int i = 0; i < 100; i++) products.add(product());
        var customer = api.actor("CUSTOMER");
        carts.seedLines(customer, products.subList(0, 49));
        var contenders = products.subList(49, 100);
        long started = System.nanoTime();
        var replies = race(contenders.size(), i -> carts.put(customer, contenders.get(i), 1));
        var statuses = replies.stream().map(HttpResponse::statusCode).toList();
        assertThat(statuses).as("one line added, the rest refused").containsOnly(200, 409);
        assertThat(statuses.stream().filter(status -> status == 200).count()).isOne();
        for (var reply : replies) {
            if (reply.statusCode() == 409) assertError(reply, 409, "CART_FULL");
            else assertThat(lines(cart(reply))).hasSize(50);
        }
        assertThat(Duration.ofNanos(System.nanoTime() - started)).as("every request completed").isLessThan(
                Duration.ofSeconds(30));
        assertThat(lines(cart(carts.get(customer)))).hasSize(50);
        assertThat(api.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                customer.userId())).isEqualTo(50);
    }

    // C-3 / IT-12 (V3) and Ticket 23 C-1: the account cart and the guest quote each set their own isolation.
    @Test
    void aCartReadSpanningAnAtomicPriceAndDiscountCommitKeepsOneCompleteSnapshot() throws Exception {
        try (var paused = DiscountTestApi.start(15, ConcurrentDiscountIT.PausedPriceConfiguration.class);
             var executor = Executors.newSingleThreadExecutor()) {
            var pausedCarts = new AccountCartApi(paused);
            var staff = paused.actor("ADMIN");
            var customer = paused.actor("CUSTOMER");
            var product = paused.activeProduct(staff, id(paused.category(staff)), "100.00");
            var discount = paused.discount(staff, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            var before = cart(pausedCarts.put(customer, product.get("id"), 3));
            String read = "account cart read";
            assertTuple(read, quoteOf(before), 3, "100.00", "90.00", "10.00", "10");

            // The read: GET pauses after it read the lines and Products; one commit changes the price and Discount.
            var gate = paused.application().bean(ConcurrentDiscountIT.PausedPrices.class).pauseNextRead();
            var reading = executor.submit(() -> pausedCarts.get(customer));
            commitWhilePaused(paused, gate, id(product), "200.00", id(discount), 40);
            var old = cart(reading.get(12, TimeUnit.SECONDS));
            assertTuple(read, quoteOf(old), 3, "100.00", "90.00", "10.00", "10");
            assertThat(old.get("cart")).as(read).isEqualTo(before.get("cart"));
            assertTuple(read, quoteOf(cart(pausedCarts.get(customer))), 3, "200.00", "120.00", "80.00", "40");

            // A command: its write commits first, then its own read snapshot pauses; the answer is complete too.
            String written = "account put";
            gate = paused.application().bean(ConcurrentDiscountIT.PausedPrices.class).pauseNextRead();
            var command = executor.submit(() -> pausedCarts.put(customer, product.get("id"), 4));
            commitWhilePaused(paused, gate, id(product), "300.00", id(discount), 50);
            assertTuple(written, quoteOf(cart(command.get(12, TimeUnit.SECONDS))), 4, "200.00", "120.00", "80.00",
                    "40");
            assertTuple(written, quoteOf(cart(pausedCarts.get(customer))), 4, "300.00", "150.00", "150.00", "50");

            // The guest quote. READ COMMITTED would price the old 100.00 Product with the new 40 % Discount and
            // answer 60.00 (line 180.00), a value neither state can produce.
            String guest = "guest quote";
            var other = paused.activeProduct(staff, id(paused.category(staff)), "100.00");
            var reduced = paused.discount(staff, "PRODUCT", id(other), "PERCENTAGE", "10", TODAY, null);
            var body = PublicCartQuoteIT.cart(List.of(line(other.get("id"), 3)));
            var quoted = PublicCartQuoteIT.quote(paused, body);
            assertTuple(guest, quoted, 3, "100.00", "90.00", "10.00", "10");
            gate = paused.application().bean(ConcurrentDiscountIT.PausedPrices.class).pauseNextRead();
            var quoting = executor.submit(() -> PublicCartQuoteIT.post(paused, body));
            commitWhilePaused(paused, gate, id(other), "200.00", id(reduced), 40);
            var stale = PublicCartQuoteIT.quoted(quoting.get(12, TimeUnit.SECONDS));
            assertTuple(guest, stale, 3, "100.00", "90.00", "10.00", "10");
            assertThat(stale).as(guest).isEqualTo(quoted);
            assertTuple(guest, PublicCartQuoteIT.quote(paused, body), 3, "200.00", "120.00", "80.00", "40");
        }
    }

    private static void commitWhilePaused(DiscountTestApi paused, ConcurrentDiscountIT.ReadGate gate, UUID product,
            String sellingPrice, UUID discount, int percent) throws Exception {
        try {
            assertThat(gate.productLoaded.await(7, TimeUnit.SECONDS)).as("cart read reached price materialization")
                    .isTrue();
            try (Connection writer = paused.database().connect()) {
                writer.setAutoCommit(false);
                try (var statement = writer.prepareStatement(
                        "UPDATE products SET selling_price = ?::numeric, version = version + 1 WHERE id = ?")) {
                    statement.setString(1, sellingPrice);
                    statement.setObject(2, product);
                    assertThat(statement.executeUpdate()).isOne();
                }
                try (var statement = writer.prepareStatement(
                        "UPDATE discounts SET percent = ?, version = version + 1 WHERE id = ?")) {
                    statement.setInt(1, percent);
                    statement.setObject(2, discount);
                    assertThat(statement.executeUpdate()).isOne();
                }
                writer.commit();
            }
        } finally {
            gate.continueRead.countDown();
        }
    }

    /** The account cart's quote: the same shape as a guest quote. */
    private static Map<String, Object> quoteOf(Map<String, Object> accountCart) {
        return object(accountCart.get("cart"));
    }

    /** One complete price tuple: unit prices, Discount, line and summary totals all from the same state. */
    private static void assertTuple(String row, Map<String, Object> quote, int quantity, String sellingPrice,
            String price, String saving, String percent) {
        var line = items(quote, "lines").getFirst();
        assertThat(line).as(row).containsEntry("quantity", quantity);
        assertThat(object(line.get("price"))).as(row).containsEntry("sellingPrice", sellingPrice)
                .containsEntry("price", price).containsEntry("saving", saving)
                .containsEntry("discount", Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", percent));
        String total = PublicCartQuoteIT.times(price, quantity);
        String totalSaving = PublicCartQuoteIT.times(saving, quantity);
        assertThat(line).as(row).containsEntry("lineTotal", total).containsEntry("lineSaving", totalSaving);
        assertThat(object(quote.get("summary"))).as(row).containsEntry("items", total)
                .containsEntry("saving", totalSaving);
    }

    @FunctionalInterface
    private interface Request {
        HttpResponse<String> send(int index) throws Exception;
    }

    /** Sends {@code parallel} requests released together by a barrier; every one must complete within the timeout. */
    private static List<HttpResponse<String>> race(int parallel, Request request) throws Exception {
        var barrier = new CyclicBarrier(parallel);
        var replies = new ArrayList<Future<HttpResponse<String>>>();
        try (var executor = Executors.newFixedThreadPool(parallel)) {
            for (int i = 0; i < parallel; i++) {
                int index = i;
                replies.add(executor.submit(() -> {
                    barrier.await(10, TimeUnit.SECONDS);
                    return request.send(index);
                }));
            }
            var responses = new ArrayList<HttpResponse<String>>();
            for (var reply : replies) responses.add(reply.get(30, TimeUnit.SECONDS));
            return responses;
        }
    }

    private String product() throws Exception {
        return (String) listed(api, admin, "MEDICINE", id(shelf), Map.of("name", word() + " concurrent"), "10.00")
                .get("id");
    }
}
