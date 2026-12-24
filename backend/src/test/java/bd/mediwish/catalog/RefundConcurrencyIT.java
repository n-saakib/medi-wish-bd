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
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.PENDING;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.recordPath;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Tickets 35 and 36, IT-35-02, IT-35-07, IT-36-02 and IT-36-06 on real PostgreSQL with the 4-connection application
 * pool: submits, reviews, records and the Ticket 42 void serialize on the Order row lock with the stale loser answered
 * {@code 409}, and a guest password replaced while a submit waits ends it with {@code 401}; a failure at commit (the Order update or the outbox row) rolls each refund command back and the retry
 * succeeds once; a database connection lost while a record waits for the lock writes nothing; requests, Refunds and
 * waiting notices survive a restart. Races are ordered with an Order-row blocker on a direct connection and
 * {@code ConcurrentDiscountIT.awaitBlocked}; nothing sleeps. After every race: at most one open request per Order, the
 * Refunds within the collection and no collected money moved. The record and void of an excess collection at a failed
 * commit are in {@code CodCollectionConcurrencyIT}.
 */
@Tag("integration")
@DisplayName("IT-35-02, IT-35-07, IT-36-02 and IT-36-06 refund concurrency and recovery "
        + "(@cross-30-35, @cross-42-35, @cross-35-36, @cross-42-36)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundConcurrencyIT {
    /** The application pool holds 4 connections: at most four requests can wait on the Order row lock at once. */
    private static final int POOL = 4;
    private static final String SHORT_NOTE = "Customer accepted the smaller amount at the counter.";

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

    // IT-35-02a to c: four account submits, or two guest sessions with two each, then one more with another reason
    @Test
    @Tag("concurrency")
    @Tag("regression")
    void concurrentAccountSubmitsOpenOneRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String account = refunds.collected(k, moderator, d1).id();
        assertFirstRequestWins(account, RefundTestApi::accountBody,
                Collections.nCopies(POOL, () -> refunds.submit(k, account, REASON)),
                () -> refunds.submit(k, account, "Another reason."));

        var guest = refunds.collected(null, moderator, d1);
        var commands = new ArrayList<Callable<HttpResponse<String>>>();
        var cookies = List.of(refunds.guestCookie(guest), refunds.guestCookie(guest));
        for (String cookie : cookies) {
            for (int i = 0; i < POOL / 2; i++) commands.add(() -> refunds.submitGuest(cookie, REASON));
        }
        assertFirstRequestWins(guest.id(), RefundTestApi::trackedBody, commands,
                () -> refunds.submitGuest(cookies.getLast(), "Another reason."));
    }

    // IT-35-02d, IT-36-02e: two reviewers, and a record at the same version
    @Test
    @Tag("concurrency")
    void twoReviewersGiveOneDecision() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL).id();
        long version = refunds.version(id);
        var money = refunds.collectedMoney(id);
        String reference = syntheticRefundReference();
        var answers = allBehindOrderLock(id, List.of(
                () -> refunds.approve(admin, id, version, "200.00", DECISION),
                () -> refunds.reject(moderator, id, version, REJECTION),
                () -> refunds.recordRefund(admin, id, recordBody(version, "200.00", dhakaToday().toString(),
                        reference, null))));
        assertThat(RefundTestApi.refunds(refunds.staffDetail(answers.get(0))).getFirst())
                .containsEntry("state", APPROVED).containsEntry("decidedBy", admin.username());
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertError(answers.get(2), 409, "STALE_UPDATE");
        assertThat(refunds.refundRows(id)).singleElement().satisfies(row -> assertThat(row.state()).isEqualTo(APPROVED));
        assertThat(refunds.events(id, "REFUND_APPROVED") + refunds.events(id, "REFUND_REJECTED")).isOne();
        assertThat(refunds.refundRecords(id)).isEmpty();
        assertInvariants(id, money);
    }

    // IT-35-05: a password replaced after the access check and before the lock ends the waiting guest submit
    @Test
    @Tag("concurrency")
    @Tag("security")
    void aGuestPasswordReplacedWhileTheSubmitWaitsWritesNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var guest = refunds.collected(null, moderator, d1);
        String cookie = refunds.guestCookie(guest);
        long version = refunds.version(guest.id());
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            CodCollectionTestApi.lockOrder(blocker, guest.id());
            int blockerPid = CodCollectionTestApi.pid(blocker);
            var pending = executor.submit(() -> refunds.submitGuest(cookie, REASON));
            try (var replace = blocker.prepareStatement("UPDATE orders "
                    + "SET guest_credential_version = guest_credential_version + 1 WHERE id = ?::uuid")) {
                ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                replace.setString(1, guest.id());
                assertThat(replace.executeUpdate()).isOne();
                blocker.commit();
                assertError(pending.get(30, TimeUnit.SECONDS), 401, "AUTHENTICATION_REQUIRED");
            } finally {
                blocker.rollback();
            }
        }
        assertThat(refunds.refundRows(guest.id())).isEmpty();
        assertThat(refunds.events(guest.id(), "REFUND_REQUESTED")).isZero();
        assertThat(refunds.version(guest.id())).isEqualTo(version);
    }

    // IT-35-02e: submit and void, both queue orders
    @Test
    @Tag("concurrency")
    void aSubmitAndAVoidSerializeOnTheOrderLock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // The submit first: the void at the old version is stale; a void at the new version keeps the request pending.
        String submitted = refunds.collected(k, moderator, d1).id();
        long version = refunds.version(submitted);
        var money = refunds.collectedMoney(submitted);
        var answers = allBehindOrderLock(submitted, List.of(
                () -> refunds.submit(k, submitted, REASON),
                () -> collections.voidCollection(moderator, submitted, version, CodCollectionTestApi.REASON)));
        accountBody(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertInvariants(submitted, money);
        refunds.voided(moderator, submitted);
        assertThat(refunds.refundRows(submitted)).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(PENDING));
        assertThat(refunds.openRequests(submitted)).isOne();

        // The void first: the waiting submit has nothing to ask for.
        String voided = refunds.collected(k, moderator, d1).id();
        long voidedVersion = refunds.version(voided);
        var other = allBehindOrderLock(voided, List.of(
                () -> collections.voidCollection(moderator, voided, voidedVersion, CodCollectionTestApi.REASON),
                () -> refunds.submit(k, voided, REASON)));
        refunds.staffDetail(other.get(0));
        assertError(other.get(1), 409, "STALE_UPDATE");
        assertThat(refunds.refundRows(voided)).isEmpty();
        assertInvariants(voided, null);
    }

    // IT-35-02f: approval and void, both queue orders
    @Test
    @Tag("concurrency")
    void anApprovalAndAVoidSerializeOnTheOrderLock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // The approval first: the void at the old version is stale, then refused; the collection stays active.
        String approved = refunds.pendingRequest(k, moderator, d1).id();
        long version = refunds.version(approved);
        var money = refunds.collectedMoney(approved);
        var answers = allBehindOrderLock(approved, List.of(
                () -> refunds.approve(admin, approved, version, "0.01", DECISION),
                () -> collections.voidCollection(moderator, approved, version, CodCollectionTestApi.REASON)));
        refunds.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        var before = refunds.written(approved);
        assertError(collections.voidCollection(moderator, approved, refunds.version(approved),
                CodCollectionTestApi.REASON), 400, "INVALID_REQUEST");
        assertThat(refunds.written(approved)).isEqualTo(before);
        assertThat(collections.activeRows(approved)).as("the collection stays active").hasSize(1);
        assertInvariants(approved, money);

        // The void first: the approval at the old version is stale, the cap is then 0 and only a rejection is left.
        String voided = refunds.pendingRequest(k, moderator, d1).id();
        long voidedVersion = refunds.version(voided);
        var other = allBehindOrderLock(voided, List.of(
                () -> collections.voidCollection(moderator, voided, voidedVersion, CodCollectionTestApi.REASON),
                () -> refunds.approve(admin, voided, voidedVersion, "0.01", DECISION)));
        refunds.staffDetail(other.get(0));
        assertError(other.get(1), 409, "STALE_UPDATE");
        var unwritten = refunds.written(voided);
        assertError(refunds.approve(admin, voided, refunds.version(voided), "0.01", DECISION), 400,
                "INVALID_REQUEST");
        assertThat(refunds.written(voided)).as("cap 0: nothing written").isEqualTo(unwritten);
        refunds.rejected(admin, voided, REJECTION);
        assertThat(refunds.refundRows(voided)).as("no excess request without a collection").singleElement();
        assertThat(refunds.openRequests(voided)).isZero();
        assertInvariants(voided, null);
    }

    // IT-36-02b: four records at one version (C7)
    @Test
    @Tag("concurrency")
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
            Collections.reverse(amounts);
            Collections.reverse(actors);
        }
        var commands = new ArrayList<Callable<HttpResponse<String>>>();
        for (int i = 0; i < POOL; i++) {
            int index = i;
            String note = amounts.get(index).equals("150.00") ? SHORT_NOTE : null;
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
                SHORT_NOTE)), 409, "STALE_UPDATE");
        assertThat(refunds.written(id)).isEqualTo(written);
        assertInvariants(id, money);
    }

    // IT-36-02d: record and submit (Impl section 7)
    @Test
    @Tag("concurrency")
    void aRecordAndASubmitSerializeOnTheOrderLock() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // The submit first: it meets the open approval, returns it and writes nothing; the record still succeeds.
        String first = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var money = refunds.collectedMoney(first);
        long version = refunds.version(first);
        var answers = allBehindOrderLock(first, List.of(
                () -> refunds.submit(k, first, REASON),
                () -> refunds.recordRefund(moderator, first, recordBody(version, "200.00", dhakaToday().toString(),
                        syntheticRefundReference(), null))));
        expectCustomer(customerPayment(accountBody(answers.get(0))), LOG_TOTAL, "0.00", false, APPROVED, "200.00",
                REASON, null, null, null);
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
                () -> refunds.submit(k, second, REASON)));
        RefundTestApi.staffDetail(other.get(0));
        expectCustomer(customerPayment(accountBody(other.get(1))), LOG_TOTAL, "200.00", false, "REQUESTED", null,
                REASON, null, null, null);
        assertThat(refunds.refundRows(second).getLast().requestedAmount()).isEqualTo("840.00");
        assertThat(refunds.openRequests(second)).as("never two open requests").isOne();
        assertInvariants(second, secondMoney);
    }

    // IT-36-02f: record and void (Impl section 7, C18)
    @Test
    @Tag("concurrency")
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
                () -> collections.voidCollection(moderator, recorded, version, CodCollectionTestApi.REASON)));
        RefundTestApi.staffDetail(answers.get(0));
        assertError(answers.get(1), 409, "STALE_UPDATE");
        var written = refunds.written(recorded);
        assertError(collections.voidCollection(moderator, recorded, refunds.version(recorded),
                CodCollectionTestApi.REASON), 400, "INVALID_REQUEST");
        assertThat(refunds.written(recorded)).isEqualTo(written);
        assertThat(collections.activeRows(recorded)).as("the collection stays active").hasSize(1);
        assertInvariants(recorded, money);

        // Void first: refused while the approval is open; the record then succeeds.
        String voided = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        long voidedVersion = refunds.version(voided);
        var voidedMoney = refunds.collectedMoney(voided);
        var other = allBehindOrderLock(voided, List.of(
                () -> collections.voidCollection(moderator, voided, voidedVersion, CodCollectionTestApi.REASON),
                () -> refunds.recordRefund(moderator, voided, recordBody(voidedVersion, "200.00",
                        dhakaToday().toString(), syntheticRefundReference(), null))));
        assertError(other.get(0), 400, "INVALID_REQUEST");
        RefundTestApi.staffDetail(other.get(1));
        assertThat(collections.activeRows(voided)).hasSize(1);
        assertThat(refunds.refundRecords(voided)).hasSize(1);
        assertInvariants(voided, voidedMoney);
    }

    // IT-35-07a, b, g and IT-36-06a: each refund command failing at commit, at the Order update and at the outbox row
    @Test
    @Tag("recovery")
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        String account = refunds.collected(k, moderator, d1).id();
        failThenRetry(account, "REFUND_REQUESTED", () -> refunds.submit(k, account, REASON));
        var guest = refunds.collected(null, moderator, d1);
        String cookie = refunds.guestCookie(guest);
        failThenRetry(guest.id(), "REFUND_REQUESTED", () -> refunds.submitGuest(cookie, REASON));
        for (String id : List.of(account, guest.id())) {
            assertThat(refunds.refundRows(id)).hasSize(1);
            assertNotices(id, "REFUND_REQUESTED");
        }

        String approve = refunds.pendingRequest(k, moderator, d1).id();
        long approveVersion = refunds.version(approve);
        failThenRetry(approve, "REFUND_APPROVED",
                () -> refunds.approve(moderator, approve, approveVersion, "0.01", DECISION));
        assertThat(refunds.refundRows(approve)).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(APPROVED));
        assertNotices(approve, "REFUND_REQUESTED", "REFUND_APPROVED");

        // A customer request over an unhandled excess: its rejection also opens the deferred excess request.
        var pending = refunds.pendingRequest(k, moderator, d1);
        String reject = pending.id();
        refunds.voided(moderator, reject);
        refunds.record(moderator, reject, pending.paid().add(new BigDecimal("4.00")), NOTE);
        long rejectVersion = refunds.version(reject);
        failThenRetry(reject, "REFUND_REJECTED", () -> refunds.reject(admin, reject, rejectVersion, REJECTION));
        assertThat(refunds.refundRows(reject)).extracting(RefundTestApi.RefundRow::source)
                .filteredOn(EXCESS::equals).as("exactly one deferred excess request").hasSize(1);
        assertThat(refunds.refundRows(reject).getLast())
                .satisfies(row -> assertThat(List.of(row.source(), row.state())).containsExactly(EXCESS, PENDING));
        assertNotices(reject, "REFUND_REQUESTED", "REFUND_REJECTED");

        String record = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        String reference = syntheticRefundReference();
        long recordVersion = refunds.version(record);
        failThenRetry(record, "REFUND_COMPLETED", () -> refunds.recordRefund(moderator, record,
                recordBody(recordVersion, "150.00", dhakaToday().toString(), reference, SHORT_NOTE)), reference);
        assertThat(refunds.refundRecords(record)).hasSize(1);
        assertThat(refunds.refundRows(record).getFirst().state()).isEqualTo(COMPLETED);
        assertNotices(record, "REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_COMPLETED");
    }

    // IT-36-06b: a connection lost during the record's lock wait
    @Test
    @Tag("recovery")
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

    // IT-35-07f, IT-36-06c: states, Refunds and waiting notices survive one restart; each notice is sent once
    @Test
    @Tag("recovery")
    void refundsAndTheirPendingNoticesSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        notifications.drain();
        String submitted = refunds.pendingRequest(k, moderator, d1).id();
        String approved = refunds.pendingRequest(k, moderator, d1).id();
        refunds.approved(moderator, approved, "0.01");
        String recorded = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var response = refunds.recordedRefund(moderator, recorded, "150.00", SHORT_NOTE);
        var ids = List.of(submitted, approved, recorded);
        var state = new ArrayList<>();
        for (String id : ids) state.add(stored(id, moderator));
        var shown = refunds.staffDetail(moderator, recorded);
        assertThat(shown).isEqualTo(response);

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        ControlledNotificationProviders.reset();

        var after = new ArrayList<>();
        for (String id : ids) after.add(stored(id, staff));
        assertThat(after).isEqualTo(state);
        notifications.runOnce(t0());
        notifications.runOnce(t0());
        var sent = new ArrayList<String>();
        for (String id : ids) {
            String tracking = trackingOf(id);
            for (var event : refunds.outboxRefundEvents(id)) {
                var delivery = notifications.delivery(tracking, event.type(), "SMS");
                assertThat(delivery.state()).isEqualTo("SENT");
                assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("delivered once")
                        .hasSize(1);
                sent.add(event.type());
            }
        }
        assertThat(sent).containsExactly("REFUND_REQUESTED", "REFUND_REQUESTED", "REFUND_APPROVED",
                "REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_COMPLETED");
    }

    /** Requests, Refunds, notices, version and staff detail of the Order, for equality across a restart. */
    private List<Object> stored(String orderId, CatalogTestApi.Actor staff) throws Exception {
        return List.of(refunds.refundRows(orderId), refunds.refundRecords(orderId),
                refunds.outboxRefundEvents(orderId), refunds.version(orderId), refunds.staffDetail(staff, orderId));
    }

    /**
     * The commands queue behind the Order lock and all answer the one open request, with one version step and one
     * notice; one more submit with another reason answers the first reason and time and writes nothing.
     */
    private void assertFirstRequestWins(String orderId, Function<HttpResponse<String>, Map<String, Object>> body,
                                        List<Callable<HttpResponse<String>>> commands,
                                        Callable<HttpResponse<String>> again) throws Exception {
        long version = refunds.version(orderId);
        var money = refunds.collectedMoney(orderId);
        var answers = allBehindOrderLock(orderId, commands).stream()
                .map(answer -> object(customerPayment(body.apply(answer)).get("refund"))).toList();
        var first = answers.getFirst();
        assertThat(first).containsEntry("state", "REQUESTED").containsEntry("reason", REASON);
        assertThat(answers).containsOnly(first);
        var written = refunds.written(orderId);
        assertThat(object(customerPayment(body.apply(again.call())).get("refund"))).isEqualTo(first);
        assertThat(refunds.written(orderId)).isEqualTo(written);
        assertThat(refunds.refundRows(orderId)).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(PENDING));
        assertThat(refunds.version(orderId)).as("one bump").isEqualTo(version + 1);
        assertThat(refunds.events(orderId, "REFUND_REQUESTED")).isOne();
        assertInvariants(orderId, money);
    }

    /**
     * The command fails at commit, once with a trigger on {@code orders} and once on {@code outbox_events}, writes
     * nothing each time, then succeeds once with one version step and one notice.
     */
    private void failThenRetry(String orderId, String eventType, Callable<HttpResponse<String>> command,
                               String... secrets) throws Exception {
        long version = refunds.version(orderId);
        var before = refunds.written(orderId);
        var money = refunds.collectedMoney(orderId);
        var omitted = new ArrayList<>(List.of(orderId, trackingOf(orderId), REASON, DECISION, REJECTION, NOTE,
                SHORT_NOTE));
        omitted.addAll(List.of(secrets));
        for (String table : List.of("orders", "outbox_events")) {
            try (var ignored = "orders".equals(table) ? notifications.withFailingUpdateTrigger(table)
                    : notifications.withFailingTrigger(table)) {
                var failed = command.call();
                assertError(failed, 500, "INTERNAL_ERROR");
                assertOmits(failed, omitted);
            }
            assertThat(refunds.written(orderId)).as("%s %s: nothing written", eventType, table).isEqualTo(before);
            assertThat(refunds.collectedMoney(orderId)).isEqualTo(money);
            assertThat(refunds.version(orderId)).isEqualTo(version);
            assertThat(refunds.events(orderId, eventType)).isZero();
        }
        assertThat(command.call().statusCode()).as("%s: the retry succeeds", eventType).isEqualTo(200);
        assertThat(refunds.version(orderId)).isEqualTo(version + 1);
        assertThat(refunds.events(orderId, eventType)).isOne();
    }

    private void assertNotices(String orderId, String... types) throws Exception {
        assertThat(refunds.outboxRefundEvents(orderId)).extracting(RefundTestApi.RefundEvent::type)
                .containsExactly(types);
    }

    private String trackingOf(String orderId) throws Exception {
        return api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid", String.class, orderId);
    }

    /**
     * At most one open request, the Refunds within the active collection, one Refund per completed request and, unless
     * a void succeeded ({@code money} null), the collected money unchanged.
     */
    private void assertInvariants(String orderId, List<String> money) throws Exception {
        assertThat(refunds.openRequests(orderId)).as("at most one open request").isLessThanOrEqualTo(1);
        var active = collections.activeRows(orderId);
        assertThat(refunds.completedSum(orderId)).as("R at most C").isLessThanOrEqualTo(
                active.isEmpty() ? BigDecimal.ZERO : new BigDecimal(active.getFirst().amount()));
        if (money != null) assertThat(refunds.collectedMoney(orderId)).as("no collected money moved").isEqualTo(money);
        assertThat(refunds.refundRecords(orderId).size()).as("one Refund per completed request")
                .isEqualTo(refunds.refundRows(orderId).stream().filter(row -> row.state().equals(COMPLETED)).count());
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
