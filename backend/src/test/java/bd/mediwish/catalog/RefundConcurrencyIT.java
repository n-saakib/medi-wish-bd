package bd.mediwish.catalog;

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
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.PENDING;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 IT-35-02 (I1; AC2, AC3; implementation plan section 7) on real PostgreSQL with the 4-connection application pool:
 * repeated and concurrent submits through the account and guest routes give one request, one version bump and one
 * {@code REFUND_REQUESTED} row; two reviewers give one decision; submit, review and the Ticket 42 void serialize on
 * the Order row lock with the stale loser answered {@code 409}. Races are ordered with an Order-row blocker on a
 * direct connection and {@code ConcurrentDiscountIT.awaitBlocked}; nothing sleeps. Every row: at most one open request
 * per Order, no collected money moved by a submit or review, never {@code 500}. Written test-first: red until the
 * feature exists.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-35-02 refund concurrency (@cross-30-35, @cross-42-35)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundConcurrencyIT {
    private static final String REFUND_REASON = RefundTestApi.REASON;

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

    // IT-35-02a: five sequential submits
    @Test
    @Tag("regression")
    void repeatedSubmitsReturnTheFirstRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        String requestedAt = null;
        for (int attempt = 1; attempt <= 5; attempt++) {
            var payment = customerPayment(accountBody(refunds.submit(k, id, "Reason number " + attempt + ".")));
            var refund = object(payment.get("refund"));
            assertThat(refund).containsEntry("state", "REQUESTED").containsEntry("reason", "Reason number 1.");
            if (requestedAt == null) requestedAt = (String) refund.get("requestedAt");
            assertThat(refund).containsEntry("requestedAt", requestedAt);
        }
        var rows = refunds.refundRows(id);
        assertThat(rows).hasSize(1);
        assertThat(refunds.version(id)).as("one bump").isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_REQUESTED")).isOne();
        assertThat(refunds.collectedMoney(id)).isEqualTo(money);
    }

    /**
     * The application pool holds {@code maximum-pool-size: 4} connections with a 1 s acquire timeout, so at most four
     * requests can wait on the Order row lock at once; a fifth would time out on the pool, not on PostgreSQL.
     */
    private static final int POOL = 4;

    // IT-35-02b: concurrent account submits, as many as the pool lets wait on the lock (plan: eight)
    @Test
    @Tag("regression")
    void concurrentAccountSubmitsOpenOneRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        long version = refunds.version(id);
        var money = refunds.collectedMoney(id);
        var commands = new ArrayList<Callable<HttpResponse<String>>>();
        for (int i = 0; i < POOL; i++) commands.add(() -> refunds.submit(k, id, REFUND_REASON));
        for (var answer : allBehindOrderLock(id, commands)) accountBody(answer);
        assertOneRequest(id, version, money);
    }

    // IT-35-02c: two guest sessions, two submits each (the pool bound above; plan: four each)
    @Test
    void concurrentGuestSubmitsFromTwoSessionsOpenOneRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = refunds.collected(null, moderator, d1);
        long version = refunds.version(order.id());
        var money = refunds.collectedMoney(order.id());
        var cookies = List.of(refunds.guestCookie(order), refunds.guestCookie(order));
        var commands = new ArrayList<Callable<HttpResponse<String>>>();
        for (String cookie : cookies) {
            for (int i = 0; i < POOL / 2; i++) commands.add(() -> refunds.submitGuest(cookie, REFUND_REASON));
        }
        for (var answer : allBehindOrderLock(order.id(), commands)) trackedBody(answer);
        assertOneRequest(order.id(), version, money);
    }

    // IT-35-02d: two reviewers
    @Test
    void twoReviewersGiveOneDecision() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var pending = refunds.pendingRequest(k, moderator, d1);
        String id = pending.id();
        long version = refunds.version(id);
        var money = refunds.collectedMoney(id);
        var answers = allBehindOrderLock(id, List.of(
                () -> refunds.approve(admin, id, version, "0.01", DECISION),
                () -> refunds.reject(moderator, id, version, REJECTION)));
        assertThat(RefundTestApi.refunds(refunds.staffDetail(answers.get(0))).getFirst())
                .containsEntry("state", APPROVED).containsEntry("decidedBy", admin.username());
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertThat(refunds.refundRows(id)).singleElement().satisfies(row -> assertThat(row.state()).isEqualTo(APPROVED));
        assertThat(refunds.events(id, "REFUND_APPROVED") + refunds.events(id, "REFUND_REJECTED")).isOne();
        assertThat(refunds.collectedMoney(id)).isEqualTo(money);
    }

    // IT-35-02e1: submit commits first, the void at the old version waits
    @Test
    void aSubmitBeforeAVoidKeepsTheRequestPending() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        long version = refunds.version(id);
        var money = refunds.collectedMoney(id);
        var answers = allBehindOrderLock(id, List.of(
                () -> refunds.submit(k, id, REFUND_REASON),
                () -> collections.voidCollection(moderator, id, version, REASON)));
        accountBody(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertThat(refunds.collectedMoney(id)).as("collected money unchanged before the void").isEqualTo(money);
        refunds.voided(moderator, id);
        assertThat(refunds.refundRows(id)).singleElement().satisfies(row -> assertThat(row.state()).isEqualTo(PENDING));
        assertThat(refunds.openRequests(id)).isOne();
    }

    // IT-35-02e2: the void commits first, the submit waits
    @Test
    void aVoidBeforeASubmitLeavesNothingToRefund() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        long version = refunds.version(id);
        var answers = allBehindOrderLock(id, List.of(
                () -> collections.voidCollection(moderator, id, version, REASON),
                () -> refunds.submit(k, id, REFUND_REASON)));
        refunds.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertThat(refunds.refundRows(id)).isEmpty();
    }

    // IT-35-02f1: the approval commits first, the void at the old version waits
    @Test
    void anApprovalBeforeAVoidRefusesTheVoid() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.pendingRequest(k, moderator, d1).id();
        long version = refunds.version(id);
        var money = refunds.collectedMoney(id);
        var answers = allBehindOrderLock(id, List.of(
                () -> refunds.approve(admin, id, version, "0.01", DECISION),
                () -> collections.voidCollection(moderator, id, version, REASON)));
        refunds.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        var before = refunds.written(id);
        assertError(collections.voidCollection(moderator, id, refunds.version(id), REASON), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).isEqualTo(before);
        assertThat(collections.activeRows(id)).as("the collection stays active").hasSize(1);
        assertThat(refunds.collectedMoney(id)).isEqualTo(money);
    }

    // IT-35-02f2: the void commits first, the approval at the old version waits
    @Test
    void aVoidBeforeAnApprovalLeavesOnlyRejection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.pendingRequest(k, moderator, d1).id();
        long version = refunds.version(id);
        var answers = allBehindOrderLock(id, List.of(
                () -> collections.voidCollection(moderator, id, version, REASON),
                () -> refunds.approve(admin, id, version, "0.01", DECISION)));
        refunds.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        var before = refunds.written(id);
        assertError(refunds.approve(admin, id, refunds.version(id), "0.01", DECISION), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).as("cap 0: nothing written").isEqualTo(before);
        refunds.rejected(admin, id, REJECTION);
    }

    /** One request, one version bump, one {@code REFUND_REQUESTED} row and the collected money unchanged. */
    private void assertOneRequest(String orderId, long version, List<String> money) throws Exception {
        assertThat(refunds.refundRows(orderId)).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(PENDING));
        assertThat(refunds.version(orderId)).as("one bump").isEqualTo(version + 1);
        assertThat(refunds.events(orderId, "REFUND_REQUESTED")).isOne();
        assertThat(refunds.collectedMoney(orderId)).as("no collected money moved").isEqualTo(money);
    }

    /**
     * Holds the Order row lock, submits each command in turn and waits until it is observed blocked (so the queue
     * order is the list order), then releases the lock and returns the answers in list order. Never sleeps.
     */
    private List<HttpResponse<String>> allBehindOrderLock(String orderId,
                                                          List<Callable<HttpResponse<String>>> commands)
            throws Exception {
        try (Connection blocker = api.database().connect();
             var executor = Executors.newFixedThreadPool(commands.size())) {
            blocker.setAutoCommit(false);
            CodCollectionTestApi.lockOrder(blocker, orderId);
            int blockerPid = CodCollectionTestApi.pid(blocker);
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            try {
                for (var command : commands) {
                    futures.add(executor.submit(command));
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, futures.size());
                }
                blocker.commit();
                var answers = new ArrayList<HttpResponse<String>>();
                for (var future : futures) {
                    var answer = future.get(30, TimeUnit.SECONDS);
                    assertThat(answer.statusCode()).as("never 500").isLessThan(500);
                    answers.add(answer);
                }
                return answers;
            } finally {
                blocker.rollback();
            }
        }
    }
}
