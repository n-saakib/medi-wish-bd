package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.detail;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 34 IT-34-06: whole-request prepared-statement counts (they include the per-request authentication reads). A
 * queue page costs the same for 1 and 20 items, a detail the same for 1 and 50 lines, and a confirm costs its detail
 * plus 4 statements for an account Order with an email (lock, update, audit, outbox) and plus 3 for a guest Order. The V2
 * query plans over 10,000 seeded Orders are printed for the evidence, not asserted; timings are informational.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class StaffOrderPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private List<Map<String, Object>> fifty;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        fifty = new ArrayList<>();
        for (int i = 0; i < MAX_LINES; i++) fifty.add(line(checkout.product("3.00"), 1));
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-34-06 (first: the queue of one item needs a schema with one Order)
    @Test
    @Order(1)
    void queueDetailAndConfirmCostAFixedNumberOfStatements() throws Exception {
        var customer = api.actor("CUSTOMER");
        String oneLine = place(customer, fifty.subList(0, 1));
        assertThat(queue(checkout.staffQueue(moderator, "")).get("totalItems")).isEqualTo(1);
        statements("warm-up", () -> checkout.staffQueue(moderator, ""));
        long one = statements("queue of 1", () -> checkout.staffQueue(moderator, ""));

        String fiftyLines = place(customer, fifty);
        for (int i = 2; i < 25; i++) place(customer, fifty.subList(0, 1));
        assertThat(items(queue(checkout.staffQueue(moderator, "")), "items")).hasSize(20);
        long twenty = statements("queue of 25 (page 0)", () -> checkout.staffQueue(moderator, ""));
        long placed = statements("Placed tab (page 1)", () -> checkout.staffQueue(moderator, "?status=PLACED&page=1"));
        long past = statements("queue past the end", () -> checkout.staffQueue(moderator, "?page=9"));
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(placed).isEqualTo(one);
        assertThat(past).as("past the end skips the page query").isEqualTo(one - 1);

        String small = orderId(oneLine);
        String large = orderId(fiftyLines);
        long detailOne = statements("detail of 1 line", () -> checkout.staffDetail(moderator, small));
        long detailFifty = statements("detail of 50 lines", () -> checkout.staffDetail(moderator, large));
        assertThat(items(detail(checkout.staffDetail(moderator, large)), "lines")).hasSize(MAX_LINES);
        assertThat(detailFifty).as("fifty lines cost as one").isEqualTo(detailOne);
        String unknown = UUID.randomUUID().toString();
        long missing = statements("detail not found", () -> checkout.staffDetail(moderator, unknown));
        // Ticket 37 adds the reviews read, Ticket 40 the assignments read, Ticket 42 the collections read, Ticket 39
        // the REVISIONS and REVISION_CHANGES reads and Ticket 35 the refund requests read, which a missing Order skips
        // too.
        assertThat(missing).as("not found skips the lines, history, reviews, assignments, collections, revisions and "
                + "refunds queries").isEqualTo(detailOne - 8);

        long account = statements("confirm, account with email",
                () -> checkout.staffConfirm(moderator, large, Map.of("version", 0)));
        assertThat(account).as("lock, update, audit, outbox, then the detail").isEqualTo(detailOne + 4);
        var lines = fifty.subList(0, 1);
        String guest = orderId(trackingNumber(placed(checkout.placeGuest(checkout.guest(), CheckoutApi.body(
                UUID.randomUUID(), lines, CheckoutApi.address(), checkout.expectedTotal(lines))), 201, true)));
        long guestConfirm = statements("confirm, guest",
                () -> checkout.staffConfirm(moderator, guest, Map.of("version", 0)));
        assertThat(guestConfirm).as("no outbox row for a guest").isEqualTo(detailOne + 3);
        long stale = statements("confirm refused (stale)",
                () -> checkout.staffConfirm(moderator, guest, Map.of("version", 0)));
        System.out.printf("Ticket 34 IT-34-06 refused confirm: %d statements%n", stale);
    }

    // V2 (informational): 10,000 Orders, three in four PLACED, ANALYZE, then EXPLAIN ANALYZE of the three tab queries.
    @Test
    @Order(2)
    void theTabQueriesOnASeededTable() throws Exception {
        api.database().update("INSERT INTO orders (id, tracking_number, status, payment_method, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, "
                + "city, items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad((g % 10000)::text, 4, '0') || '-V' || lpad((g / 10000)::text, "
                + "3, '0'), CASE WHEN g % 4 = 0 THEN 'CONFIRMED' ELSE 'PLACED' END, 'COD', repeat('b', 64), "
                + "'$argon2id$synthetic', gen_random_uuid(), repeat('a', 64), 'Synthetic', '01700000000', 'Line', 'City', "
                + "10, 0, 0, 10, current_date, now() - g * interval '1 minute' FROM generate_series(1, 10000) g");
        api.database().update("ANALYZE orders");
        api.database().update("ANALYZE order_lines");
        // As StaffOrderRepository.PAGE since Ticket 37 (review inputs from order_reviews).
        String page = "SELECT o.id, o.tracking_number, o.placed_at, o.customer_user_id IS NULL, o.status, "
                + "EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'REJECTED'), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'APPROVED' "
                + "AND r.contents_revision = o.contents_revision), "
                + "o.payment_method, o.original_total FROM orders o %s ORDER BY o.placed_at %s, o.id %2$s "
                + "LIMIT 20 OFFSET 0";
        for (String sql : List.of(page.formatted("WHERE o.status = 'PLACED'", "ASC"),
                page.formatted("WHERE o.status = 'CONFIRMED'", "DESC"), page.formatted("", "DESC"),
                "SELECT count(*) FROM orders o WHERE o.status = 'PLACED'", "SELECT count(*) FROM orders o")) {
            var plan = api.database().query("EXPLAIN (ANALYZE) " + sql, row -> row.getString(1));
            System.out.println("Ticket 34 V2 plan: " + String.join(" | ", plan));
        }
    }

    private String place(CatalogTestApi.Actor actor, List<Map<String, Object>> lines) throws Exception {
        checkout.fillCart(actor, lines);
        return trackingNumber(placed(checkout.placeAccount(actor, checkout.body(UUID.randomUUID(), lines)), 201,
                false));
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    /** Statements prepared while one request is answered; prints the count and time for information. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isIn(200, 404, 409);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 34 IT-34-06 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
