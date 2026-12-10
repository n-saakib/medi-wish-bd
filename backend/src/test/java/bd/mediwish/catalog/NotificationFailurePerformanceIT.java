package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.net.http.HttpResponse;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.pairs;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 IT-52-07 (AC6; C16): whole-request prepared-statement counts, as {@code StaffOrderPerformanceIT} (they
 * include the fixed per-request authentication reads). The per-Order read costs the same for one delivery and for Order
 * F5 (three events, five deliveries, two follow-ups); the failed list costs the same for 1 and 20 items and on its last
 * and out-of-range pages; a follow-up costs service 1 + N + 1 plus the authentication constant, asserted as
 * {@code count(N=8) - count(N=1) = 7}. The plans over 10,000 Orders and 20,000 deliveries are printed, not asserted.
 * The Ticket 34 detail count is {@code StaffOrderPerformanceIT}'s (unedited); the worker pass count is IT-26-08a's.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class NotificationFailurePerformanceIT {
    private static final List<String> ALL_PAIRS = List.of("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL",
            "ORDER_CONFIRMED/SMS", "ORDER_CONFIRMED/EMAIL", "ORDER_REJECTED/SMS", "ORDER_REJECTED/EMAIL",
            "ORDER_OUT_FOR_DELIVERY/SMS", "ORDER_OUT_FOR_DELIVERY/EMAIL");

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        dispatch = new DispatchTestApi(new ManualReviewTestApi(checkout));
        moderator = api.actor("MODERATOR");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        ControlledNotificationProviders.reset();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @Order(1)
    @DisplayName("IT-52-07 the failed list costs the same for 1 and 20 items, on its last and past-the-end pages")
    void theFailedListCostsAFixedNumberOfStatements() throws Exception {
        refusedGuestOrders(1);
        assertThat(notifications.affectedPage(moderator, 0)).containsEntry("totalItems", 1);
        statements("warm-up", () -> notifications.affectedResponse(moderator, "?messages=FAILED&page=0"));
        long one = statements("failed list of 1", () -> notifications.affectedResponse(moderator,
                "?messages=FAILED&page=0"));

        refusedGuestOrders(20);
        var first = notifications.affectedPage(moderator, 0);
        assertThat(items(first, "items")).hasSize(20);
        assertThat(first).containsEntry("size", 20).containsEntry("totalItems", 21);
        long twenty = statements("failed list of 21 (page 0)", () -> notifications.affectedResponse(moderator,
                "?messages=FAILED&page=0"));
        long last = statements("failed list last page", () -> notifications.affectedResponse(moderator,
                "?messages=FAILED&page=1"));
        long past = statements("failed list past the end", () -> notifications.affectedResponse(moderator,
                "?messages=FAILED&page=9"));
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(last).isEqualTo(one);
        assertThat(past).as("past the end is bounded").isLessThanOrEqualTo(one);
    }

    @Test
    @Order(2)
    @DisplayName("IT-52-07 the per-Order read costs the same for one delivery and for Order F5 with follow-ups")
    void theMessageReadCostsAFixedNumberOfStatements() throws Exception {
        var guest = notifications.guestOrder();
        notifications.drain();
        UUID guestId = notifications.orderId(guest.tracking());
        var f5 = fivePairOrder();
        notifications.seedOutcome(f5.tracking(), "ORDER_PLACED", "SMS", "FAILED", "REJECTED");
        notifications.seedOutcome(f5.tracking(), "ORDER_OUT_FOR_DELIVERY", "EMAIL", "FAILED", "REJECTED");
        notifications.followUp(moderator, f5.id(), pairs("ORDER_PLACED/SMS", "ORDER_OUT_FOR_DELIVERY/EMAIL"));
        assertThat(notifications.staffMessages(moderator, f5.id())).containsEntry("totalItems", 5);

        statements("warm-up", () -> notifications.messagesResponse(moderator, guestId));
        long single = statements("messages of 1 delivery", () -> notifications.messagesResponse(moderator, guestId));
        long five = statements("messages of Order F5", () -> notifications.messagesResponse(moderator, f5.id()));
        long missing = statements("messages not found", () -> notifications.messagesResponse(moderator,
                UUID.randomUUID()));
        assertThat(five).as("five deliveries cost as one").isEqualTo(single);
        assertThat(missing).as("not found is bounded").isLessThanOrEqualTo(single);
    }

    @Test
    @Order(3)
    @DisplayName("IT-52-07 a follow-up costs one UPDATE per listed pair: count(N=8) - count(N=1) = 7")
    void aFollowUpCostsOneUpdatePerPair() throws Exception {
        var f5 = fivePairOrder();
        notifications.seedOutcome(f5.tracking(), "ORDER_PLACED", "SMS", "UNKNOWN", "PROVIDER_UNKNOWN");
        notifications.seedOutcome(f5.tracking(), "ORDER_PLACED", "EMAIL", "FAILED", "REJECTED");
        notifications.seedOutcome(f5.tracking(), "ORDER_OUT_FOR_DELIVERY", "EMAIL", "FAILED", "REJECTED");

        statements("warm-up", () -> notifications.messagesResponse(moderator, f5.id()));
        long read = statements("read before the follow-ups", () -> notifications.messagesResponse(moderator, f5.id()));
        long one = statements("follow-up N=1", () -> notifications.followUpResponse(moderator, f5.id(),
                pairs("ORDER_PLACED/SMS")));
        long eight = statements("follow-up N=8", () -> notifications.followUpResponse(moderator, f5.id(),
                pairs(ALL_PAIRS.toArray(String[]::new))));
        assertThat(eight - one).as("one UPDATE per listed pair").isEqualTo(7);
        System.out.printf("Ticket 52 IT-52-07 follow-up N=1: %d statements (service 3 + authentication %d)%n", one,
                one - 3);
        // The read is auth + 2 (Order existence, messages); the follow-up is auth + 1 + N + 1 (existence, N UPDATEs,
        // refreshed messages), so at N=1 it is exactly the read plus its one UPDATE.
        assertThat(one).as("Order lookup, one UPDATE, refreshed read: the read plus one UPDATE").isEqualTo(read + 1);
    }

    // Informational: 10,000 Orders, 20,000 deliveries, 50 failures (half followed up); plans printed, not asserted.
    @Test
    @Order(4)
    @DisplayName("IT-52-07 EXPLAIN of the failed-list count and page over 10,000 Orders (informational)")
    void theFailedListPlansOnASeededTable() throws Exception {
        var database = api.database();
        database.update("INSERT INTO orders (id, tracking_number, status, payment_method, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, "
                + "city, items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) "
                + "SELECT gen_random_uuid(), 'MW-' || lpad((g % 10000)::text, 4, '0') || '-P' || lpad((g / 10000)::text, "
                + "3, '0'), 'PLACED', 'COD', repeat('b', 64), '$argon2id$synthetic', gen_random_uuid(), repeat('a', 64), "
                + "'Synthetic', '01700000000', 'Line', 'City', 10, 0, 0, 10, current_date, "
                + "now() - g * interval '1 minute' FROM generate_series(1, 10000) g");
        database.update("INSERT INTO outbox_events (id, event_type, order_id, created_at) SELECT gen_random_uuid(), "
                + "'ORDER_PLACED', o.id, o.placed_at FROM orders o "
                + "WHERE o.guest_password_verifier = '$argon2id$synthetic'");
        database.update("INSERT INTO notification_deliveries (id, outbox_event_id, channel, dedupe_key, state, attempts, "
                + "created_at, updated_at) SELECT gen_random_uuid(), e.id, c.channel, "
                + "upper(substr(md5(e.id::text || c.channel), 1, 20)), 'SENT', 1, e.created_at, e.created_at "
                + "FROM outbox_events e JOIN orders o ON o.id = e.order_id CROSS JOIN (VALUES ('SMS'), ('EMAIL')) "
                + "AS c(channel) WHERE o.guest_password_verifier = '$argon2id$synthetic'");
        database.update("WITH picked AS (SELECT d.id, row_number() OVER (ORDER BY d.id) AS n "
                + "FROM notification_deliveries d WHERE d.channel = 'SMS' AND d.state = 'SENT' LIMIT 50) "
                + "UPDATE notification_deliveries d SET state = 'FAILED', outcome = 'REJECTED', "
                + "followed_up_at = CASE WHEN picked.n % 2 = 0 THEN now() END FROM picked WHERE picked.id = d.id");
        for (String table : List.of("orders", "outbox_events", "notification_deliveries")) {
            database.update("ANALYZE " + table);
        }
        String open = "EXISTS (SELECT 1 FROM outbox_events e JOIN notification_deliveries d ON d.outbox_event_id = e.id "
                + "WHERE e.order_id = o.id AND d.state IN ('FAILED', 'UNKNOWN') AND d.followed_up_at IS NULL)";
        for (String sql : List.of("SELECT count(*) FROM orders o WHERE " + open,
                "SELECT o.id, o.tracking_number, o.placed_at FROM orders o WHERE " + open
                        + " ORDER BY o.placed_at DESC, o.id DESC LIMIT 20 OFFSET 0")) {
            var plan = database.query("EXPLAIN (ANALYZE, BUFFERS) " + sql, row -> row.getString(1));
            System.out.println("Ticket 52 IT-52-07 plan: " + String.join(" | ", plan));
        }
        long started = System.nanoTime();
        var page = notifications.affectedPage(moderator, 0);
        System.out.printf("Ticket 52 IT-52-07 failed list over the seeded table: %d ms, totalItems %s%n",
                (System.nanoTime() - started) / 1_000_000, page.get("totalItems"));
        assertThat(((Number) page.get("totalItems")).intValue()).isGreaterThanOrEqualTo(25);
    }

    // ---- helpers ----

    record Order5(String tracking, UUID id) {}

    private void refusedGuestOrders(int count) throws Exception {
        notifications.guestOrders(count);
        var steps = new ControlledNotificationProviders.Step[count];
        java.util.Arrays.fill(steps, REJECT);
        ControlledNotificationProviders.script("SMS", steps);
        for (int pass = 0; pass * 10 < count + 10; pass++) notifications.runOnce(t0());
        ControlledNotificationProviders.reset();
    }

    /** Order F5: a dispatched account Order with email and its five deliveries sent. */
    private Order5 fivePairOrder() throws Exception {
        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, ready.id());
        notifications.drain();
        assertThat(notifications.deliveryFingerprint(ready.tracking())).hasSize(5);
        return new Order5(ready.tracking(), UUID.fromString(ready.id()));
    }

    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isIn(200, 404);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 52 IT-52-07 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
