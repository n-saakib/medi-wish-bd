package bd.mediwish.catalog;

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
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REFUNDED;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-02 (I1; AC2, AC3; implementation plan section 7, C5 to C8, D4, D6) on real PostgreSQL with the
 * 4-connection application pool: a repeated record gives {@code 409} and no second Refund; four concurrent records at
 * one version give one {@code 200}, one Refund and one notice; the second cycle after a Refund counts each Refund
 * once; record against submit, review and void serialize on the Order row lock. Races are ordered with an Order-row
 * blocker on a direct connection and {@code ConcurrentDiscountIT.awaitBlocked}; nothing sleeps. The backstops
 * ({@code uk_refunds_request}, the completion row count, D6) must never answer {@code 500}. Every row: at most one open
 * request, the sum of the Refunds at most the collection, the collected money unchanged. Written test-first: red until
 * the feature exists.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-36-02 refund record concurrency (@cross-35-36, @cross-42-36)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordConcurrencyIT {
    /** The application pool holds 4 connections: at most four requests can wait on the Order row lock at once. */
    private static final int POOL = 4;
    private static final String NOTE = "Customer accepted the smaller amount at the counter.";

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

    // IT-36-02a: five sequential repeats of the same body (C6, C8 server half)
    @Test
    @Tag("regression")
    void repeatingARecordAtTheOldVersionWritesNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        var body = recordBody(version, "200.00", dhakaToday().toString(), syntheticRefundReference(), null);
        assertThat(refunds.recordRefund(moderator, id, body).statusCode()).isEqualTo(200);
        var rows = refunds.refundRecords(id);
        var written = refunds.written(id);
        for (int attempt = 1; attempt <= 5; attempt++) {
            assertError(refunds.recordRefund(moderator, id, body), 409, "STALE_UPDATE");
        }
        assertThat(refunds.refundRecords(id)).as("one Refund").isEqualTo(rows).hasSize(1);
        assertThat(refunds.written(id)).as("nothing written by a repeat").isEqualTo(written);
        assertThat(refunds.version(id)).as("one bump").isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_COMPLETED")).as("one notice").isOne();
        assertInvariants(id, money);
    }

    // IT-36-02b: four records at one version (C7)
    @Test
    @Tag("regression")
    void fourConcurrentRecordsGiveOneRefund() throws Exception {
        // Both queue orders, so the full record and the short record with a note each get to win.
        fourRecordsAtOneVersion(false);
        fourRecordsAtOneVersion(true);
    }

    private void fourRecordsAtOneVersion(boolean reversed) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        var amounts = new ArrayList<>(List.of("200.00", "200.00", "150.00", "150.00"));
        var actors = new ArrayList<>(List.of(moderator, moderator, admin, admin));
        if (reversed) {
            java.util.Collections.reverse(amounts);
            java.util.Collections.reverse(actors);
        }
        var commands = new ArrayList<Callable<HttpResponse<String>>>();
        for (int i = 0; i < POOL; i++) {
            int index = i;
            String note = amounts.get(index).equals("150.00") ? NOTE : null;
            commands.add(() -> refunds.recordRefund(actors.get(index), id,
                    recordBody(version, amounts.get(index), today, syntheticRefundReference(), note)));
        }
        var answers = allBehindOrderLock(id, commands);

        int winner = -1;
        for (int i = 0; i < answers.size(); i++) {
            if (answers.get(i).statusCode() == 200) {
                assertThat(winner).as("exactly one winner").isEqualTo(-1);
                winner = i;
                RefundTestApi.staffDetail(answers.get(i));
            } else assertError(answers.get(i), 409, "STALE_UPDATE");
        }
        assertThat(winner).as("one 200").isNotEqualTo(-1);
        assertThat(refunds.refundRecords(id)).singleElement()
                .satisfies(row -> assertThat(row.orderVersion()).isEqualTo(version + 1));
        assertThat(refunds.refundRecords(id).getFirst().amount()).isEqualTo(amounts.get(winner));
        assertThat(refunds.refundRecords(id).getFirst().recordedBy()).isEqualTo(actors.get(winner).username());
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_COMPLETED")).isOne();
        assertThat(refunds.refundRows(id)).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(COMPLETED));
        // A loser resent at the fresh version finds no approved request.
        long fresh = refunds.version(id);
        var written = refunds.written(id);
        assertError(refunds.recordRefund(admin, id, recordBody(fresh, "150.00", today, syntheticRefundReference(),
                NOTE)), 409, "STALE_UPDATE");
        assertThat(refunds.written(id)).isEqualTo(written);
        assertInvariants(id, money);
    }

    // IT-36-02c: the second cycle counts each Refund once (C5), for an account and a guest Order
    @Test
    void theSecondCycleCountsEachRefundOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        for (var order : List.of(refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00"),
                refunds.approvedRequest(null, moderator, d1, LOG_TOTAL, "200.00"))) {
            String id = order.id();
            var money = refunds.collectedMoney(id);
            refunds.recordedRefund(moderator, id, "200.00", null);

            submit(order);
            assertThat(refunds.refundRows(id).getLast().requestedAmount()).isEqualTo("840.00");
            expectCustomer(payment(order), LOG_TOTAL, "200.00", false, "REQUESTED", null, RefundTestApi.REASON, null,
                    null, null);
            var requested = refunds.staffDetail(moderator, id);
            assertThat(figures(requested)).containsExactly("200.00", "840.00", "0.00", "0.01", false);
            assertThat(RefundTestApi.refunds(requested)).extracting(entry -> entry.get("state"))
                    .containsExactly(COMPLETED, RefundTestApi.PENDING);

            var approved = refunds.approved(moderator, id, "300.00");
            assertThat(figures(approved)).containsExactly("200.00", "300.00", "540.00", "0.01", false);
            expectCustomer(payment(order), LOG_TOTAL, "200.00", false, APPROVED, "300.00", RefundTestApi.REASON, null,
                    null, null);

            var before = refunds.written(id);
            assertError(refunds.recordRefund(moderator, id, recordBody(refunds.version(id), "300.01",
                    dhakaToday().toString(), syntheticRefundReference(), null)), 400, "INVALID_REQUEST");
            assertThat(refunds.written(id)).isEqualTo(before);
            var shown = refunds.recordedRefund(moderator, id, "250.00", NOTE);
            assertThat(figures(shown)).containsExactly("450.00", "0.00", "590.00", null, false);
            assertThat(refunds.refundRecords(id)).hasSize(2);
            assertThat(refunds.completedSum(id)).isEqualByComparingTo("450.00");
            var completed = refunds.outboxRefundEvents(id).stream()
                    .filter(event -> event.type().equals("REFUND_COMPLETED")).toList();
            assertThat(completed).hasSize(2);
            assertThat(completed.get(0).refundRequestId()).isNotEqualTo(completed.get(1).refundRequestId());
            expectCustomer(payment(order), LOG_TOTAL, "450.00", true, REFUNDED, "250.00", RefundTestApi.REASON, null,
                    null, refunds.refundRecords(id).getLast().refundedOn().toString());
            assertInvariants(id, money);
        }
    }

    // IT-36-02d: record and submit (Impl section 7)
    @Test
    void aRecordAndASubmitSerializeOnTheOrderLock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // The submit first: it meets the open approval, returns it and writes nothing; the record still succeeds.
        String first = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var money = refunds.collectedMoney(first);
        long version = refunds.version(first);
        var answers = allBehindOrderLock(first, List.of(
                () -> refunds.submit(k, first, RefundTestApi.REASON),
                () -> refunds.recordRefund(moderator, first, recordBody(version, "200.00", dhakaToday().toString(),
                        syntheticRefundReference(), null))));
        expectCustomer(customerPayment(accountBody(answers.get(0))), LOG_TOTAL, "0.00", false, APPROVED, "200.00",
                RefundTestApi.REASON, null, null, null);
        RefundTestApi.staffDetail(answers.get(1));
        assertThat(refunds.refundRows(first)).as("the submit wrote no request").hasSize(1);
        assertThat(refunds.openRequests(first)).isZero();
        assertInvariants(first, money);

        // The record first: the submit then opens a request for C - R.
        String second = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var secondMoney = refunds.collectedMoney(second);
        long secondVersion = refunds.version(second);
        var other = allBehindOrderLock(second, List.of(
                () -> refunds.recordRefund(moderator, second, recordBody(secondVersion, "200.00",
                        dhakaToday().toString(), syntheticRefundReference(), null)),
                () -> refunds.submit(k, second, RefundTestApi.REASON)));
        RefundTestApi.staffDetail(other.get(0));
        expectCustomer(customerPayment(accountBody(other.get(1))), LOG_TOTAL, "200.00", false, "REQUESTED", null,
                RefundTestApi.REASON, null, null, null);
        assertThat(refunds.refundRows(second).getLast().requestedAmount()).isEqualTo("840.00");
        assertThat(refunds.openRequests(second)).as("never two open requests").isOne();
        assertInvariants(second, secondMoney);
    }

    // IT-36-02e: record and review (Impl section 7)
    @Test
    void aRecordAndAReviewSerializeOnTheOrderLock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // Review first: the record is at a stale version.
        String reviewed = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL).id();
        long version = refunds.version(reviewed);
        var money = refunds.collectedMoney(reviewed);
        var answers = allBehindOrderLock(reviewed, List.of(
                () -> refunds.approve(moderator, reviewed, version, "200.00", RefundTestApi.DECISION),
                () -> refunds.recordRefund(admin, reviewed, recordBody(version, "200.00", dhakaToday().toString(),
                        syntheticRefundReference(), null))));
        RefundTestApi.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertThat(refunds.refundRecords(reviewed)).isEmpty();
        assertThat(refunds.refundRows(reviewed).getFirst().state()).isEqualTo(APPROVED);
        assertInvariants(reviewed, money);

        // Record first: no approved request yet, so 409; the review still succeeds at its version.
        String recorded = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL).id();
        long recordedVersion = refunds.version(recorded);
        var recordedMoney = refunds.collectedMoney(recorded);
        var other = allBehindOrderLock(recorded, List.of(
                () -> refunds.recordRefund(admin, recorded, recordBody(recordedVersion, "200.00",
                        dhakaToday().toString(), syntheticRefundReference(), null)),
                () -> refunds.approve(moderator, recorded, recordedVersion, "200.00", RefundTestApi.DECISION)));
        assertError(other.get(0), 409, "STALE_UPDATE");
        RefundTestApi.staffDetail(other.get(1));
        assertThat(refunds.refundRecords(recorded)).isEmpty();
        assertThat(refunds.refundRows(recorded).getFirst().state()).isEqualTo(APPROVED);
        assertInvariants(recorded, recordedMoney);
    }

    // IT-36-02f: record and void (Impl section 7, C18)
    @Test
    void aRecordAndAVoidSerializeOnTheOrderLock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // Record first: the void at the old version is stale, and refused once the Refund exists.
        String recorded = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        long version = refunds.version(recorded);
        var money = refunds.collectedMoney(recorded);
        var answers = allBehindOrderLock(recorded, List.of(
                () -> refunds.recordRefund(moderator, recorded, recordBody(version, "200.00", dhakaToday().toString(),
                        syntheticRefundReference(), null)),
                () -> collections.voidCollection(moderator, recorded, version, REASON)));
        RefundTestApi.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        var written = refunds.written(recorded);
        assertError(collections.voidCollection(moderator, recorded, refunds.version(recorded), REASON), 400,
                "INVALID_REQUEST");
        assertThat(refunds.written(recorded)).isEqualTo(written);
        assertThat(collections.activeRows(recorded)).as("the collection stays active").hasSize(1);
        assertInvariants(recorded, money);

        // Void first: refused while the approval is open; the record then succeeds.
        String voided = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        long voidedVersion = refunds.version(voided);
        var voidedMoney = refunds.collectedMoney(voided);
        var other = allBehindOrderLock(voided, List.of(
                () -> collections.voidCollection(moderator, voided, voidedVersion, REASON),
                () -> refunds.recordRefund(moderator, voided, recordBody(voidedVersion, "200.00",
                        dhakaToday().toString(), syntheticRefundReference(), null))));
        assertError(other.get(0), 400, "INVALID_REQUEST");
        RefundTestApi.staffDetail(other.get(1));
        assertThat(collections.activeRows(voided)).hasSize(1);
        assertThat(refunds.refundRecords(voided)).hasSize(1);
        assertInvariants(voided, voidedMoney);
    }

    /** At most one open request, the Refunds within the collection, the collected money unchanged, one row per approval. */
    private void assertInvariants(String orderId, List<String> money) throws Exception {
        assertThat(refunds.openRequests(orderId)).as("at most one open request").isLessThanOrEqualTo(1);
        assertThat(refunds.completedSum(orderId)).as("R at most C")
                .isLessThanOrEqualTo(new BigDecimal(collections.activeRows(orderId).getFirst().amount()));
        assertThat(refunds.collectedMoney(orderId)).as("no collected money moved").isEqualTo(money);
        assertThat(refunds.refundRecords(orderId).size()).as("one Refund per completed request")
                .isEqualTo(refunds.refundRows(orderId).stream().filter(row -> row.state().equals(COMPLETED)).count());
    }

    private void submit(RefundTestApi.Pending order) throws Exception {
        if (order.guest()) RefundTestApi.trackedBody(refunds.submitGuest(order.cookie(), RefundTestApi.REASON));
        else accountBody(refunds.submit(order.order().customer(), order.id(), RefundTestApi.REASON));
    }

    private java.util.Map<String, Object> payment(RefundTestApi.Pending order) throws Exception {
        return customerPayment(refunds.customerView(order.order()));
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
