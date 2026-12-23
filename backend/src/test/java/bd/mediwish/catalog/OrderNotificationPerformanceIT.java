package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT-26-08 (AC7): {@code runOnce} costs a fixed overhead plus a constant per delivery, fan-out and claims are
 * bounded by {@code batch-size}, a status read costs the same for one or two deliveries, placement never waits for a
 * provider, and the fan-out scan does not grow per processed event. Counts are Hibernate statements as in
 * {@code StaffOrderPerformanceIT}; the {@code runOnce} durations are printed for information only (Ticket 59 owns load).
 * This class has its own instance, so no other class's rows change its counts.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationPerformanceIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        notifications = new NotificationTestApi(new CheckoutApi(api));
        moderator = api.actor("MODERATOR");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        ControlledNotificationProviders.reset();
        measure("warm-up", 1);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-26-08a, IT-26-08c, IT-26-08f
    @Test
    @DisplayName("IT-26-08a/c/f runOnce is a fixed overhead plus a constant per delivery, whatever was processed before")
    void runOnceCostsAFixedOverheadPlusAConstantPerDelivery() throws Exception {
        assertThat(notifications.properties().batchSize()).as("every measurement stays below batch-size")
                .isGreaterThan(9);
        long one = measure("1 delivery", 1);
        long two = measure("2 deliveries", 2);
        long nine = measure("9 deliveries", 9);
        assertThat(two).as("a delivery's statements are counted (worker SQL goes through Hibernate)")
                .isGreaterThan(one);
        assertThat(nine).as("linear prediction from 1 and 2 (no N+1)").isEqualTo(one + 8 * (two - one));

        // A status read costs the same for one and for two deliveries.
        var guest = notifications.guestOrder();
        var account = notifications.accountOrder(notifications.customer(true).actor());
        notifications.runOnce(t0());
        notifications.status(moderator, guest.tracking());                                  // warm-up
        long oneDeliveryRead = readStatements(guest.tracking());
        assertThat(readStatements(account.tracking())).as("status read: account (2 deliveries) vs guest (1 delivery)")
                .isEqualTo(oneDeliveryRead);

        // The fan-out scan costs the same after 200 processed events.
        notifications.guestOrders(200);
        notifications.drain();
        assertThat(measure("1 delivery after 200 processed events", 1))
                .as("one NOT EXISTS scan, never a per-event lookup").isEqualTo(one);
    }

    // IT-26-08b
    @Test
    @DisplayName("IT-26-08b fan-out and claims are capped at batch-size per pass")
    void fanOutAndClaimsAreCappedAtBatchSize() throws Exception {
        var customer = notifications.customer(true);
        for (int i = 0; i < 60; i++) notifications.accountOrder(customer.actor());
        Instant t0 = t0();

        try (var second = notifications.secondProcess(Map.of("app.notifications.batch-size", "50",
                "app.notifications.provider-timeout", "PT1S"))) {
            var pending = new ArrayList<Long>();
            for (int pass = 0; pass < 3; pass++) {
                NotificationTestApi.runOnce(second, t0);
                pending.add(pending(customer.actor().userId()));
            }
            assertThat(pending).as("PENDING after each pass").containsExactly(50L, 20L, 0L);
        }
        assertThat(api.database().single("SELECT count(*) FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.customer_user_id = ? "
                + "AND d.state = 'SENT'", Long.class, customer.actor().userId())).isEqualTo(120L);
    }

    // IT-26-08d
    @Test
    @DisplayName("IT-26-08d a placement never waits for a held provider")
    void aPlacementNeverWaitsForAHeldProvider() throws Exception {
        try (var own = DiscountTestApi.start(3, ControlledNotificationProviders.class)) {
            var ownNotifications = new NotificationTestApi(new CheckoutApi(own));
            own.application().restart(Map.of("app.notifications.worker-enabled", "true",
                    "app.notifications.poll-interval", "PT0.5S"));
            own.today(TODAY);

            var accepted = new ArrayList<NotificationTestApi.Placed>();
            for (int i = 0; i < 10; i++) accepted.add(ownNotifications.guestOrder());
            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            while (!allSent(ownNotifications, accepted) && System.nanoTime() < deadline) Thread.sleep(100);
            assertThat(allSent(ownNotifications, accepted)).as("baseline SENT within 15 s").isTrue();

            var heldOrders = new ArrayList<NotificationTestApi.Placed>();
            try {
                var steps = new ControlledNotificationProviders.Step[20];
                Arrays.fill(steps, HOLD);
                ControlledNotificationProviders.script("SMS", steps);
                heldOrders.add(ownNotifications.guestOrder());
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).as("worker held").isTrue();
                for (int i = 1; i < 10; i++) heldOrders.add(ownNotifications.guestOrder());   // each asserted 201

                // Still held: every placement above returned while the provider call had not completed.
                assertThat(ownNotifications.delivery(heldOrders.getFirst().tracking(), "SMS").state())
                        .as("first held delivery").isEqualTo("SENDING");
                var keys = new ArrayList<String>();
                for (var order : heldOrders) {
                    for (var delivery : ownNotifications.deliveries(order.tracking())) keys.add(delivery.dedupeKey());
                }
                assertThat(ControlledNotificationProviders.calls()).filteredOn(call -> keys.contains(call.dedupeKey()))
                        .as("only the held call for these Orders").hasSize(1);
            } finally {
                ControlledNotificationProviders.release();
            }
        }
    }

    /**
     * Places {@code deliveries} guest Orders, then counts the statements of one {@code runOnce}; every delivery must be
     * {@code SENT} by it and only these deliveries are called. Prints the count and duration.
     */
    private long measure(String label, int deliveries) throws Exception {
        var orders = notifications.guestOrders(deliveries);
        int calls = ControlledNotificationProviders.calls().size();
        statistics.clear();
        long started = System.nanoTime();
        notifications.runOnce(t0());
        long millis = (System.nanoTime() - started) / 1_000_000;
        long count = statistics.getPrepareStatementCount();
        assertThat(count).as("runOnce statements are counted by Hibernate Statistics").isPositive();
        var keys = new ArrayList<String>();
        for (var order : orders) {
            var delivery = notifications.delivery(order.tracking(), "SMS");
            assertThat(delivery.state()).isEqualTo("SENT");
            keys.add(delivery.dedupeKey());
        }
        assertThat(ControlledNotificationProviders.calls().subList(calls, ControlledNotificationProviders.calls().size()))
                .extracting(ControlledNotificationProviders.Call::dedupeKey).containsExactlyInAnyOrderElementsOf(keys);
        System.out.printf("Ticket 26 IT-26-08 runOnce, %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    private long readStatements(String tracking) throws Exception {
        statistics.clear();
        notifications.status(moderator, tracking);
        long count = statistics.getPrepareStatementCount();
        assertThat(count).as("status-read statements are counted by Hibernate Statistics").isPositive();
        System.out.printf("Ticket 26 IT-26-08c status read: %d statements%n", count);
        return count;
    }

    private long pending(UUID customer) throws Exception {
        return api.database().single("SELECT count(*) FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.customer_user_id = ? "
                + "AND d.state = 'PENDING'", Long.class, customer);
    }

    private static boolean allSent(NotificationTestApi notifications, List<NotificationTestApi.Placed> orders)
            throws Exception {
        for (var order : orders) {
            var deliveries = notifications.deliveries(order.tracking());
            if (deliveries.size() != 1 || !deliveries.getFirst().state().equals("SENT")) return false;
        }
        return true;
    }
}
