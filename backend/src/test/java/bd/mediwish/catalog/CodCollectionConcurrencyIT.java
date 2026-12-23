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
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.collectionPath;
import static bd.mediwish.catalog.CodCollectionTestApi.minuteText;
import static bd.mediwish.catalog.CodCollectionTestApi.recordBody;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-06 a–e, g, h (D4, D9, D10; AC2) on real PostgreSQL. Races hold the Order row with a
 * direct-connection blocker and release it only once {@link ConcurrentDiscountIT#awaitBlocked} sees both commands
 * waiting on it: exactly one winner, the loser {@code 409}, one row and one version step per accepted command, and
 * never a row on an Order that is not Delivered. A connection lost while a record waits for that lock, or a failure at
 * commit, writes nothing and the retry succeeds once. The restart case (i) is in
 * {@code DeliveryOutcomeConcurrencyIT}.
 */
@Tag("integration")
@DisplayName("IT-42-06 collection races and recovery (@cross-08-42, @cross-41-42)")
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

    // IT-42-06: a Moderator and Admin record at one version with different amounts; b double submit in one session
    @Test
    @Tag("concurrency")
    void twoRecordsAtOneVersionHaveOneWinnerWhoseAmountIsStored() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (boolean doubleSubmit : List.of(false, true)) {
            String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
            long version = review.version(id);
            BigDecimal payable = collections.payable(id);
            CatalogTestApi.Actor other = doubleSubmit ? moderator : admin;
            BigDecimal first = doubleSubmit ? payable : payable.add(new BigDecimal("1.00"));
            BigDecimal second = doubleSubmit ? payable : payable.add(new BigDecimal("2.00"));
            String note = doubleSubmit ? null : NOTE;
            var at = collections.deliveredMinute(id);
            var total = collections.collectionTotal();

            var answers = queuedBehindOrderLock(id,
                    () -> collections.recordCollection(moderator, id, version, first, at, note),
                    () -> collections.recordCollection(other, id, version, second, at, note));
            assertOneWinner(answers);
            boolean firstWon = answers.getFirst().statusCode() == 200;
            BigDecimal winner = firstWon ? first : second;
            assertThat(review.version(id)).isEqualTo(version + 1);
            assertThat(collections.collectionRows(id)).singleElement().satisfies(row -> {
                assertThat(row.amount()).isEqualTo(text(winner));
                assertThat(row.actor()).isEqualTo(firstWon ? moderator.username() : other.username());
                assertThat(row.orderVersion()).isEqualTo(version + 1);
            });
            assertThat(collections.collectionTotal().amount()).isEqualByComparingTo(total.amount().add(winner));
            assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(winner);
        }
    }

    // IT-42-06: c Record against the Delivered outcome, in both orders behind the Order row
    @Test
    @Tag("concurrency")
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
    @Tag("concurrency")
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
    @Tag("concurrency")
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

    // IT-42-06: g
    @Test
    @Tag("recovery")
    void aConnectionLostDuringTheRecordLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal sent = collections.payable(id).add(new BigDecimal("4.00"));
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, id);
        var before = collections.written(id);
        String path = collectionPath(id);
        String body = encode(recordBody(version, text(sent), minuteText(collections.deliveredMinute(id)), NOTE));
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
            assertOmits(lost, List.of(id, tracking, text(sent), NOTE));
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(CodCollectionTestApi.detail(recovered)).containsEntry("version", (int) version + 1);
        }
        assertThat(collections.collectionRows(id)).singleElement()
                .satisfies(row -> assertThat(row.amount()).isEqualTo(text(sent)));
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    // IT-42-06: h, a failure at commit after the collection row, the void update or the excess request
    @Test
    @Tag("recovery")
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        var at = collections.deliveredMinute(id);
        BigDecimal over = collections.payable(id).add(new BigDecimal("4.00"));

        failThenRetry(id, () -> collections.recordCollection(moderator, id, review.version(id), over, at, NOTE));
        assertThat(collections.activeRows(id)).hasSize(1);
        assertThat(requestRows(id)).as("the retried record opened one excess request")
                .containsExactly("COLLECTION_EXCESS PENDING_REVIEW 4.00");

        failThenRetry(id, () -> collections.voidCollection(admin, id, review.version(id), REASON));
        assertThat(collections.activeRows(id)).isEmpty();
        assertThat(collections.collectionRows(id)).singleElement()
                .satisfies(row -> assertThat(row.voidReason()).isEqualTo(REASON));
        assertThat(requestRows(id)).as("the retried void withdrew it")
                .containsExactly("COLLECTION_EXCESS WITHDRAWN 4.00");
    }

    /**
     * The command fails at commit with a trigger on each of the tables it writes, in turn, and writes nothing (a void's
     * excess request stays pending), then succeeds once.
     */
    private void failThenRetry(String orderId, Callable<HttpResponse<String>> command) throws Exception {
        long version = review.version(orderId);
        var before = collections.written(orderId);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, orderId);
        for (String table : List.of("orders", "cod_collections", "refund_requests")) {
            try (var ignored = notifications.withFailingTrigger(table, "INSERT OR UPDATE")) {
                var failed = command.call();
                assertError(failed, 500, "INTERNAL_ERROR");
                assertOmits(failed, List.of(orderId, tracking, NOTE, REASON));
            }
            assertThat(collections.written(orderId)).as("%s: nothing written", table).isEqualTo(before);
            assertThat(review.version(orderId)).isEqualTo(version);
        }
        assertThat(command.call().statusCode()).as("the retry succeeds").isEqualTo(200);
        assertThat(review.version(orderId)).isEqualTo(version + 1);
    }

    /** The Order's refund request rows as {@code source state amount}. */
    private List<String> requestRows(String orderId) throws SQLException {
        return api.database().query("SELECT source || ' ' || state || ' ' || requested_amount::text FROM "
                + "refund_requests WHERE order_id = ?::uuid ORDER BY order_version", row -> row.getString(1), orderId);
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
