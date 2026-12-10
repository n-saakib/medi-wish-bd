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
import java.time.Instant;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-06 a–f (D4, D9, D10; AC2) on real PostgreSQL, never sleeping. Rows a–e hold the Order row with a
 * direct-connection blocker and release it only once {@link ConcurrentDiscountIT#awaitBlocked} sees both commands
 * waiting on it, as Tickets 40 and 41, so both really contend for the lock; row f (no lock to wait on) starts behind a
 * {@link CyclicBarrier}. Exactly one winner per race, the loser {@code 409},
 * never {@code 403} or {@code 500}; one row and one version step per accepted command, and never a row on an Order
 * that is not Delivered.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-42-06 collection races (@cross-08-42, @cross-41-42)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionConcurrencyIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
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

    // IT-42-06: a Moderator and Admin record at one version with different amounts
    @Test
    void twoRecordsAtOneVersionHaveOneWinnerWhoseAmountIsStored() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        BigDecimal first = payable.add(new BigDecimal("1.00"));
        BigDecimal second = payable.add(new BigDecimal("2.00"));
        var at = collections.deliveredMinute(id);
        var total = collections.collectionTotal();

        var answers = queuedBehindOrderLock(id,
                () -> collections.recordCollection(moderator, id, version, first, at, NOTE),
                () -> collections.recordCollection(admin, id, version, second, at, NOTE));
        assertOneWinner(answers);
        boolean moderatorWon = answers.getFirst().statusCode() == 200;
        BigDecimal winner = moderatorWon ? first : second;
        assertThat(review.version(id)).isEqualTo(version + 1);
        assertThat(collections.collectionRows(id)).singleElement().satisfies(row -> {
            assertThat(row.amount()).isEqualTo(text(winner));
            assertThat(row.actor()).isEqualTo(moderatorWon ? moderator.username() : admin.username());
            assertThat(row.orderVersion()).isEqualTo(version + 1);
        });
        assertThat(collections.collectionTotal().amount()).isEqualByComparingTo(total.amount().add(winner));
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(winner);
    }

    // IT-42-06: b Double submit in one session
    @Test
    void aDoubleSubmitRecordsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var at = collections.deliveredMinute(id);
        var answers = queuedBehindOrderLock(id,
                () -> collections.recordCollection(moderator, id, version, payable, at, null),
                () -> collections.recordCollection(moderator, id, version, payable, at, null));
        assertOneWinner(answers);
        assertThat(collections.collectionRows(id)).hasSize(1);
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    // IT-42-06: c Record against the Delivered outcome, in both orders behind the Order row
    @Test
    void aRecordAtTheOutVersionNeverWritesARow() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String recordFirst = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long rv = review.version(recordFirst);
        var answers = queuedBehindOrderLock(recordFirst,
                () -> collections.recordCollection(moderator, recordFirst, rv, collections.payable(recordFirst),
                        Instant.now(), null),
                () -> outcomes.delivered(d1.session(), recordFirst, rv));
        assertError(answers.getFirst(), 409, "STALE_UPDATE");
        assertThat(answers.getLast().statusCode()).isEqualTo(200);
        assertThat(collections.collectionRows(recordFirst)).isEmpty();
        assertThat(review.version(recordFirst)).isEqualTo(rv + 1);

        String deliveredFirst = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long dv = review.version(deliveredFirst);
        answers = queuedBehindOrderLock(deliveredFirst, () -> outcomes.delivered(d1.session(), deliveredFirst, dv),
                () -> collections.recordCollection(moderator, deliveredFirst, dv, collections.payable(deliveredFirst),
                        Instant.now(), null));
        assertThat(answers.getFirst().statusCode()).isEqualTo(200);
        assertError(answers.getLast(), 409, "STALE_UPDATE");
        assertThat(collections.collectionRows(deliveredFirst)).as("stale at the Out version: no row").isEmpty();
        assertThat(collections.status(deliveredFirst)).isEqualTo(DELIVERED);
        assertThat(review.version(deliveredFirst)).isEqualTo(dv + 1);
        assertThat(review.detail(moderator, recordFirst)).containsEntry("status", DELIVERED);
        assertThat(collections.activeRows(recordFirst)).isEmpty();
    }

    // IT-42-06: d Record against void on a collected Order
    @Test
    void aRecordAndAVoidAtOneVersionHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var at = collections.deliveredMinute(id);
        var answers = queuedBehindOrderLock(id,
                () -> collections.recordCollection(admin, id, version, payable, at, null),
                () -> collections.voidCollection(moderator, id, version, REASON));
        assertOneWinner(answers);
        assertThat(answers.getLast().statusCode()).as("the void wins: a record is stale while one is active")
                .isEqualTo(200);
        assertThat(collections.activeRows(id)).isEmpty();
        assertThat(collections.collectionRows(id)).hasSize(1);
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    // IT-42-06: e Void against void
    @Test
    void twoVoidsHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var answers = queuedBehindOrderLock(id,
                () -> collections.voidCollection(moderator, id, version, REASON),
                () -> collections.voidCollection(admin, id, version, REASON));
        assertOneWinner(answers);
        boolean moderatorWon = answers.getFirst().statusCode() == 200;
        assertThat(collections.collectionRows(id)).singleElement().satisfies(row -> {
            assertThat(row.voided()).isTrue();
            assertThat(row.voidedBy()).isEqualTo(moderatorWon ? moderator.username() : admin.username());
            assertThat(row.voidOrderVersion()).isEqualTo(version + 1);
        });
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    // IT-42-06: f Record against the demotion of the recording Moderator
    @Test
    void aRecordRacedWithTheRecorderDemotionIsRefusedOrRecordedOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var m2 = dispatch.person("MODERATOR");
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var at = collections.deliveredMinute(id);
        var before = collections.written(id);

        var answers = race(() -> collections.recordCollection(m2.session(), id, version, payable, at, null),
                () -> dispatch.roleChange(admin, m2.id(), "CUSTOMER"));
        assertThat(answers.getLast().statusCode()).as("the demotion").isEqualTo(200);
        int status = answers.getFirst().statusCode();
        assertThat(status).as("never 403 or 500").isIn(200, 401);
        if (status == 200) {
            assertThat(collections.collectionRows(id)).singleElement()
                    .satisfies(row -> assertThat(row.actor()).isEqualTo(m2.username()));
            assertThat(review.version(id)).isEqualTo(version + 1);
        } else {
            assertError(answers.getFirst(), 401, "AUTHENTICATION_REQUIRED");
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);
        }
    }

    /** Two commands released together by a barrier; answers in callable order. */
    private static List<HttpResponse<String>> race(Callable<HttpResponse<String>> first,
                                                   Callable<HttpResponse<String>> second) throws Exception {
        try (var executor = Executors.newFixedThreadPool(2)) {
            var gate = new CyclicBarrier(2);
            var one = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return first.call(); });
            var two = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return second.call(); });
            return List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
        }
    }

    /** A blocker holds the Order row; {@code first} then {@code second} queue behind it in that order. */
    private List<HttpResponse<String>> queuedBehindOrderLock(String orderId, Callable<HttpResponse<String>> first,
                                                             Callable<HttpResponse<String>> second) throws Exception {
        try (Connection blocker = api.database().connect(); var executor = Executors.newFixedThreadPool(2)) {
            blocker.setAutoCommit(false);
            CodCollectionTestApi.lockOrder(blocker, orderId);
            int blockerPid = CodCollectionTestApi.pid(blocker);
            try {
                var one = executor.submit(first);
                ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                var two = executor.submit(second);
                ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 2);
                blocker.commit();
                return List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
            } finally {
                blocker.rollback();
            }
        }
    }

    private static void assertOneWinner(List<HttpResponse<String>> answers) {
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        assertError(answers.stream().filter(answer -> answer.statusCode() == 409).findFirst().orElseThrow(), 409,
                "STALE_UPDATE");
    }
}
