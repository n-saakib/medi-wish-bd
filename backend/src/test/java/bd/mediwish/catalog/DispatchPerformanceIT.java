package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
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
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-07 (AC6; no SLA): whole-request prepared-statement counts, as {@code ManualReviewPerformanceIT}.
 * {@code ready}, {@code assignment} and pickup cost the same for 1 and 50 lines and whatever other Orders hold; the
 * delivery list costs the same for 1 and 20 items; the staff detail of an assigned Order costs as that of an
 * unassigned one (the assignments read is one statement, counted in {@code StaffOrderPerformanceIT}). The delivery-list
 * query plans over 10,000 seeded Orders are printed for the evidence, not asserted.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-40-07 dispatch statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class DispatchPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        moderator = api.actor("MODERATOR");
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

    // IT-40-07: commands and the detail
    @Test
    @Order(1)
    void commandsAndTheDetailCostAFixedNumberOfStatements() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String one = dispatch.confirmed(PLAIN, null, moderator).id();
        var lines = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < MAX_LINES; i++) lines.add(line(checkout.product("3.00"), 1));
        @SuppressWarnings("unchecked")
        var fiftyOrder = review.place(null, lines.toArray(new Map[0]));
        String fifty = fiftyOrder.id();
        assertThat(checkout.staffConfirm(moderator, fifty, Map.of("version", review.version(fifty))).statusCode())
                .isEqualTo(200);

        long detailUnassigned = statements("detail, unassigned", 200, () -> checkout.staffDetail(moderator, one));
        long readyOne = statements("ready, 1 line", 200, () -> dispatch.ready(moderator, one, review.version(one),
                d1.id()));
        long readyFifty = statements("ready, 50 lines", 200, () -> dispatch.ready(moderator, fifty,
                review.version(fifty), d1.id()));
        for (int i = 0; i < 3; i++) dispatch.readyOrder(PLAIN, null, moderator, d2);      // other Orders' rows
        long assignOne = statements("assignment, 1 line", 200, () -> dispatch.assignment(moderator, one,
                review.version(one), d2.id()));
        long assignFifty = statements("assignment, 50 lines", 200, () -> dispatch.assignment(moderator, fifty,
                review.version(fifty), d2.id()));
        long detailAssigned = statements("detail, two assignments", 200, () -> checkout.staffDetail(moderator, one));
        long pickupOne = statements("pickup, 1 line", 200, () -> dispatch.pickup(d2.session(), one,
                review.version(one)));
        long pickupFifty = statements("pickup, 50 lines", 200, () -> dispatch.pickup(d2.session(), fifty,
                review.version(fifty)));

        assertThat(readyFifty).as("ready: fifty lines cost as one").isEqualTo(readyOne);
        assertThat(assignFifty).as("assignment: fifty lines cost as one").isEqualTo(assignOne);
        assertThat(pickupFifty).as("pickup: fifty lines cost as one").isEqualTo(pickupOne);
        assertThat(detailAssigned).as("assignments are one read whatever their number").isEqualTo(detailUnassigned);
        System.out.printf("Ticket 40 IT-40-07 ready %d, assignment %d, pickup %d, detail %d statements%n", readyOne,
                assignOne, pickupOne, detailAssigned);
    }

    // IT-40-07: the delivery list
    @Test
    @Order(2)
    void theDeliveryListCostsTheSameForOneAndTwentyItems() throws Exception {
        var single = dispatch.deliveryPerson();
        var busy = dispatch.deliveryPerson();
        dispatch.readyOrder(PLAIN, null, moderator, single);
        for (int i = 0; i < 20; i++) dispatch.readyOrder(PLAIN, null, moderator, busy);
        String query = "?status=" + READY;
        assertThat(items(deliveryPage(dispatch.deliveryOrders(single.session(), query)), "items")).hasSize(1);
        assertThat(items(deliveryPage(dispatch.deliveryOrders(busy.session(), query)), "items")).hasSize(20);
        long oneItem = statements("delivery list of 1", 200, () -> dispatch.deliveryOrders(single.session(), query));
        long twenty = statements("delivery list of 20", 200, () -> dispatch.deliveryOrders(busy.session(), query));
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(oneItem);
    }

    // IT-40-07 (informational): 10,000 Orders, assigned to a few DeliveryPeople, ANALYZE, then EXPLAIN ANALYZE.
    @Test
    @Order(3)
    void theDeliveryListQueriesOnASeededTable() throws Exception {
        var people = new ArrayList<DispatchTestApi.Person>();
        for (int i = 0; i < 4; i++) people.add(dispatch.deliveryPerson());
        String ids = String.join(",", people.stream().map(person -> "'" + person.id() + "'::uuid").toList());
        api.database().update("INSERT INTO orders (id, tracking_number, status, payment_method, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, "
                + "city, items_total, saving_total, delivery_fee, original_total, priced_on, placed_at, "
                + "delivery_person_user_id, dispatched_contents_revision, dispatched_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad((g % 10000)::text, 4, '0') || '-D' || lpad((g / 10000)::text, "
                + "3, '0'), s.status, 'COD', repeat('b', 64), '$argon2id$synthetic', gen_random_uuid(), repeat('a', 64), "
                + "'Synthetic', '01700000000', 'Line', 'City', 10, 0, 0, 10, current_date, "
                + "now() - g * interval '1 minute', CASE WHEN s.status IN ('READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY') "
                + "THEN (ARRAY[" + ids + "])[1 + g % 4] END, CASE WHEN s.status = 'OUT_FOR_DELIVERY' THEN 1 END, "
                + "CASE WHEN s.status = 'OUT_FOR_DELIVERY' THEN now() END FROM generate_series(1, 10000) g "
                + "CROSS JOIN LATERAL (SELECT (ARRAY['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', "
                + "'CANCELLED'])[1 + g % 5] AS status) s");
        api.database().update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, "
                + "sale_unit, require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) "
                + "SELECT o.id, 1, 'PRODUCT', gen_random_uuid(), 'Synthetic', NULL, '1 piece', false, 1, 10, NULL, 10, "
                + "0, 10 FROM orders o WHERE o.guest_password_verifier = '$argon2id$synthetic'");
        for (String table : List.of("orders", "order_lines")) api.database().update("ANALYZE " + table);
        String person = "'" + people.getFirst().id() + "'::uuid";
        String filter = "WHERE o.delivery_person_user_id = " + person + " AND o.status = '%s'";
        for (String status : List.of(READY, DispatchTestApi.OUT)) {
            for (String sql : List.of("SELECT o.id, o.tracking_number, o.version, o.status, o.recipient_name, o.mobile, "
                    + "o.address_line, o.city, o.original_total FROM orders o " + filter.formatted(status)
                    + " ORDER BY o.placed_at ASC, o.id ASC LIMIT 20 OFFSET 0",
                    "SELECT count(*) FROM orders o " + filter.formatted(status))) {
                var plan = api.database().query("EXPLAIN (ANALYZE) " + sql, row -> row.getString(1));
                System.out.println("Ticket 40 IT-40-07 plan: " + String.join(" | ", plan));
            }
        }
        long started = System.nanoTime();
        deliveryPage(dispatch.deliveryOrders(people.getFirst().session(), "?status=" + READY));
        System.out.printf("Ticket 40 IT-40-07 delivery list over 10,000 Orders: %d ms%n",
                (System.nanoTime() - started) / 1_000_000);
    }

    /** Statements prepared while one request is answered with {@code status}; prints the count and time. */
    private long statements(String label, int status, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(status);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 40 IT-40-07 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
