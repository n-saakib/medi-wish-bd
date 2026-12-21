package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.notification.NotificationWorker;
import bd.mediwish.testsupport.TestApplication;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 52 IT-52-06 (AC1, AC2; C4, C15): a restart keeps a retrying delivery's projection and schedule; an expired,
 * not yet recovered lease still reads as sending; a database lost while a read or a follow-up waits on a lock answers a
 * bounded {@code 500}/{@code 503} (never an empty {@code 200}) and persists nothing; both reads write nothing (they pass
 * under INSERT-or-UPDATE commit-time triggers), while a follow-up under one fails whole and succeeds once dropped.
 */
@Tag("integration")
@Tag("recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureRecoveryIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        moderator = api.actor("MODERATOR");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void isolate() throws Exception { notifications.drain(); }

    @AfterEach
    void drainAfter() throws Exception { notifications.drain(); }

    @Test
    @DisplayName("IT-52-06a @cross-26-52 a restart keeps a retrying delivery's projection and next attempt time")
    void aRestartKeepsARetry() throws Exception {
        var order = order();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE);
        Instant t0 = t0();
        notifications.runOnce(t0);
        var before = notifications.messagesResponse(moderator, order.id());
        assertThat(message(NotificationTestApi.messagesBody(before), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "PENDING");
        var rows = notifications.deliveryFingerprint(order.tracking());

        api.restart(TODAY);

        assertThat(notifications.messagesResponse(moderator, order.id()).body()).isEqualTo(before.body());
        assertThat(notifications.deliveryFingerprint(order.tracking())).isEqualTo(rows);
        assertThat(notifications.delivery(order.tracking(), "SMS").nextAttemptAt())
                .isEqualTo(t0.plus(notifications.backoff(1)));
    }

    @Test
    @DisplayName("IT-52-06b @cross-26-52 an expired lease reads PENDING before and after recovery, then SENT once")
    void anExpiredLeaseReadsPending() throws Exception {
        var order = order();
        ControlledNotificationProviders.script("SMS", HOLD);
        Instant t0 = t0();
        var oldWorker = api.application().bean(NotificationWorker.class);
        var held = CompletableFuture.runAsync(() -> oldWorker.runOnce(t0));
        try {
            assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
            api.restart(TODAY);
        } finally {
            ControlledNotificationProviders.release();
            catchThrowable(() -> held.get(30, TimeUnit.SECONDS));     // its record meets the closed pool
        }
        String key = notifications.delivery(order.tracking(), "SMS").dedupeKey();
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENDING");
        assertPending(order);

        Instant t1 = notifications.afterLease(t0);
        notifications.runOnce(t1);
        assertThat(notifications.delivery(order.tracking(), "SMS").outcome()).isEqualTo("INTERRUPTED");
        var recovered = assertPending(order);
        assertThat(recovered.body()).doesNotContainIgnoringCase("interrupt");

        notifications.runOnce(t1.plus(notifications.backoff(1)));
        assertThat(message(notifications.staffMessages(moderator, order.id()), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "SENT");
        assertThat(ControlledNotificationProviders.calls(key)).as("one resend, same key").hasSize(2);
        assertThat(ControlledNotificationProviders.calls().stream().filter(call -> call.channel().equals("SMS"))
                .map(ControlledNotificationProviders.Call::dedupeKey).distinct()).containsExactly(key);
    }

    @Test
    @DisplayName("IT-52-06c a database lost while a read or a follow-up waits answers a bounded error; retries work")
    void aLostDatabaseAnswersABoundedError() throws Exception {
        var order = refusedOrder();
        String delivery = api.database().single("SELECT d.id::text FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id WHERE e.order_id = ? AND d.channel = 'SMS'", String.class, order.id());
        var expected = notifications.messagesResponse(moderator, order.id()).body();
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json");
            String messages = NotificationTestApi.messagesPath(order.id());
            String list = CheckoutApi.STAFF_ORDERS + "?messages=FAILED&page=0";
            String followUp = NotificationTestApi.followUpPath(order.id());
            String body = encode(triples("ORDER_PLACED/SMS"));
            String lockTable = "LOCK TABLE notification_deliveries IN ACCESS EXCLUSIVE MODE";
            String lockRow = "SELECT id FROM notification_deliveries WHERE id = '" + UUID.fromString(delivery)
                    + "'::uuid FOR UPDATE";

            assertBounded(lose(proxy, proxied, lockTable, "GET", messages, headers, null), order);
            assertBounded(lose(proxy, proxied, lockTable, "GET", list, headers, null), order);
            assertBounded(lose(proxy, proxied, lockRow, "POST", followUp, headers, body), order);
            assertThat(notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS").at())
                    .as("the lost follow-up persisted nothing").isNull();

            assertThat(retry(proxied, "GET", messages, headers, null).body()).as("true state after reconnect")
                    .isEqualTo(expected);
            assertThat(items(json(retry(proxied, "GET", list, headers, null)), "items"))
                    .extracting(item -> item.get("trackingNumber")).as("Order is listed after reconnect")
                    .contains(order.tracking());
            var repeated = retry(proxied, "POST", followUp, headers, body);
            assertThat(message(NotificationTestApi.messagesBody(repeated), "ORDER_PLACED", "SMS").get("followedUp"))
                    .as("the follow-up can be repeated").isNotNull();
        }
    }

    @Test
    @DisplayName("IT-52-06d the reads write nothing; a follow-up failing at commit writes nothing and then succeeds")
    void readsAreReadOnlyAndAFollowUpFailsWhole() throws Exception {
        var order = refusedOrder();
        var expected = notifications.messagesResponse(moderator, order.id()).body();
        for (String table : List.of("notification_deliveries", "orders")) {
            try (var failing = notifications.withFailingTrigger(table, "INSERT OR UPDATE")) {
                assertThat(notifications.messagesResponse(moderator, order.id()).body()).as(table).isEqualTo(expected);
                assertThat(notifications.listed(moderator, order.tracking())).as(table).isTrue();
            }
        }

        var rows = notifications.deliveryFingerprint(order.tracking());
        try (var failing = notifications.withFailingTrigger("notification_deliveries", "INSERT OR UPDATE")) {
            var failed = notifications.followUpResponse(moderator, order.id(), triples("ORDER_PLACED/SMS"));
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(order.tracking(), order.id().toString(), "ORDER_PLACED"));
        }
        assertThat(notifications.deliveryFingerprint(order.tracking())).as("no follow-up column set").isEqualTo(rows);
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();

        var body = notifications.followUp(moderator, order.id(), triples("ORDER_PLACED/SMS"));
        assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
    }

    // ---- helpers ----

    record Order(String tracking, UUID id) {}

    private Order order() throws Exception {
        var placed = notifications.guestOrder();
        return new Order(placed.tracking(), notifications.orderId(placed.tracking()));
    }

    private Order refusedOrder() throws Exception {
        var order = order();
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.listed(moderator, order.tracking())).isTrue();
        return order;
    }

    private HttpResponse<String> assertPending(Order order) throws Exception {
        var response = notifications.messagesResponse(moderator, order.id());
        assertThat(message(NotificationTestApi.messagesBody(response), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "PENDING").containsEntry("reason", null);
        return response;
    }

    /**
     * The request starts on a thread while a direct connection holds {@code lock}; once it waits, the proxy drops and
     * the lock is released. Returns the request's answer; the proxy is reconnected and the pool emptied, because the
     * cut also killed idle connections that Hikari would hand out unchecked for 500 ms: the next request would then
     * fail before it ever reached its lock.
     */
    private HttpResponse<String> lose(DisconnectableTcpProxy proxy, TestApplication proxied, String lock,
                                      String method, String path, Map<String, String> headers, String body)
            throws Exception {
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.createStatement()) {
                statement.execute(lock);
            }
            int blockerPid = pid(blocker);
            var pending = executor.submit(() -> proxied.send(method, path, headers, body));
            try {
                ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                proxy.disconnect();
            } finally {
                blocker.rollback();
            }
            return pending.get(30, TimeUnit.SECONDS);
        } finally {
            proxy.reconnect();
            proxied.bean(HikariDataSource.class).getHikariPoolMXBean().softEvictConnections();
        }
    }

    /** A bounded {@code 500}/{@code 503} envelope, never an empty {@code 200}, echoing nothing. */
    private static void assertBounded(HttpResponse<String> lost, Order order) {
        assertThat(lost.statusCode()).isIn(500, 503);
        assertThat(json(lost).keySet()).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(lost.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertOmits(lost, List.of(order.tracking(), order.id().toString(), "items"));
    }

    /** Repeats the request for up to 15 s until it answers {@code 200}. */
    private static HttpResponse<String> retry(TestApplication proxied, String method, String path,
                                              Map<String, String> headers, String body) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        HttpResponse<String> answer;
        do {
            answer = proxied.send(method, path, headers, body);
            if (answer.statusCode() == 200) return answer;
            Thread.sleep(100);
        } while (System.nanoTime() < deadline);
        throw new AssertionError(path + " did not recover within 15 s");
    }

    private static int pid(Connection connection) throws Exception {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }
}
