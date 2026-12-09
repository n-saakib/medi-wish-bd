package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.TestApplication;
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
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-06 (C9, C10; AC2, AC3) on real PostgreSQL: a database connection lost while a review command waits
 * for the Order row lock writes nothing and the retry succeeds once (a); a failure at commit after the review, status
 * change or outbox insert rolls every write back (b); decisions, revisions, the gate and a pending rejection notice
 * survive a restart, and the notice is delivered once after it (c); a failed notice leaves the rejection committed and
 * shows in the staff notification status (d).
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-37-06 recovery (@cross-26-37)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewRecoveryIT {
    private static final String REASON = "Synthetic: prescription missing";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi reviews;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        reviews = new ManualReviewTestApi(checkout);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-37-06: row a
    @Test
    void aConnectionLostDuringTheLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var approved = reviews.flagged(null);
        var rejected = reviews.flagged(null);
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json");
            for (var order : List.of(approved, rejected)) {
                boolean approve = order == approved;
                long version = reviews.version(order.id());
                String path = STAFF_ORDERS + "/" + order.id() + (approve ? "/approve" : "/reject");
                String body = encode(approve ? ManualReviewTestApi.approveBody(version)
                        : ManualReviewTestApi.rejectBody(version, REASON));
                var before = reviews.written(order.id());

                HttpResponse<String> lost;
                try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                    blocker.setAutoCommit(false);
                    try (var statement = blocker.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
                        statement.setString(1, order.id());
                        statement.execute();
                    }
                    int blockerPid = pid(blocker);
                    var pending = executor.submit(() -> proxied.send("POST", path, headers, body));
                    try {
                        ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                        proxy.disconnect();
                    } finally {
                        blocker.rollback();
                    }
                    lost = pending.get(30, TimeUnit.SECONDS);
                } finally {
                    proxy.reconnect();
                }
                assertError(lost, 500, "INTERNAL_ERROR");
                assertOmits(lost, List.of(order.id(), order.tracking(), REASON));
                assertThat(reviews.written(order.id())).as("nothing written").isEqualTo(before);
                assertThat(reviews.detail(moderator, order.id())).containsEntry("review", "PENDING")
                        .containsEntry("version", (int) version);

                long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
                HttpResponse<String> recovered;
                do {
                    recovered = proxied.send("POST", path, headers, body);
                    if (recovered.statusCode() == 200) break;
                    Thread.sleep(100);
                } while (System.nanoTime() < deadline);
                assertThat(recovered.statusCode()).as("the retry succeeds").isEqualTo(200);
                assertThat(json(recovered)).containsEntry("review", approve ? "APPROVED" : "REJECTED")
                        .containsEntry("version", (int) version + 1);
                assertThat(reviews.reviewRows(order.id())).hasSize(1);
                assertThat(reviews.statusChanges(order.id())).isEqualTo(approve ? List.of()
                        : List.of("PLACED>CANCELLED"));
            }
        }
    }

    // IT-37-06: row b (C9)
    @Test
    void aFailureAtCommitRollsEveryReviewWriteBack() throws Exception {
        var approve = reviews.flagged(notifications.customer(true).actor());
        var rejectAudit = reviews.flagged(notifications.customer(true).actor());
        var rejectOutbox = reviews.flagged(null);
        failThenRetry(approve.id(), "order_reviews", true);
        failThenRetry(rejectAudit.id(), "order_status_changes", false);
        failThenRetry(rejectOutbox.id(), "outbox_events", false);
    }

    // IT-37-06: row c
    @Test
    void decisionsTheGateAndAPendingNoticeSurviveARestart() throws Exception {
        var approved = reviews.flagged(notifications.customer(true).actor());
        assertThat(reviews.approve(moderator, approved.id(), reviews.version(approved.id())).statusCode())
                .isEqualTo(200);
        var rejected = reviews.flagged(null);
        notifications.drain();                              // the placement notices go before the rejection
        assertThat(reviews.reject(admin, rejected.id(), reviews.version(rejected.id()), REASON).statusCode())
                .isEqualTo(200);
        var approvedBefore = reviews.detail(admin, approved.id());
        var rejectedBefore = reviews.detail(admin, rejected.id());

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        assertThat(reviews.detail(staff, approved.id())).isEqualTo(approvedBefore);
        assertThat(reviews.detail(staff, rejected.id())).isEqualTo(rejectedBefore);
        assertThat(reviews.dispatchEligible(staff, approved.id())).isTrue();
        assertThat(reviews.dispatchEligible(staff, rejected.id())).isFalse();
        assertThat(reviews.contentsRevision(approved.id())).isOne();
        assertThat(json(reviews.customerView(rejected))).containsEntry("status", "CANCELLED");
        assertThat(NotificationTestApi.deliveries(api.database(), rejected.tracking(), "ORDER_REJECTED"))
                .as("not fanned out before the restart").isEmpty();

        notifications.runOnce(t0());
        var deliveries = NotificationTestApi.deliveries(api.database(), rejected.tracking(), "ORDER_REJECTED");
        assertThat(deliveries).singleElement().satisfies(delivery -> {
            assertThat(delivery.channel()).isEqualTo("SMS");
            assertThat(delivery.state()).isEqualTo("SENT");
        });
        String mobile = api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class,
                rejected.id());
        assertThat(ControlledNotificationProviders.calls()).singleElement().satisfies(call -> {
            assertThat(call.channel()).isEqualTo("SMS");
            assertThat(call.recipient()).isEqualTo(mobile);
            assertThat(call.dedupeKey()).isEqualTo(deliveries.getFirst().dedupeKey());
        });
    }

    // IT-37-06: row d
    @Test
    void aFailedNoticeLeavesTheRejectionCommittedAndShowsInTheStatusRead() throws Exception {
        var order = reviews.flagged(null);
        notifications.drain();
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        assertThat(reviews.reject(moderator, order.id(), reviews.version(order.id()), REASON).statusCode())
                .isEqualTo(200);
        notifications.runOnce(t0());

        assertThat(notifications.delivery(order.tracking(), "ORDER_REJECTED", "SMS").state()).isEqualTo("FAILED");
        assertThat(reviews.detail(moderator, order.id())).containsEntry("status", "CANCELLED")
                .containsEntry("review", "REJECTED");
        assertThat(reviews.reviewRows(order.id())).hasSize(1);
        var event = NotificationTestApi.event(notifications.status(moderator, order.tracking()), "ORDER_REJECTED");
        assertThat(items(event, "deliveries")).singleElement().satisfies(delivery -> assertThat(delivery)
                .containsEntry("channel", "SMS").containsEntry("state", "FAILED"));
    }

    /** One command fails at commit with the trigger on {@code table}, writes nothing, then succeeds once. */
    private void failThenRetry(String orderId, String table, boolean approve) throws Exception {
        long version = reviews.version(orderId);
        var before = reviews.written(orderId);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, orderId);
        try (var ignored = notifications.withFailingTrigger(table)) {
            var failed = approve ? reviews.approve(moderator, orderId, version)
                    : reviews.reject(moderator, orderId, version, REASON);
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking, REASON));
        }
        assertThat(reviews.written(orderId)).as("%s: nothing written", table).isEqualTo(before);
        assertThat(reviews.detail(moderator, orderId)).containsEntry("review", "PENDING")
                .containsEntry("status", "PLACED").containsEntry("version", (int) version);

        var retried = approve ? reviews.approve(moderator, orderId, version)
                : reviews.reject(moderator, orderId, version, REASON);
        assertThat(retried.statusCode()).as("%s: the retry succeeds", table).isEqualTo(200);
        assertThat(reviews.reviewRows(orderId)).hasSize(1);
        assertThat(reviews.statusChanges(orderId)).isEqualTo(approve ? List.of() : List.of("PLACED>CANCELLED"));
        assertThat(reviews.outboxEvents(orderId).stream().filter("ORDER_REJECTED"::equals).count())
                .isEqualTo(approve ? 0 : 1);
    }

    private static int pid(Connection connection) throws Exception {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }
}
