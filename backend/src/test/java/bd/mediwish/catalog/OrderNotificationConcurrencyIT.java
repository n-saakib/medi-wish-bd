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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.channels;
import static bd.mediwish.catalog.NotificationTestApi.delivery;
import static bd.mediwish.catalog.NotificationTestApi.event;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 26 IT-26-02 and IT-26-05 and Ticket 52 IT-52-05 on the worker: two processes on one schema never send a
 * delivery twice in one attempt while staff reads stay valid and never list an Order; a late result is fenced by its
 * attempt number, while a late Accepted of a recovered, unclaimed attempt is still recorded (and a late Rejected or
 * Unavailable of one is not); a late-committing intent is delivered; the worker never locks or bumps an Order; and
 * committed intent survives a restart, a lost database answer and a fan-out failing at commit. No sleeps in the races;
 * latches only. Follow-up races are IT-52-09.
 */
@Tag("integration")
@Tag("concurrency")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationConcurrencyIT {
    /** The state and attempts pairs the status route may show while both processes work through two attempts. */
    private static final Set<String> STATUS_PAIRS = Set.of("PENDING/0", "SENDING/1", "PENDING/1", "SENDING/2", "SENT/2");
    /** The same for the staff messages, where a claimed delivery still reads {@code PENDING}. */
    private static final Set<String> STAFF_PAIRS = Set.of("PENDING/0", "PENDING/1", "PENDING/2", "SENT/2");
    /** A read that starts after every delivery has recorded its first attempt shows none of the earlier pairs. */
    private static final Set<String> LATER_STATUS_PAIRS = Set.of("PENDING/1", "SENDING/2", "SENT/2");
    private static final Set<String> LATER_STAFF_PAIRS = Set.of("PENDING/1", "PENDING/2", "SENT/2");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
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

    // IT-26-05a, IT-26-05e, IT-52-05a
    @Test
    @DisplayName("IT-26-05a/e @cross-25-26 two processes send 20 Orders once an attempt; reads meanwhile stay valid")
    void twoProcessesSendEachDeliveryOnceWhileReadsStayConsistent() throws Exception {
        var orders = notifications.guestOrders(20);
        var mobiles = new HashSet<String>();
        var trackings = new HashSet<String>();
        var ids = new ArrayList<UUID>();
        for (var order : orders) {
            mobiles.add(order.mobile());
            trackings.add(order.tracking());
            ids.add(notifications.orderId(order.tracking()));
        }
        assertThat(notifications.properties().batchSize()).as("the plan assumes batch-size 10").isEqualTo(10);
        var refusals = new ControlledNotificationProviders.Step[20];
        Arrays.fill(refusals, UNAVAILABLE);
        ControlledNotificationProviders.script("SMS", refusals);
        Instant t0 = t0();
        Instant t1 = t0.plus(notifications.backoff(1));

        var failures = Collections.synchronizedList(new ArrayList<String>());
        var passesDone = new AtomicBoolean();
        var firstPhaseDone = new AtomicBoolean();
        var readsDuringPasses = new AtomicInteger();
        var start = new CountDownLatch(1);
        try (var second = notifications.secondProcess(Map.of());
             var pool = Executors.newFixedThreadPool(3)) {
            // The reads start with the first passes and loop until the last passes have finished.
            var reads = pool.submit(() -> {
                start.await();
                for (int i = 0; !passesDone.get(); i++) {
                    try {
                        int at = i % orders.size();
                        readPairs(orders.get(at).tracking(), ids.get(at), failures, firstPhaseDone.get());
                        if (i % 5 == 0) {
                            for (var listed : items(notifications.affectedPage(moderator, 0), "items")) {
                                if (trackings.contains((String) listed.get("trackingNumber"))) failures.add("listed");
                            }
                        }
                        if (!passesDone.get()) readsDuringPasses.incrementAndGet();
                    } catch (Exception failure) {
                        failures.add(failure.getClass().getSimpleName());
                    }
                }
                return null;
            });
            try {
                // Phase 1: every send is refused; both processes fan out and claim until each delivery waits.
                start.countDown();
                for (int round = 0; round < 10 && !allWaiting(orders); round++) {
                    for (var pass : passes(pool, () -> notifications.runOnce(t0),
                            () -> NotificationTestApi.runOnce(second, t0))) {
                        pass.get(60, TimeUnit.SECONDS);
                    }
                }
                for (var order : orders) {
                    var row = notifications.delivery(order.tracking(), "SMS");
                    assertThat(row.state() + "/" + row.attempts()).as("after phase 1").isEqualTo("PENDING/1");
                }
                assertThat(callKeys(mobiles)).as("first calls").hasSize(20).doesNotHaveDuplicates();
                firstPhaseDone.set(true);

                // Phase 2: after the backoff both claim again, with one send held until every Order has been read.
                ControlledNotificationProviders.script("SMS", HOLD);
                var passes = passes(pool, () -> notifications.runOnce(t1),
                        () -> NotificationTestApi.runOnce(second, t1));
                try {
                    assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(30))).isTrue();
                    for (int at = 0; at < orders.size(); at++) {
                        assertThat(readPairs(orders.get(at).tracking(), ids.get(at), failures, true))
                                .as("delivery rows on the status route").isOne();
                    }
                    readsDuringPasses.incrementAndGet();
                } finally {
                    ControlledNotificationProviders.release();
                    for (var pass : passes) pass.get(60, TimeUnit.SECONDS);
                }
            } finally {
                start.countDown();
                passesDone.set(true);
            }
            reads.get(60, TimeUnit.SECONDS);
        }
        assertThat(readsDuringPasses.get()).as("at least one read completed while the passes ran").isPositive();
        assertThat(failures).isEmpty();
        for (var order : orders) {
            var row = notifications.delivery(order.tracking(), "SMS");
            assertThat(row.state() + "/" + row.attempts()).isEqualTo("SENT/2");
            assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        }
        var keys = callKeys(mobiles);
        assertThat(keys).as("two calls an Order").hasSize(40);
        for (String key : keys) assertThat(Collections.frequency(keys, key)).as("calls of one key").isEqualTo(2);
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

        // Above the row is already SENT, which the state check alone protects. Here a newer attempt's claim is still
        // open when the older attempt's result arrives, so only the attempt number can turn it away.
        ControlledNotificationProviders.reset();                   // HOLD needs a fresh latch
        var next = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", HOLD);
        Instant t2 = t0();
        var stale = CompletableFuture.runAsync(() -> api.application().bean(NotificationWorker.class).runOnce(t2));
        String nextKey;
        String claimed;
        try {
            assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
            nextKey = notifications.delivery(next.tracking(), "SMS").dedupeKey();
            assertThat(api.database().update("UPDATE notification_deliveries SET attempts = attempts + 1 "
                    + "WHERE dedupe_key = ? AND state = 'SENDING'", nextKey)).as("claimed again").isOne();
            claimed = notifications.deliveryRow(nextKey);
        } finally {
            ControlledNotificationProviders.release();
            catchThrowable(() -> stale.get(30, TimeUnit.SECONDS));
        }
        assertThat(stale).as("older pass completes normally").succeedsWithin(Duration.ofSeconds(30));
        assertThat(notifications.deliveryRow(nextKey)).as("an older attempt's result leaves the newer claim alone")
                .isEqualTo(claimed);
    }

    // IT-26-05f, IT-52-05c
    @ParameterizedTest(name = "IT-26-05f recovered {0}, late {1}")
    @CsvSource({
            "PENDING, ACCEPT",
            "UNKNOWN, ACCEPT",
            "PENDING, REJECT",
            "PENDING, UNAVAILABLE"})
    void aLateResultOfARecoveredAttemptIsRecordedOnlyWhenAccepted(String recovered, String late) throws Exception {
        boolean accepted = late.equals("ACCEPT");
        boolean exhausted = recovered.equals("UNKNOWN");
        // UNKNOWN is what recovery leaves when one attempt is allowed.
        Map<String, Object> overrides = exhausted ? Map.of("app.notifications.max-attempts", "1") : Map.of();
        var order = notifications.guestOrder();
        UUID id = notifications.orderId(order.tracking());
        String key;
        String row;
        Instant recoveredAt;
        try (var second = notifications.secondProcess(overrides)) {
            ControlledNotificationProviders.script("SMS", accepted ? HOLD
                    : ControlledNotificationProviders.holdThen(ControlledNotificationProviders.Step.named(late)));
            Instant t0 = t0();
            var first = api.application().bean(NotificationWorker.class);
            var held = CompletableFuture.runAsync(() -> first.runOnce(t0));
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                NotificationTestApi.runOnce(second, notifications.afterLease(t0));
                var interrupted = notifications.delivery(order.tracking(), "SMS");
                assertThat(interrupted.state()).isEqualTo(recovered);
                assertThat(interrupted.outcome()).isEqualTo("INTERRUPTED");
                assertThat(interrupted.attempts()).as("recovered, not claimed again").isOne();
                key = interrupted.dedupeKey();
                recoveredAt = updatedAt(key);
                row = notifications.deliveryRow(key);
                if (exhausted) {
                    assertThat(message(notifications.staffMessages(moderator, id), "ORDER_PLACED", "SMS"))
                            .containsEntry("status", "UNCERTAIN");
                    assertThat(notifications.listed(moderator, order.tracking())).isTrue();
                }
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS)); // joins without masking a failure above
            }
            // Completed normally: a late result is recorded or discarded by the fence, never by a thrown error.
            assertThat(held).as("late pass completes normally").succeedsWithin(Duration.ofSeconds(30));
        }
        assertThat(ControlledNotificationProviders.calls().stream()
                .filter(call -> call.recipient().equals(order.mobile())).toList()).as("calls").hasSize(1);
        if (!accepted) {
            assertThat(notifications.deliveryRow(key)).as("the fenced late result changes nothing").isEqualTo(row);
            return;
        }
        var sent = notifications.delivery(order.tracking(), "SMS");
        assertThat(sent.state()).isEqualTo("SENT");
        assertThat(sent.attempts()).isOne();
        assertThat(sent.outcome()).isNull();
        assertThat(sent.nextAttemptAt()).isNull();
        assertThat(sent.claimedUntil()).isNull();
        assertThat(updatedAt(key)).as("updated_at keeps the later recovery time").isAfterOrEqualTo(recoveredAt);
        if (exhausted) {
            assertThat(items(notifications.staffMessages(moderator, id), "items")).singleElement().satisfies(item ->
                    assertThat(item).containsEntry("status", "SENT").containsEntry("reason", null));
            assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        }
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

    // IT-52-05d
    @Test
    @DisplayName("IT-52-05d @cross-34-52 the worker records a result while the Order row is locked; confirm bumps once")
    void theWorkerNeverLocksTheOrder() throws Exception {
        var order = notifications.guestOrder();
        UUID id = notifications.orderId(order.tracking());
        long version = review.version(id.toString());
        var before = notifications.orderSide(id);
        try (var blocker = api.database().connect()) {
            blocker.setAutoCommit(false);
            try (var lock = blocker.prepareStatement("SELECT id FROM orders WHERE id = ? FOR UPDATE")) {
                lock.setObject(1, id);
                lock.executeQuery().close();
            }
            Instant t0 = t0();
            var pass = CompletableFuture.runAsync(() -> notifications.runOnce(t0));
            assertThat(pass).as("the pass never waits on the Order row").succeedsWithin(Duration.ofSeconds(30));
            assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENT");
            blocker.rollback();
        }
        assertThat(notifications.orderSide(id)).as("the worker writes no Order row").isEqualTo(before);

        var confirmed = StaffOrderIT.detail(checkout.staffConfirm(moderator, id, Map.of("version", version)));
        assertThat(confirmed).containsEntry("status", "CONFIRMED").containsEntry("version", (int) version + 1);
        assertThat(review.version(id.toString())).isEqualTo(version + 1);
    }

    // IT-26-02a
    @Test
    @Tag("recovery")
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

    // IT-26-02b, IT-52-05b
    @Test
    @Tag("recovery")
    @DisplayName("IT-26-02b @cross-25-26 a send held across a restart is recovered after the lease and resent once")
    void aSendHeldAcrossARestartIsRecoveredAndResentWithTheSameKey() throws Exception {
        var order = notifications.guestOrder();
        UUID id = notifications.orderId(order.tracking());
        ControlledNotificationProviders.script("SMS", HOLD);
        Instant t0 = t0();
        var oldWorker = api.application().bean(NotificationWorker.class);
        var held = CompletableFuture.runAsync(() -> oldWorker.runOnce(t0));
        try {
            assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).as("claimed and held").isTrue();
            assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENDING");
            assertStaffReadPendingAtAttemptOne(id);
            api.restart(TODAY);
        } finally {
            ControlledNotificationProviders.release();
            catchThrowable(() -> held.get(30, TimeUnit.SECONDS)); // its record meets the closed pool and fails
        }
        String key = notifications.delivery(order.tracking(), "SMS").dedupeKey();

        notifications.runOnce(t0.plusSeconds(1));
        assertThat(ControlledNotificationProviders.calls(key)).as("the claim still holds").hasSize(1);
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENDING");
        assertStaffReadPendingAtAttemptOne(id);

        Instant t1 = notifications.afterLease(t0);
        notifications.runOnce(t1);
        assertInterrupted(order.tracking(), key, t1.plus(notifications.backoff(1)));
        assertStaffReadPendingAtAttemptOne(id);

        notifications.runOnce(t1.plus(notifications.backoff(1)));
        assertResentOnce(order, key);
        assertThat(message(notifications.staffMessages(moderator, id), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "SENT");
        notifications.assertOrderKept(order);
    }

    // IT-26-02c
    @Test
    @Tag("recovery")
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
    @Tag("recovery")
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

    private boolean allWaiting(List<NotificationTestApi.Placed> orders) throws Exception {
        for (var order : orders) {
            var deliveries = notifications.deliveries(order.tracking());
            if (deliveries.size() != 1 || deliveries.getFirst().attempts() != 1
                    || deliveries.getFirst().claimedUntil() != null) {
                return false;
            }
        }
        return true;
    }

    /**
     * Reads the Order's status and staff messages, adds to {@code failures} every state and attempts pair that may not
     * show, and returns the number of delivery rows on the status route.
     */
    private int readPairs(String tracking, UUID orderId, List<String> failures, boolean later) throws Exception {
        var event = event(notifications.status(moderator, tracking));
        if (!Set.of("QUEUED", "PROCESSED").contains(event.get("state"))) failures.add("event " + event.get("state"));
        var rows = items(event, "deliveries");
        for (var row : rows) {
            String pair = row.get("state") + "/" + row.get("attempts");
            if (!(later ? LATER_STATUS_PAIRS : STATUS_PAIRS).contains(pair)) failures.add("status " + pair);
        }
        var messages = items(notifications.staffMessages(moderator, orderId), "items");
        if (messages.isEmpty()) failures.add("staff: no item");
        for (var item : messages) {
            String pair = item.get("status") + "/" + item.get("attempts");
            if (!(later ? LATER_STAFF_PAIRS : STAFF_PAIRS).contains(pair) || item.get("reason") != null) {
                failures.add("staff " + pair);
            }
        }
        return rows.size();
    }

    /** The dedupe key of every call to these mobiles, one entry a call. */
    private static List<String> callKeys(Set<String> mobiles) {
        return ControlledNotificationProviders.calls().stream().filter(call -> mobiles.contains(call.recipient()))
                .map(ControlledNotificationProviders.Call::dedupeKey).toList();
    }

    /** Submits both passes, released together. */
    private static List<Future<?>> passes(ExecutorService pool, Runnable first, Runnable second) {
        var start = new CountDownLatch(1);
        var passes = new ArrayList<Future<?>>();
        for (Runnable pass : List.of(first, second)) {
            passes.add(pool.submit(() -> {
                start.await();
                pass.run();
                return null;
            }));
        }
        start.countDown();
        return passes;
    }

    private Instant updatedAt(String dedupeKey) throws Exception {
        return api.database().single("SELECT updated_at FROM notification_deliveries WHERE dedupe_key = ?",
                OffsetDateTime.class, dedupeKey).toInstant();
    }

    private void assertStaffReadPendingAtAttemptOne(UUID orderId) throws Exception {
        var response = notifications.messagesResponse(moderator, orderId);
        assertThat(response.body().toLowerCase(Locale.ROOT)).doesNotContain("interrupt");
        assertThat(message(NotificationTestApi.messagesBody(response), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "PENDING").containsEntry("attempts", 1).containsEntry("reason", null);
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
