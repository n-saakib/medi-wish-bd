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
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.NotificationTestApi.mobile;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 44 IT C8: whole-request prepared-statement counts (they include the per-request authentication reads). A
 * search costs what a Ticket 34 queue page costs (one count, one page) and one less past the end; the count does not
 * grow with the matches. The query plans over 10,000 seeded guest Orders are printed as evidence, not asserted; the
 * unfiltered page scans guest Orders and sorts (accepted at launch scale, D9; Ticket 59 owns load).
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GuestOrderSearchPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // C8 statement count
    @Test
    @Order(1)
    void aSearchCostsOneCountAndOnePageAndOneLessPastTheEnd() throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        GuestOrderSearchIT.seedOrder(api, null, mobile, now);
        statements("queue warm-up", () -> checkout.staffQueue(moderator, ""));
        long queue = statements("staff queue page", () -> checkout.staffQueue(moderator, ""));
        statements("warm-up", () -> checkout.staffGuestSearch(moderator, Map.of("mobile", mobile)));
        long one = statements("mobile, 1 match", () -> checkout.staffGuestSearch(moderator, Map.of("mobile", mobile)));
        assertThat(one).as("one count and one page, as a Ticket 34 queue page").isEqualTo(queue);

        for (int i = 1; i < 25; i++) GuestOrderSearchIT.seedOrder(api, null, mobile, now.minusMinutes(i));
        assertThat(statements("mobile, 25 matches", () -> checkout.staffGuestSearch(moderator, Map.of("mobile", mobile))))
                .as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(statements("unfiltered", () -> checkout.staffGuestSearch(moderator, Map.of()))).isEqualTo(one);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE customer_user_id IS NULL LIMIT 1", String.class);
        assertThat(statements("tracking number", () -> checkout.staffGuestSearch(moderator,
                Map.of("trackingNumber", tracking)))).isEqualTo(one);
        assertThat(statements("past the end", () -> checkout.staffGuestSearch(moderator,
                Map.of("mobile", mobile, "page", 9)))).as("past the end skips the page query").isEqualTo(one - 1);
        assertThat(statements("no match", () -> checkout.staffGuestSearch(moderator, Map.of("mobile", mobile("016")))))
                .isEqualTo(one - 1);
    }

    // C8 EXPLAIN (informational): 10,000 guest Orders over 50 mobiles, ANALYZE, then EXPLAIN ANALYZE.
    @Test
    @Order(2)
    void thePlansOnASeededTable() throws Exception {
        api.database().update("INSERT INTO orders (id, tracking_number, status, payment_method, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, "
                + "city, items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad((g % 10000)::text, 4, '0') || '-W' || lpad((g / 10000)::text, "
                + "3, '0'), 'PLACED', 'COD', repeat('b', 64), '$argon2id$synthetic', gen_random_uuid(), repeat('a', 64), "
                + "'Synthetic', '0171' || lpad((g % 50)::text, 7, '0'), 'Line', 'City', 10, 0, 0, 10, current_date, "
                + "now() - g * interval '1 minute' FROM generate_series(1, 10000) g");
        api.database().update("ANALYZE orders");
        String page = "SELECT o.id, o.tracking_number, o.placed_at, o.recipient_name, o.mobile, o.status, "
                + "o.original_total FROM orders o WHERE o.customer_user_id IS NULL%s "
                + "ORDER BY o.placed_at DESC, o.id DESC LIMIT 20 OFFSET 0";
        String filtered = " AND o.mobile = '017100000" + "07'";
        for (String sql : List.of(page.formatted(filtered), page.formatted(""),
                "SELECT count(*) FROM orders o WHERE o.customer_user_id IS NULL" + filtered,
                "SELECT count(*) FROM orders o WHERE o.customer_user_id IS NULL")) {
            var plan = api.database().query("EXPLAIN (ANALYZE) " + sql, row -> row.getString(1));
            System.out.println("Ticket 44 C8 plan: " + String.join(" | ", plan));
        }
    }

    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 44 C8 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
