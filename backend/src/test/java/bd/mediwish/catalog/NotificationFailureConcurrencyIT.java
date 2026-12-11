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
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 52 IT-52-05 (AC1, AC2; C3, C4, C9): reads stay valid projections while two processes send, a held send reads
 * as sending, an uncertain send that is later accepted leaves the list, the worker never locks or bumps an Order, and a
 * demoted reader is refused at the next request. No sleeps; latches only. Follow-up races are IT-52-09.
 */
@Tag("integration")
@Tag("concurrency")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureConcurrencyIT {
    private static final Set<String> VALID = Set.of("PENDING/1", "SENT/1", "SENT/2", "PENDING/2");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        moderator = api.actor("MODERATOR");
        admin = api.actor("ADMIN");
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
    @DisplayName("IT-52-05a @cross-26-52 reads during two processes' resends are valid projections; never listed")
    void readsDuringTransitionsAreValid() throws Exception {
        var orders = notifications.guestOrders(20);
        var ids = new ArrayList<UUID>();
        var trackings = new HashSet<String>();
        for (var order : orders) {
            ids.add(notifications.orderId(order.tracking()));
            trackings.add(order.tracking());
        }
        var script = new ControlledNotificationProviders.Step[20];
        java.util.Arrays.fill(script, UNAVAILABLE);
        ControlledNotificationProviders.script("SMS", script);
        assertThat(notifications.properties().batchSize()).as("the plan assumes batch-size 10").isEqualTo(10);
        Instant t0 = t0();
        notifications.runOnce(t0);                       // fans out and sends 10
        notifications.runOnce(t0);                       // fans out and sends the other 10
        for (var order : orders) {
            var delivery = notifications.delivery(order.tracking(), "SMS");
            assertThat(delivery.state() + "/" + delivery.attempts()).isEqualTo("PENDING/1");
        }

        var failures = Collections.synchronizedList(new ArrayList<String>());
        var passesDone = new java.util.concurrent.atomic.AtomicBoolean();
        var readsDuringPasses = new java.util.concurrent.atomic.AtomicInteger();
        Instant t1 = t0.plus(notifications.backoff(1));
        ControlledNotificationProviders.script("SMS", HOLD);       // one send of the passes is held until checked
        try (var second = notifications.secondProcess(Map.of());
             var pool = Executors.newFixedThreadPool(3)) {
            // The reads start on the same latch as both passes and loop until both passes have finished.
            var start = new CountDownLatch(1);
            var passes = new ArrayList<Future<?>>();
            for (Runnable pass : List.<Runnable>of(() -> notifications.runOnce(t1),
                    () -> NotificationTestApi.runOnce(second, t1))) {
                passes.add(pool.submit(() -> {
                    start.await();
                    pass.run();
                    return null;
                }));
            }
            var reads = pool.submit(() -> {
                start.await();
                for (int i = 0; !passesDone.get(); i++) {
                    try {
                        var body = NotificationTestApi.messagesBody(notifications.messagesResponse(moderator,
                                ids.get(i % ids.size())));
                        var item = message(body, "ORDER_PLACED", "SMS");
                        String shape = item.get("status") + "/" + item.get("attempts");
                        if (!VALID.contains(shape) || item.get("reason") != null) failures.add(shape);
                        if (i % 5 == 0) {
                            var page = notifications.affectedPage(moderator, 0);
                            for (var listed : items(page, "items")) {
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
            start.countDown();
            try {
                // A read of every Order while one send is held is certainly during the passes.
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(30))).isTrue();
                for (UUID id : ids) {
                    var item = message(notifications.staffMessages(moderator, id), "ORDER_PLACED", "SMS");
                    String shape = item.get("status") + "/" + item.get("attempts");
                    if (!VALID.contains(shape) || item.get("reason") != null) failures.add("held " + shape);
                }
                readsDuringPasses.incrementAndGet();
            } finally {
                ControlledNotificationProviders.release();
                try {
                    for (var pass : passes) pass.get(60, TimeUnit.SECONDS);
                } finally {
                    passesDone.set(true);
                }
            }
            reads.get(60, TimeUnit.SECONDS);
        }
        assertThat(readsDuringPasses.get()).as("at least one read completed while the passes ran").isPositive();
        assertThat(failures).isEmpty();
        for (var order : orders) {
            var delivery = notifications.delivery(order.tracking(), "SMS");
            assertThat(delivery.state() + "/" + delivery.attempts()).isEqualTo("SENT/2");
            assertThat(notifications.listed(moderator, order.tracking())).isFalse();
        }
    }

    @Test
    @DisplayName("IT-52-05b a held send reads PENDING at attempt 1, then SENT after the release")
    void aHeldSendReadsPendingThenSent() throws Exception {
        var order = notifications.guestOrder();
        UUID id = notifications.orderId(order.tracking());
        ControlledNotificationProviders.script("SMS", HOLD);
        var worker = api.application().bean(NotificationWorker.class);
        Instant t0 = t0();
        var held = CompletableFuture.runAsync(() -> worker.runOnce(t0));
        try {
            assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
            assertThat(message(notifications.staffMessages(moderator, id), "ORDER_PLACED", "SMS"))
                    .containsEntry("status", "PENDING").containsEntry("attempts", 1);
        } finally {
            ControlledNotificationProviders.release();
            catchThrowable(() -> held.get(30, TimeUnit.SECONDS));
        }
        assertThat(held).succeedsWithin(Duration.ofSeconds(30));
        assertThat(message(notifications.staffMessages(moderator, id), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "SENT");
    }

    @Test
    @DisplayName("IT-52-05c an uncertain send is listed; once a late Accepted lands it reads SENT and leaves the list")
    void anUncertainSendThatIsAcceptedLeavesTheList() throws Exception {
        var order = notifications.guestOrder();
        UUID id = notifications.orderId(order.tracking());
        try (var second = notifications.secondProcess(Map.of("app.notifications.max-attempts", "1"))) {
            ControlledNotificationProviders.script("SMS", HOLD);
            var worker = api.application().bean(NotificationWorker.class);
            Instant t0 = t0();
            var held = CompletableFuture.runAsync(() -> worker.runOnce(t0));
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                NotificationTestApi.runOnce(second, notifications.afterLease(t0));
                var first = notifications.staffMessages(moderator, id);
                assertThat(message(first, "ORDER_PLACED", "SMS")).containsEntry("status", "UNCERTAIN");
                assertThat(notifications.listed(moderator, order.tracking())).isTrue();
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS));
            }
            assertThat(held).succeedsWithin(Duration.ofSeconds(30));
        }
        var after = notifications.staffMessages(moderator, id);
        assertThat(items(after, "items")).singleElement().satisfies(item ->
                assertThat(item).containsEntry("status", "SENT").containsEntry("reason", null));
        assertThat(notifications.listed(moderator, order.tracking())).isFalse();
    }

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

    @Test
    @DisplayName("IT-52-05e @cross-08-52 a Moderator demoted during list reads is refused from the next request on")
    void aDemotionDuringReadsIsHonoured() throws Exception {
        var reader = dispatch.person("MODERATOR");
        var statuses = Collections.synchronizedList(new ArrayList<Integer>());
        var firstRead = new CountDownLatch(1);
        try {
            var loop = CompletableFuture.runAsync(() -> {
                try {
                    for (int i = 0; i < 10_000; i++) {
                        HttpResponse<String> answer = notifications.affectedResponse(reader.session(),
                                "?messages=FAILED&page=0");
                        statuses.add(answer.statusCode());
                        if (answer.statusCode() == 200) StaffOrderIT.queue(answer);
                        firstRead.countDown();
                        if (answer.statusCode() != 200) return;
                    }
                } catch (Exception | AssertionError failure) {
                    statuses.add(-1);
                    firstRead.countDown();
                }
            });
            assertThat(firstRead.await(30, TimeUnit.SECONDS)).isTrue();
            dispatch.changeRole(admin, reader.id(), "CUSTOMER");
            int next = notifications.affectedResponse(reader.session(), "?messages=FAILED&page=0").statusCode();
            assertThat(next).as("the first read after the commit").isIn(401, 403);
            loop.get(60, TimeUnit.SECONDS);
        } finally {
            dispatch.changeRole(admin, reader.id(), "MODERATOR");
        }
        assertThat(statuses).isNotEmpty().allMatch(status -> status == 200 || status == 401 || status == 403);
        int firstRefusal = statuses.indexOf(statuses.stream().filter(status -> status != 200).findFirst()
                .orElseThrow());
        assertThat(statuses.subList(0, firstRefusal)).as("200 only before the demotion").containsOnly(200);
        assertThat(notifications.affectedResponse(admin, "?messages=FAILED&page=0").statusCode())
                .as("positive control").isEqualTo(200);
    }
}
