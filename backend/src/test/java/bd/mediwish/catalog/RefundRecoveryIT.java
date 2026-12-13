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

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.EXCESS;
import static bd.mediwish.catalog.RefundTestApi.PENDING;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.accountPath;
import static bd.mediwish.catalog.RefundTestApi.submitBody;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 IT-35-07 (AC2, AC4; barriers as IT-42-06) on real PostgreSQL: a failure at commit after the request row,
 * the decision update, the excess request opened by a record, the withdrawal by a void or the outbox row rolls the
 * whole command back (status, version, collection, request and outbox unchanged) and the retry succeeds once; a
 * database connection lost while a submit waits for the Order row lock writes nothing and the retry succeeds once; a
 * submitted and an approved request survive a restart, and intents written before it are delivered once after it.
 * Triggers are installed after the fixtures. Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-35-07 refund recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecoveryIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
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

    // IT-35-07a: a submit failing at commit after the request row
    @Test
    void aSubmitFailingAtCommitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String account = refunds.collected(k, moderator, d1).id();
        failThenRetry(account, "refund_requests", "INSERT", () -> refunds.submit(k, account, REASON));
        var guest = refunds.collected(null, moderator, d1);
        String cookie = refunds.guestCookie(guest);
        failThenRetry(guest.id(), "refund_requests", "INSERT", () -> refunds.submitGuest(cookie, REASON));
        for (String id : List.of(account, guest.id())) {
            assertThat(refunds.refundRows(id)).hasSize(1);
            assertThat(refunds.events(id, "REFUND_REQUESTED")).isOne();
        }
    }

    // IT-35-07b: a decision failing at commit after the request update
    @Test
    void aDecisionFailingAtCommitLeavesTheRequestPending() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String approve = refunds.pendingRequest(k, moderator, d1).id();
        failThenRetry(approve, "refund_requests", "UPDATE",
                () -> refunds.approve(moderator, approve, refunds.version(approve), "0.01", DECISION));
        String reject = refunds.pendingRequest(k, moderator, d1).id();
        failThenRetry(reject, "refund_requests", "UPDATE",
                () -> refunds.reject(admin, reject, refunds.version(reject), REJECTION));
        assertThat(refunds.events(approve, "REFUND_APPROVED")).isOne();
        assertThat(refunds.events(reject, "REFUND_REJECTED")).isOne();
    }

    // IT-35-07c, d: the excess request is part of the record and the void (Q11)
    @Test
    void anExcessRecordAndAWithdrawingVoidAreOneTransaction() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String record = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        var at = collections.deliveredMinute(record);
        BigDecimal sent = collections.payable(record).add(new BigDecimal("4.00"));
        failThenRetry(record, "refund_requests", "INSERT", () -> collections.recordCollection(moderator, record,
                refunds.version(record), sent, at, NOTE));
        assertThat(collections.activeRows(record)).hasSize(1);
        assertThat(refunds.refundRows(record)).singleElement()
                .satisfies(row -> assertThat(List.of(row.source(), row.state())).containsExactly(EXCESS, PENDING));

        String voided = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        refunds.record(moderator, voided, collections.payable(voided).add(new BigDecimal("4.00")), NOTE);
        failThenRetry(voided, "refund_requests", "UPDATE", () -> collections.voidCollection(moderator, voided,
                refunds.version(voided), CodCollectionTestApi.REASON));
        assertThat(collections.activeRows(voided)).isEmpty();
        assertThat(refunds.refundRows(voided).getFirst().state()).isEqualTo(RefundTestApi.WITHDRAWN);
    }

    // IT-35-07e: a connection lost during the submit's lock wait
    @Test
    void aConnectionLostDuringTheSubmitLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        long version = refunds.version(id);
        var before = refunds.written(id);
        String path = accountPath(id);
        String body = encode(submitBody(REASON));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + k.token(), "Content-Type", "application/json");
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
            assertOmits(lost, List.of(id, REASON));
            assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            accountBody(recovered);
        }
        assertThat(refunds.refundRows(id)).hasSize(1);
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_REQUESTED")).isOne();
    }

    // IT-35-07f: states and intents survive a restart; delivered once after it
    @Test
    void requestsAndDecisionsSurviveARestartAndTheirNoticesGoOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        notifications.drain();
        String submitted = refunds.pendingRequest(k, moderator, d1).id();
        String approved = refunds.pendingRequest(k, moderator, d1).id();
        refunds.approved(moderator, approved, "0.01");
        var rows = List.of(refunds.refundRows(submitted), refunds.refundRows(approved));
        var shown = List.of(refunds.staffDetail(moderator, submitted), refunds.staffDetail(moderator, approved));
        var events = List.of(refunds.outboxRefundEvents(submitted), refunds.outboxRefundEvents(approved));

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        ControlledNotificationProviders.reset();

        assertThat(List.of(refunds.refundRows(submitted), refunds.refundRows(approved))).isEqualTo(rows);
        assertThat(List.of(refunds.staffDetail(staff, submitted), refunds.staffDetail(staff, approved)))
                .isEqualTo(shown);
        assertThat(List.of(refunds.outboxRefundEvents(submitted), refunds.outboxRefundEvents(approved)))
                .isEqualTo(events);
        notifications.runOnce(t0());
        notifications.runOnce(t0());
        for (String id : List.of(submitted, approved)) {
            String tracking = trackingOf(id);
            var requested = notifications.delivery(tracking, "REFUND_REQUESTED", "SMS");
            assertThat(requested.state()).isEqualTo("SENT");
            assertThat(ControlledNotificationProviders.calls(requested.dedupeKey())).as("delivered once").hasSize(1);
        }
        var decision = notifications.delivery(trackingOf(approved), "REFUND_APPROVED", "SMS");
        assertThat(ControlledNotificationProviders.calls(decision.dedupeKey())).hasSize(1);
    }

    // IT-35-07g: a failure writing the outbox row rolls the request or decision back (AC4)
    @Test
    void anOutboxFailureRollsTheRequestOrDecisionBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String submitted = refunds.collected(k, moderator, d1).id();
        failThenRetry(submitted, "outbox_events", "INSERT", () -> refunds.submit(k, submitted, REASON));
        String decided = refunds.pendingRequest(k, moderator, d1).id();
        failThenRetry(decided, "outbox_events", "INSERT",
                () -> refunds.approve(moderator, decided, refunds.version(decided), "0.01", DECISION));
        assertThat(refunds.outboxRefundEvents(submitted)).extracting(RefundTestApi.RefundEvent::type)
                .containsExactly("REFUND_REQUESTED");
        assertThat(refunds.outboxRefundEvents(decided)).extracting(RefundTestApi.RefundEvent::type)
                .containsExactly("REFUND_REQUESTED", "REFUND_APPROVED");
    }

    /** The command fails at commit with a trigger on {@code table}, writes nothing, then succeeds once. */
    private void failThenRetry(String orderId, String table, String event, Callable<HttpResponse<String>> command)
            throws Exception {
        long version = refunds.version(orderId);
        var before = refunds.written(orderId);
        var money = refunds.collectedMoney(orderId);
        String tracking = trackingOf(orderId);
        try (var ignored = "INSERT".equals(event) ? notifications.withFailingTrigger(table)
                : notifications.withFailingUpdateTrigger(table)) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking, REASON, DECISION, REJECTION, NOTE));
        }
        assertThat(refunds.written(orderId)).as("%s %s: nothing written", table, event).isEqualTo(before);
        assertThat(refunds.collectedMoney(orderId)).isEqualTo(money);
        assertThat(refunds.version(orderId)).isEqualTo(version);
        assertThat(command.call().statusCode()).as("%s %s: the retry succeeds", table, event).isEqualTo(200);
        assertThat(refunds.version(orderId)).isEqualTo(version + 1);
    }

    private String trackingOf(String orderId) throws Exception {
        return api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid", String.class, orderId);
    }
}
