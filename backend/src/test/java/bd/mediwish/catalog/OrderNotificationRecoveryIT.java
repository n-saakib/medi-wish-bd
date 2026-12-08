package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.notification.NotificationWorker;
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
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.NotificationTestApi.channels;
import static bd.mediwish.catalog.NotificationTestApi.delivery;
import static bd.mediwish.catalog.NotificationTestApi.event;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 26 IT-26-02 (I1): committed intent survives a crash before dispatch, during fan-out, after the claim and after
 * provider receipt; an interrupted send is retried with the same dedupe key after the lease and one backoff step.
 */
@Tag("integration")
@Tag("recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationRecoveryIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        notifications = new NotificationTestApi(new CheckoutApi(api));
        moderator = api.actor("MODERATOR");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-26-02a
    @Test
    @DisplayName("IT-26-02a @cross-25-26 Orders committed before a restart are sent once by the real scheduler")
    void ordersCommittedBeforeARestartAreSentOnceByTheScheduler() throws Exception {
        try (var own = DiscountTestApi.start(3, ControlledNotificationProviders.class)) {
            var ownNotifications = new NotificationTestApi(new CheckoutApi(own));
            var guest = ownNotifications.guestOrder();
            var account = ownNotifications.accountOrder(ownNotifications.customer(true).actor());
            assertThat(ControlledNotificationProviders.calls()).isEmpty();

            own.application().restart(Map.of("app.notifications.worker-enabled", "true",
                    "app.notifications.poll-interval", "PT0.5S"));
            own.today(TODAY);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            while (!allSent(ownNotifications, guest, account) && System.nanoTime() < deadline) Thread.sleep(100);
            assertThat(allSent(ownNotifications, guest, account)).as("SENT within 15 s").isTrue();
            assertThat(ownNotifications.deliveries(account.tracking())).extracting(NotificationTestApi.Delivery::channel)
                    .containsExactly("SMS", "EMAIL");
            var calls = ControlledNotificationProviders.calls();
            assertThat(calls).hasSize(3);
            assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).doesNotHaveDuplicates();
            ownNotifications.assertOrderKept(guest);
            ownNotifications.assertOrderKept(account);
        }
    }

    // IT-26-02b
    @Test
    @DisplayName("IT-26-02b @cross-25-26 a send held across a restart is recovered after the lease and resent once")
    void aSendHeldAcrossARestartIsRecoveredAndResentWithTheSameKey() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", HOLD);
        Instant t0 = t0();
        var oldWorker = api.application().bean(NotificationWorker.class);
        var held = CompletableFuture.runAsync(() -> oldWorker.runOnce(t0));
        try {
            assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).as("claimed and held").isTrue();
            assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENDING");
            api.restart(TODAY);
        } finally {
            ControlledNotificationProviders.release();
            catchThrowable(() -> held.get(30, TimeUnit.SECONDS)); // its record meets the closed pool and fails
        }
        String key = notifications.delivery(order.tracking(), "SMS").dedupeKey();

        notifications.runOnce(t0.plusSeconds(1));
        assertThat(ControlledNotificationProviders.calls(key)).as("the claim still holds").hasSize(1);
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENDING");

        Instant t1 = notifications.afterLease(t0);
        notifications.runOnce(t1);
        assertInterrupted(order.tracking(), key, t1.plus(notifications.backoff(1)));

        notifications.runOnce(t1.plus(notifications.backoff(1)));
        assertResentOnce(order, key);
        notifications.assertOrderKept(order);
    }

    // IT-26-02c
    @Test
    @DisplayName("IT-26-02c @cross-25-26 a result lost after provider receipt is resent with the same key")
    void aResultLostAfterReceiptIsResentWithTheSameKey() throws Exception {
        var order = notifications.guestOrder();
        Instant t0 = t0();
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port())) {
            ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.runAfterReceipt(proxy::disconnect));
            try (var proxied = notifications.process(api.database().applicationProperties(proxy.port()), Map.of(),
                    ControlledNotificationProviders.class)) {
                catchThrowable(() -> NotificationTestApi.runOnce(proxied, t0)); // the result commit is lost
                proxy.reconnect();
            }
        }
        var lost = notifications.delivery(order.tracking(), "SMS");
        assertThat(lost.state()).isEqualTo("SENDING");
        assertThat(ControlledNotificationProviders.calls(lost.dedupeKey())).hasSize(1);

        Instant t1 = notifications.afterLease(t0);
        try (var fresh = notifications.secondProcess(Map.of())) {
            NotificationTestApi.runOnce(fresh, t1);
            assertInterrupted(order.tracking(), lost.dedupeKey(), t1.plus(notifications.backoff(1)));
            NotificationTestApi.runOnce(fresh, t1.plus(notifications.backoff(1)));
        }
        assertResentOnce(order, lost.dedupeKey());
        assertThat(delivery(notifications.status(moderator, order.tracking()), "SMS")).containsEntry("state", "SENT")
                .containsEntry("attempts", 2).containsEntry("outcome", null);
        notifications.assertOrderKept(order);
    }

    // IT-26-02d
    @Test
    @DisplayName("IT-26-02d @cross-25-26 a fan-out that fails at commit leaves the event QUEUED and is redone once")
    void aFanOutFailingAtCommitIsRedoneWithoutDuplicates() throws Exception {
        var order = notifications.accountOrder(notifications.customer(true).actor());
        Instant t0 = t0();

        try (var failing = notifications.withFailingTrigger("notification_deliveries")) {
            catchThrowable(() -> notifications.runOnce(t0));
        }
        var queued = event(notifications.status(moderator, order.tracking()));
        assertThat(queued).containsEntry("state", "QUEUED").containsEntry("deliveries", List.of());
        assertThat(notifications.deliveries(order.tracking())).isEmpty();
        assertThat(ControlledNotificationProviders.calls()).isEmpty();

        notifications.runOnce(t0.plusSeconds(1));
        var status = notifications.status(moderator, order.tracking());
        assertThat(event(status)).containsEntry("state", "PROCESSED");
        assertThat(channels(status)).containsExactly("SMS", "EMAIL");
        for (String channel : List.of("SMS", "EMAIL")) {
            assertThat(delivery(status, channel)).as(channel).containsEntry("state", "SENT").containsEntry("attempts", 1);
        }
        var calls = ControlledNotificationProviders.calls();
        assertThat(calls).hasSize(2);
        assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).doesNotHaveDuplicates();
        notifications.assertOrderKept(order);
    }

    private static boolean allSent(NotificationTestApi notifications, NotificationTestApi.Placed... orders)
            throws Exception {
        int sent = 0;
        for (var order : orders) {
            for (var delivery : notifications.deliveries(order.tracking())) if (delivery.state().equals("SENT")) sent++;
        }
        return sent == 3;
    }

    private void assertInterrupted(String tracking, String key, Instant nextAttemptAt) throws Exception {
        var recovered = notifications.delivery(tracking, "SMS");
        assertThat(ControlledNotificationProviders.calls(key)).as("recovery makes no call").hasSize(1);
        assertThat(recovered.dedupeKey()).isEqualTo(key);
        assertThat(recovered.state()).isEqualTo("PENDING");
        assertThat(recovered.outcome()).isEqualTo("INTERRUPTED");
        assertThat(recovered.attempts()).isEqualTo(1);
        assertThat(recovered.nextAttemptAt()).isEqualTo(nextAttemptAt);
    }

    /** {@code SENT} after two attempts: two calls to the Order's mobile, both with the one stored key. */
    private void assertResentOnce(NotificationTestApi.Placed order, String key) throws Exception {
        var sent = notifications.delivery(order.tracking(), "SMS");
        assertThat(sent.state()).isEqualTo("SENT");
        assertThat(sent.attempts()).isEqualTo(2);
        assertThat(sent.dedupeKey()).isEqualTo(key);
        var calls = ControlledNotificationProviders.calls().stream()
                .filter(call -> call.recipient().equals(order.mobile())).toList();
        assertThat(calls).as("calls").hasSize(2);
        assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).as("distinct keys")
                .containsOnly(key);
    }
}
