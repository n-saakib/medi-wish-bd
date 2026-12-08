package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationWorker;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.event;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 26 IT-26-05: two processes on one schema never send a delivery twice in one attempt, a late result is fenced
 * by its attempt number while a late Accepted of a recovered, unclaimed attempt is still recorded (and a late Rejected or
 * Unavailable of one is not), a late-committing
 * intent is still delivered, duplicate placements notify once, and status reads during processing stay consistent.
 */
@Tag("integration")
@Tag("concurrency")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationConcurrencyIT {
    private static final Set<String> VALID = Set.of("PENDING/0", "SENDING/1", "SENT/1");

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
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-26-05a, IT-26-05e
    @Test
    @DisplayName("IT-26-05a/e @cross-25-26 two processes send 20 Orders once each; reads meanwhile stay consistent")
    void twoProcessesSendEachDeliveryOnceWhileReadsStayConsistent() throws Exception {
        var orders = notifications.guestOrders(20);
        var mobiles = orders.stream().map(NotificationTestApi.Placed::mobile).collect(Collectors.toSet());
        Instant t0 = t0();

        try (var second = notifications.secondProcess(Map.of())) {
            var reads = CompletableFuture.supplyAsync(() -> readStatuses(orders, 50));
            try {
                for (int round = 0; round < 10 && !allSent(orders); round++) {
                    together(() -> notifications.runOnce(t0), () -> NotificationTestApi.runOnce(second, t0));
                }
            } finally {
                catchThrowable(() -> reads.get(60, TimeUnit.SECONDS));
            }
            assertThat(reads.get(60, TimeUnit.SECONDS)).as("(state/attempts) pairs read").isNotEmpty()
                    .isSubsetOf(VALID);
        }

        assertThat(allSent(orders)).isTrue();
        for (var order : orders) {
            assertThat(notifications.delivery(order.tracking(), "SMS").attempts()).isOne();
        }
        var calls = ControlledNotificationProviders.calls().stream().filter(call -> mobiles.contains(call.recipient()))
                .toList();
        assertThat(calls).as("calls").hasSize(20);
        assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).as("distinct keys")
                .doesNotHaveDuplicates();
    }

    // IT-26-05b
    @Test
    @DisplayName("IT-26-05b a late result of an expired claim is fenced and changes nothing")
    void aLateResultIsFencedByItsAttemptNumber() throws Exception {
        var order = notifications.guestOrder();
        try (var second = notifications.secondProcess(Map.of())) {
            ControlledNotificationProviders.script("SMS", HOLD);
            Instant t0 = t0();
            var first = api.application().bean(NotificationWorker.class);
            var held = CompletableFuture.runAsync(() -> first.runOnce(t0));
            String row;
            String key;
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                Instant t1 = notifications.afterLease(t0);
                NotificationTestApi.runOnce(second, t1);
                NotificationTestApi.runOnce(second, t1.plus(notifications.backoff(1)));
                var sent = notifications.delivery(order.tracking(), "SMS");
                assertThat(sent.state()).isEqualTo("SENT");
                assertThat(sent.attempts()).isEqualTo(2);
                key = sent.dedupeKey();
                row = notifications.deliveryRow(key);
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS)); // how a fenced result surfaces is not fixed
            }
            assertThat(notifications.deliveryRow(key)).as("the fenced result changes nothing").isEqualTo(row);
            var calls = ControlledNotificationProviders.calls().stream()
                    .filter(call -> call.recipient().equals(order.mobile())).toList();
            assertThat(calls).as("calls").hasSize(2);
            assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).as("distinct keys")
                    .containsOnly(key);
        }
    }

    // IT-26-05f
    @Test
    @DisplayName("IT-26-05f a late Accepted of a recovered but unclaimed attempt is recorded SENT without a resend")
    void aLateAcceptedOfARecoveredPendingAttemptIsRecorded() throws Exception {
        lateAcceptedAfterRecovery(Map.of(), "PENDING");
    }

    // IT-26-05f (max-attempts=1)
    @Test
    @DisplayName("IT-26-05f a late Accepted of an attempt recovered to UNKNOWN at max-attempts is recorded SENT")
    void aLateAcceptedOfAnAttemptRecoveredToUnknownIsRecorded() throws Exception {
        lateAcceptedAfterRecovery(Map.of("app.notifications.max-attempts", "1"), "UNKNOWN");
    }

    // IT-26-05f (fence, negative branch)
    @Test
    @DisplayName("IT-26-05f a late Rejected of a recovered but unclaimed attempt is fenced and changes nothing")
    void aLateRejectedOfARecoveredPendingAttemptIsFenced() throws Exception {
        lateFailureAfterRecovery(ControlledNotificationProviders.REJECT);
    }

    // IT-26-05f (fence, negative branch)
    @Test
    @DisplayName("IT-26-05f a late Unavailable of a recovered but unclaimed attempt is fenced and changes nothing")
    void aLateUnavailableOfARecoveredPendingAttemptIsFenced() throws Exception {
        lateFailureAfterRecovery(ControlledNotificationProviders.UNAVAILABLE);
    }

    /**
     * The first process holds its SMS past the lease; a second process (with {@code overrides}) recovers the row to
     * {@code recovered} as {@code INTERRUPTED} without claiming it again. On release the held attempt's Accepted passes
     * the attempt fence: {@code SENT}, still attempt 1, no outcome, one provider call, and {@code updated_at} never moves
     * back to the late result's earlier pass time.
     */
    private void lateAcceptedAfterRecovery(Map<String, Object> overrides, String recovered) throws Exception {
        var order = notifications.guestOrder();
        try (var second = notifications.secondProcess(overrides)) {
            ControlledNotificationProviders.script("SMS", HOLD);
            Instant t0 = t0();
            var first = api.application().bean(NotificationWorker.class);
            var held = CompletableFuture.runAsync(() -> first.runOnce(t0));
            String key;
            Instant recoveredAt;
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                NotificationTestApi.runOnce(second, notifications.afterLease(t0));
                var interrupted = notifications.delivery(order.tracking(), "SMS");
                assertThat(interrupted.state()).isEqualTo(recovered);
                assertThat(interrupted.outcome()).isEqualTo("INTERRUPTED");
                assertThat(interrupted.attempts()).as("recovered, not claimed again").isOne();
                key = interrupted.dedupeKey();
                recoveredAt = updatedAt(key);
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS));
            }
            assertThat(held).isCompleted();
            var sent = notifications.delivery(order.tracking(), "SMS");
            assertThat(sent.state()).isEqualTo("SENT");
            assertThat(sent.attempts()).isOne();
            assertThat(sent.outcome()).isNull();
            assertThat(sent.nextAttemptAt()).isNull();
            assertThat(sent.claimedUntil()).isNull();
            assertThat(updatedAt(key)).as("updated_at keeps the later recovery time").isAfterOrEqualTo(recoveredAt);
            assertThat(ControlledNotificationProviders.calls().stream()
                    .filter(call -> call.recipient().equals(order.mobile())).toList()).as("calls").hasSize(1);
        }
    }

    /**
     * As {@link #lateAcceptedAfterRecovery}, but the held attempt is released with {@code result} (not Accepted): the
     * fence admits only an Accepted onto a recovered row, so the late result updates no row and the recovered
     * {@code PENDING} row stays exactly as recovery left it, with one provider call.
     */
    private void lateFailureAfterRecovery(ControlledNotificationProviders.Step result) throws Exception {
        var order = notifications.guestOrder();
        try (var second = notifications.secondProcess(Map.of())) {
            ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.holdThen(result));
            Instant t0 = t0();
            var first = api.application().bean(NotificationWorker.class);
            var held = CompletableFuture.runAsync(() -> first.runOnce(t0));
            String key;
            String row;
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                NotificationTestApi.runOnce(second, notifications.afterLease(t0));
                var interrupted = notifications.delivery(order.tracking(), "SMS");
                assertThat(interrupted.state()).isEqualTo("PENDING");
                assertThat(interrupted.outcome()).isEqualTo("INTERRUPTED");
                assertThat(interrupted.attempts()).as("recovered, not claimed again").isOne();
                key = interrupted.dedupeKey();
                row = notifications.deliveryRow(key);
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS)); // joins without masking a failure above
            }
            // Completed normally: the row is unchanged because the fence discarded the result, not because it threw.
            assertThat(held).as("late pass completes normally").succeedsWithin(Duration.ofSeconds(30));
            assertThat(notifications.deliveryRow(key)).as("the fenced late result changes nothing").isEqualTo(row);
            assertThat(ControlledNotificationProviders.calls(key)).as("calls").hasSize(1);
        }
    }

    private Instant updatedAt(String dedupeKey) throws Exception {
        return api.database().single("SELECT updated_at FROM notification_deliveries WHERE dedupe_key = ?",
                OffsetDateTime.class, dedupeKey).toInstant();
    }

    // IT-26-05c
    @Test
    @DisplayName("IT-26-05c @cross-25-26 an intent committed after a later Order was processed is still delivered")
    void aLateCommittingIntentIsDelivered() throws Exception {
        Instant t0 = t0();
        String late;
        try (var connection = api.database().connect()) {
            connection.setAutoCommit(false);
            late = NotificationTestApi.seedOrder(connection, null, t0);
            var later = notifications.guestOrder();
            Instant t1 = t0().plusSeconds(1);
            notifications.runOnce(t1);
            assertThat(notifications.delivery(later.tracking(), "SMS").state()).isEqualTo("SENT");
            connection.commit();
        }
        assertThat(notifications.deliveries(late)).isEmpty();

        notifications.runOnce(t0().plusSeconds(2));

        var delivered = notifications.delivery(late, "SMS");
        assertThat(delivered.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(delivered.dedupeKey())).hasSize(1);
    }

    // IT-26-05d
    @Test
    @DisplayName("IT-26-05d @cross-25-26 eight parallel identical placements notify once")
    void eightParallelIdenticalPlacementsNotifyOnce() throws Exception {
        var guest = checkout.guest();
        var body = checkout.body(UUID.randomUUID(), List.of(line(checkout.product("13.00"), 1)));
        String mobile = (String) DiscountTestApi.object(body.get("address")).get("mobile");

        var answers = race(() -> checkout.placeGuest(guest, body));
        assertThat(answers).filteredOn(response -> response.statusCode() == 201).hasSize(1);
        String tracking = CheckoutApi.trackingNumber(CheckoutApi.placed(answers.stream()
                .filter(response -> response.statusCode() == 201).findFirst().orElseThrow(), 201, true));
        notifications.runOnce(t0());

        assertThat(api.database().single("SELECT count(*) FROM orders WHERE placement_id = ?", Long.class,
                body.get("placementId"))).isOne();
        assertThat(notifications.rowCounts(tracking)).isEqualTo(new NotificationTestApi.RowCounts(1, 1));
        assertThat(ControlledNotificationProviders.calls()).filteredOn(call -> call.recipient().equals(mobile))
                .hasSize(1);
    }

    private boolean allSent(List<NotificationTestApi.Placed> orders) throws Exception {
        for (var order : orders) {
            var deliveries = notifications.deliveries(order.tracking());
            if (deliveries.size() != 1 || !deliveries.getFirst().state().equals("SENT")) return false;
        }
        return true;
    }

    /**
     * At least {@code count} Moderator status reads across the Orders, continuing (for at most 30 s) until a delivery
     * has been seen, so the result is never vacuously empty; returns every (state/attempts) pair seen.
     */
    private Set<String> readStatuses(List<NotificationTestApi.Placed> orders, int count) {
        try {
            var pairs = new java.util.HashSet<String>();
            long deadline = System.nanoTime() + Duration.ofSeconds(30).toNanos();
            for (int i = 0; i < count || (pairs.isEmpty() && System.nanoTime() < deadline); i++) {
                var event = event(notifications.status(moderator, orders.get(i % orders.size()).tracking()));
                assertThat(event.get("state")).isIn("QUEUED", "PROCESSED");
                for (var delivery : items(event, "deliveries")) {
                    pairs.add(delivery.get("state") + "/" + delivery.get("attempts"));
                }
            }
            return pairs;
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    /** Runs both passes released by one latch and waits for both. */
    private static void together(Runnable first, Runnable second) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var futures = new ArrayList<Future<?>>();
            for (Runnable pass : List.of(first, second)) {
                futures.add(pool.submit(() -> {
                    start.await();
                    pass.run();
                    return null;
                }));
            }
            start.countDown();
            for (var future : futures) future.get(60, TimeUnit.SECONDS);
        }
    }

    /** The Ticket 25 IT-2 race: eight identical requests released together. */
    private static List<HttpResponse<String>> race(Callable<HttpResponse<String>> request) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(8)) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (int i = 0; i < 8; i++) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return request.call();
                }));
            }
            start.countDown();
            var answers = new ArrayList<HttpResponse<String>>();
            for (var future : futures) answers.add(future.get(60, TimeUnit.SECONDS));
            return answers;
        }
    }
}
