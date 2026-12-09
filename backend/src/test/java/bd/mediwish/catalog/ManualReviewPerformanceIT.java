package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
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
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-09 (V2, AC6): whole-request prepared-statement counts, as {@code StaffOrderPerformanceIT} (they
 * include the per-request authentication reads). An approve costs its detail plus 4 statements (lock, review inputs,
 * version bump, review row) and a reject its detail plus 6 (lock, review inputs, cancel, review row, status change,
 * outbox), for 1 or 50 lines and whatever reviews other Orders have; a refused command stops after the lock or the
 * review inputs. A Review-queue page costs the same for 1 and 20 items and skips the page query past the end; a detail
 * costs the same for 1 and 50 lines. The review-queue query plans over 10,000 seeded Orders are printed for the
 * evidence, not asserted; timings are informational (no SLA, Ticket 59).
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ManualReviewPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor customer;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        moderator = api.actor("MODERATOR");
        customer = api.actor("CUSTOMER");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-37-09 (first: the Review queue of one item needs a schema with one flagged Order)
    @Test
    @Order(1)
    void reviewCommandsQueueAndDetailCostAFixedNumberOfStatements() throws Exception {
        var one = review.flagged(customer);
        assertThat(queue(checkout.staffQueue(moderator, REVIEW_QUEUE)).get("totalItems")).isEqualTo(1);
        statements("warm-up", 200, () -> checkout.staffQueue(moderator, REVIEW_QUEUE));
        long queueOne = statements("Review queue of 1", 200, () -> checkout.staffQueue(moderator, REVIEW_QUEUE));

        var lines = new ArrayList<Map<String, Object>>();
        lines.add(line(review.flaggedProduct().get("id"), 1));
        for (int i = 1; i < MAX_LINES; i++) lines.add(line(checkout.product("3.00"), 1));
        @SuppressWarnings("unchecked")
        var fifty = review.place(customer, lines.toArray(new Map[0]));
        var others = new ArrayList<ManualReviewTestApi.Placed>();
        for (int i = 2; i < 25; i++) others.add(review.flagged(customer));
        review.plain(customer);
        assertThat(items(queue(checkout.staffQueue(moderator, REVIEW_QUEUE)), "items")).hasSize(20);
        long queueTwenty = statements("Review queue of 25 (page 0)", 200,
                () -> checkout.staffQueue(moderator, REVIEW_QUEUE));
        long queueLast = statements("Review queue page 1", 200,
                () -> checkout.staffQueue(moderator, REVIEW_QUEUE + "&page=1"));
        long queuePast = statements("Review queue past the end", 200,
                () -> checkout.staffQueue(moderator, REVIEW_QUEUE + "&page=9"));
        assertThat(queueTwenty).as("a page of 20 costs as a page of 1").isEqualTo(queueOne);
        assertThat(queueLast).isEqualTo(queueOne);
        assertThat(queuePast).as("past the end skips the page query").isEqualTo(queueOne - 1);
        for (String page : List.of("-1", "1000000000")) {
            assertError(checkout.staffQueue(moderator, REVIEW_QUEUE + "&page=" + page), 400, "INVALID_REQUEST");
        }

        long detailOne = statements("detail of 1 line", 200, () -> checkout.staffDetail(moderator, one.id()));
        long detailFifty = statements("detail of 50 lines", 200, () -> checkout.staffDetail(moderator, fifty.id()));
        assertThat(items(review.detail(moderator, fifty.id()), "lines")).hasSize(MAX_LINES);
        assertThat(detailFifty).as("fifty lines cost as one").isEqualTo(detailOne);

        // Reviews on other Orders do not change a command's cost.
        long approveOne = statements("approve, 1 line", 200, () -> review.approve(moderator, one.id(), 0));
        long approveFifty = statements("approve, 50 lines", 200, () -> review.approve(moderator, fifty.id(), 0));
        long rejectAccount = statements("reject, account", 200, () -> review.reject(moderator, others.get(0).id(), 0,
                "Synthetic reason"));
        var guest = review.mixed(null);
        long rejectGuest = statements("reject, guest", 200, () -> review.reject(moderator, guest.id(), 0,
                "Synthetic reason"));
        assertThat(approveOne).as("lock, review inputs, version, review row, then the detail")
                .isEqualTo(detailOne + 4);
        assertThat(approveFifty).isEqualTo(approveOne);
        assertThat(rejectAccount).as("lock, review inputs, cancel, review row, status change, outbox, then the detail")
                .isEqualTo(detailOne + 6);
        assertThat(rejectGuest).as("the outbox row is written for a guest too").isEqualTo(rejectAccount);

        long staleVersion = statements("approve refused (stale version)", 409,
                () -> review.approve(moderator, others.get(1).id(), 7));
        long staleState = statements("approve refused (already approved)", 409,
                () -> review.approve(moderator, one.id(), 1));
        long missing = statements("approve refused (not found)", 404,
                () -> review.approve(moderator, java.util.UUID.randomUUID(), 0));
        assertThat(staleState).as("the refusal reads the review inputs, writes nothing").isEqualTo(staleVersion + 1);
        assertThat(missing).isEqualTo(staleVersion);
        assertThat(staleState).isLessThan(approveOne);
        System.out.printf("Ticket 37 IT-37-09 queue %d, detail %d, approve %d, reject %d statements%n", queueOne,
                detailOne, approveOne, rejectAccount);
    }

    // V2 (informational): 10,000 Orders, one in three flagged, some reviewed, ANALYZE, then EXPLAIN ANALYZE.
    @Test
    @Order(2)
    void theReviewQueueQueriesOnASeededTable() throws Exception {
        api.database().update("INSERT INTO orders (id, tracking_number, status, payment_method, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, "
                + "city, items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad((g % 10000)::text, 4, '0') || '-R' || lpad((g / 10000)::text, "
                + "3, '0'), CASE WHEN g % 4 = 0 THEN 'CONFIRMED' ELSE 'PLACED' END, 'COD', repeat('b', 64), "
                + "'$argon2id$synthetic', gen_random_uuid(), repeat('a', 64), 'Synthetic', '01700000000', 'Line', 'City', "
                + "10, 0, 0, 10, current_date, now() - g * interval '1 minute' FROM generate_series(1, 10000) g");
        api.database().update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, "
                + "sale_unit, require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) "
                + "SELECT o.id, 1, 'PRODUCT', gen_random_uuid(), 'Synthetic', NULL, '1 piece', "
                + "(get_byte(uuid_send(o.id), 0) % 3 = 0), 1, 10, NULL, 10, 0, 10 FROM orders o "
                + "WHERE o.guest_password_verifier = '$argon2id$synthetic'");
        api.database().update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, "
                + "reason, actor_user_id, occurred_at, request_id) SELECT gen_random_uuid(), o.id, 'APPROVED', 1, 1, NULL, "
                + "NULL, now(), NULL FROM orders o WHERE o.guest_password_verifier = '$argon2id$synthetic' "
                + "AND get_byte(uuid_send(o.id), 1) % 5 = 0");
        for (String table : List.of("orders", "order_lines", "order_reviews")) api.database().update("ANALYZE " + table);
        // As StaffOrderRepository.PAGE and PENDING_FILTER since Ticket 37.
        String pending = "WHERE o.status IN ('PLACED', 'CONFIRMED') "
                + "AND EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation) "
                + "AND NOT EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND (r.decision = 'REJECTED' "
                + "OR (r.decision = 'APPROVED' AND r.contents_revision = o.contents_revision)))";
        String page = "SELECT o.id, o.tracking_number, o.placed_at, o.customer_user_id IS NULL, o.status, "
                + "EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'REJECTED'), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'APPROVED' "
                + "AND r.contents_revision = o.contents_revision), "
                + "o.payment_method, o.original_total FROM orders o %s ORDER BY o.placed_at %s, o.id %2$s "
                + "LIMIT 20 OFFSET 0";
        for (String sql : List.of(page.formatted(pending, "ASC"), page.formatted("", "DESC"),
                "SELECT count(*) FROM orders o " + pending)) {
            var plan = api.database().query("EXPLAIN (ANALYZE) " + sql, row -> row.getString(1));
            System.out.println("Ticket 37 V2 plan: " + String.join(" | ", plan));
        }
        long started = System.nanoTime();
        queue(checkout.staffQueue(moderator, REVIEW_QUEUE));
        System.out.printf("Ticket 37 V2 Review queue over 10,000 Orders: %d ms%n", (System.nanoTime() - started) / 1_000_000);
    }

    /** Statements prepared while one request is answered with {@code status}; prints the count and time. */
    private long statements(String label, int status, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(status);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 37 IT-37-09 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
