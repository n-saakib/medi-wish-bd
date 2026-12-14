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
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.OrderHistoryIT.detail;
import static bd.mediwish.catalog.OrderHistoryIT.page;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 33 P-1: a history page and a detail cost a fixed number of SQL statements, whatever the Order and line counts
 * (list of 1 and 25 Orders, details of 1 and 50 lines). The V2 query plans over a seeded table are printed for the
 * evidence, not asserted; timings are informational (Ticket 59 owns performance acceptance).
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderHistoryPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private List<Map<String, Object>> fifty;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        fifty = new ArrayList<>();
        for (int i = 0; i < MAX_LINES; i++) fifty.add(line(checkout.product("3.00"), 1));
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // P-1
    @Test
    void aPageAndADetailCostTheSameStatementsWhateverTheirSize() throws Exception {
        var small = api.actor("CUSTOMER");
        var large = api.actor("CUSTOMER");
        String oneLine = place(small, fifty.subList(0, 1));
        String fiftyLines = place(large, fifty);
        for (int i = 1; i < 25; i++) place(large, fifty.subList(0, 1));
        assertThat(items(page(checkout.history(large, "")), "items")).hasSize(20);

        statements("warm-up", () -> checkout.history(small, ""));
        long one = statements("list of 1", () -> checkout.history(small, ""));
        long twentyFive = statements("list of 25 (page 0)", () -> checkout.history(large, ""));
        long last = statements("list of 25 (page 1)", () -> checkout.history(large, "?page=1"));
        long past = statements("list past the end", () -> checkout.history(large, "?page=9"));
        assertThat(twentyFive).as("a page of 20 of 25 costs as a page of 1").isEqualTo(one);
        assertThat(last).isEqualTo(one);
        assertThat(past).as("past the end skips the page query").isEqualTo(one - 1);

        long detailOne = statements("detail of 1 line", () -> checkout.detail(small, orderId(oneLine)));
        long detailFifty = statements("detail of 50 lines", () -> checkout.detail(large, orderId(fiftyLines)));
        assertThat(items(detail(checkout.detail(large, orderId(fiftyLines))), "lines")).hasSize(MAX_LINES);
        assertThat(detailFifty).as("fifty lines cost as one").isEqualTo(detailOne);
        String unknown = UUID.randomUUID().toString();
        long missing = statements("detail not found", () -> checkout.detail(small, unknown));
        // Ticket 38 adds the cutoff read and Ticket 35 the active collection and the latest visible refund request
        // reads (the customer payment), which a missing Order skips too. Ticket 39 adds no statement to a customer read.
        assertThat(missing).as("not found skips the lines, cutoff, collection and refund queries")
                .isEqualTo(detailOne - 4);
    }

    // P-1: V2 (informational) — 2,000 account Orders over 100 Users plus 2,000 guest Orders, ANALYZE, then EXPLAIN.
    @Test
    void theOwnerQueriesUseTheAccountIndexOnASeededTable() throws Exception {
        var template = api.actor("CUSTOMER");
        String run = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        // A copy of a registered User's row and role per synthetic owner (only id, username, mobile and email differ).
        api.database().update(("WITH copied AS (INSERT INTO users SELECT (jsonb_populate_record(NULL::users, "
                + "to_jsonb(u) || jsonb_build_object('id', gen_random_uuid(), 'username', 'v2_%1$s_' || g, "
                + "'mobile', '015' || lpad(g::text, 8, '0'), 'email', 'v2.%1$s.' || g || '@example.test'))).* "
                + "FROM users u, generate_series(1, 100) g WHERE u.id = ? RETURNING id) "
                + "INSERT INTO user_roles SELECT (jsonb_populate_record(NULL::user_roles, "
                + "to_jsonb(r) || jsonb_build_object('user_id', c.id))).* FROM copied c, user_roles r "
                + "WHERE r.user_id = ?").formatted(run), template.userId(), template.userId());
        api.database().update("INSERT INTO orders (id, tracking_number, status, payment_method, customer_user_id, "
                + "placement_id, request_fingerprint, recipient_name, mobile, address_line, city, items_total, "
                + "saving_total, delivery_fee, original_total, priced_on, placed_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad(g::text, 4, '0') || '-ZZZZ', 'PLACED', 'COD', u.id, "
                + "gen_random_uuid(), repeat('a', 64), 'Synthetic', '01700000000', 'Line', 'City', 10, 0, 0, 10, "
                + "current_date, now() - g * interval '1 minute' "
                + "FROM generate_series(1, 2000) g JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM users "
                + "WHERE username LIKE 'v2\\_" + run + "\\_%') u ON u.n = g % 100");
        api.database().update("INSERT INTO orders (id, tracking_number, status, payment_method, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, "
                + "city, items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad(g::text, 4, '0') || '-YYYY', 'PLACED', 'COD', "
                + "repeat('b', 64), '$argon2id$synthetic', gen_random_uuid(), repeat('a', 64), 'Synthetic', "
                + "'01700000000', 'Line', 'City', 10, 0, 0, 10, current_date, now() FROM generate_series(1, 2000) g");
        api.database().update("ANALYZE orders");
        UUID owner = api.database().single("SELECT customer_user_id FROM orders WHERE tracking_number = 'MW-0001-ZZZZ'",
                UUID.class);

        for (String sql : List.of("SELECT count(*) FROM orders WHERE customer_user_id = '%s'",
                "SELECT id, tracking_number, status, placed_at, original_total FROM orders WHERE customer_user_id = '%s' "
                        + "ORDER BY placed_at DESC, id DESC LIMIT 20 OFFSET 0")) {
            var plan = api.database().query("EXPLAIN " + sql.formatted(owner), row -> row.getString(1));
            System.out.println("Ticket 33 V2 plan: " + String.join(" | ", plan));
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

    /** Statements prepared while one read is answered; prints the count and time for information. */
    private long statements(String label, Callable<HttpResponse<String>> read) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = read.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isIn(200, 404);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 33 P-1 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
