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
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.recordPath;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-06 (AC2, AC4; C23; barriers as IT-35-07) on real PostgreSQL: a failure at commit after the Refund
 * row, the request update, the Order version bump or the outbox row rolls the whole record back (request still
 * {@code APPROVED}, no Refund, version and collected money unchanged, no notice) and the retry at the same version
 * succeeds once; a database connection lost while a record waits for the Order row lock writes nothing and the retry
 * succeeds once; a recorded Refund survives a restart with its figures and its notice is delivered once after it.
 * Triggers are installed after the fixtures and fire at commit, so each proves rollback per table. Written test-first:
 * red until the feature exists.
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-36-06 refund record recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordRecoveryIT {
    private static final String NOTE = "Synthetic short note 7743";

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        var collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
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

    // IT-36-06a: a failure at commit after each row of the record
    @Test
    void aRecordFailingAtCommitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        for (var failure : List.of(new String[]{"refunds", "INSERT"}, new String[]{"refund_requests", "UPDATE"},
                new String[]{"orders", "UPDATE"}, new String[]{"outbox_events", "INSERT"})) {
            String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
            failThenRetry(id, failure[0], failure[1]);
            assertThat(refunds.refundRecords(id)).as("%s %s: one Refund", failure[0], failure[1]).hasSize(1);
            assertThat(refunds.refundRows(id).getFirst().state()).isEqualTo(COMPLETED);
            assertThat(refunds.events(id, "REFUND_COMPLETED")).isOne();
        }
    }

    // IT-36-06b: a connection lost during the record's lock wait
    @Test
    void aConnectionLostDuringTheRecordLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        long version = refunds.version(id);
        var before = refunds.written(id);
        var money = refunds.collectedMoney(id);
        String reference = syntheticRefundReference();
        String path = recordPath(id);
        String body = encode(recordBody(version, "200.00", dhakaToday().toString(), reference, null));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json");
            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                CodCollectionTestApi.lockOrder(blocker, id);
                int blockerPid = CodCollectionTestApi.pid(blocker);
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
            assertOmits(lost, List.of(id, reference));
            assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
            assertThat(refunds.collectedMoney(id)).isEqualTo(money);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            RefundTestApi.staffDetail(recovered);
        }
        assertThat(refunds.refundRecords(id)).hasSize(1);
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_COMPLETED")).isOne();
    }

    // IT-36-06c: the Refund survives a restart; its notice is delivered once after it
    @Test
    void aRecordedRefundSurvivesARestartAndItsNoticeGoesOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        notifications.drain();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var shown = refunds.recordedRefund(moderator, id, "150.00", NOTE);
        var rows = refunds.refundRows(id);
        var records = refunds.refundRecords(id);
        var events = refunds.outboxRefundEvents(id);
        long version = refunds.version(id);
        String tracking = trackingOf(id);

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        ControlledNotificationProviders.reset();

        assertThat(refunds.refundRows(id)).isEqualTo(rows);
        assertThat(refunds.refundRecords(id)).isEqualTo(records);
        assertThat(refunds.outboxRefundEvents(id)).isEqualTo(events);
        assertThat(refunds.version(id)).isEqualTo(version);
        assertThat(refunds.staffDetail(staff, id)).isEqualTo(shown);
        notifications.runOnce(t0());
        notifications.runOnce(t0());
        var completed = notifications.delivery(tracking, "REFUND_COMPLETED", "SMS");
        assertThat(completed.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(completed.dedupeKey())).as("delivered once").hasSize(1);
    }

    /** The record fails at commit with a trigger on {@code table}, writes nothing, then succeeds once at that version. */
    private void failThenRetry(String orderId, String table, String event) throws Exception {
        long version = refunds.version(orderId);
        var before = refunds.written(orderId);
        var money = refunds.collectedMoney(orderId);
        String tracking = trackingOf(orderId);
        String reference = syntheticRefundReference();
        Callable<HttpResponse<String>> command = () -> refunds.recordRefund(moderator, orderId,
                recordBody(version, "150.00", dhakaToday().toString(), reference, NOTE));
        try (var ignored = "INSERT".equals(event) ? notifications.withFailingTrigger(table)
                : notifications.withFailingUpdateTrigger(table)) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking, reference, NOTE));
        }
        assertThat(refunds.written(orderId)).as("%s %s: nothing written", table, event).isEqualTo(before);
        assertThat(refunds.collectedMoney(orderId)).isEqualTo(money);
        assertThat(refunds.version(orderId)).isEqualTo(version);
        assertThat(refunds.refundRows(orderId).getFirst().state()).as("the request stays approved")
                .isEqualTo(RefundTestApi.APPROVED);
        assertThat(refunds.events(orderId, "REFUND_COMPLETED")).isZero();
        assertThat(command.call().statusCode()).as("%s %s: the retry succeeds", table, event).isEqualTo(200);
        assertThat(refunds.version(orderId)).isEqualTo(version + 1);
    }

    private String trackingOf(String orderId) throws Exception {
        return api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid", String.class, orderId);
    }
}
