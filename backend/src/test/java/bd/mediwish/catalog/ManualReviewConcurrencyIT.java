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
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-03 (C8; AC2, AC3) on real PostgreSQL: concurrent reviewers and version conflicts. Two commands at
 * one version start together behind a {@link CyclicBarrier} (rows a-d, f); a command sent at the guessed next version
 * while another holds the Order row lock is ordered on PostgreSQL's lock queue with
 * {@link ConcurrentDiscountIT#awaitBlocked} (row g). Exactly one decision per race, never a {@code 500}.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-37-03 concurrent reviewers (@cross-08-37, @cross-34-37)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewConcurrencyIT {
    private static final String REASON = "Synthetic: prescription missing";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi reviews;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor secondModerator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        reviews = new ManualReviewTestApi(checkout);
        moderator = api.actor("MODERATOR");
        secondModerator = api.actor("MODERATOR");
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

    // IT-37-03: row a
    @Test
    void twoApproversAtOneVersionMakeOneApproval() throws Exception {
        String id = reviews.flagged(null).id();
        long version = reviews.version(id);
        var answers = race(() -> reviews.approve(admin, id, version), () -> reviews.approve(moderator, id, version));
        assertOneWinner(answers);
        assertThat(reviews.reviewRows(id)).singleElement().extracting(ManualReviewTestApi.ReviewRow::decision)
                .isEqualTo("APPROVED");
        assertThat(reviews.version(id)).isEqualTo(version + 1);
        assertThat(reviews.detail(moderator, id)).containsEntry("review", "APPROVED").containsEntry("status", "PLACED");
    }

    // IT-37-03: row b
    @Test
    void approveAgainstRejectHasOneWinnerWhoseStateIsFinal() throws Exception {
        String id = reviews.flagged(null).id();
        long version = reviews.version(id);
        var answers = race(() -> reviews.approve(moderator, id, version),
                () -> reviews.reject(admin, id, version, REASON));
        assertOneWinner(answers);
        boolean approveWon = answers.getFirst().statusCode() == 200;
        var detail = reviews.detail(moderator, id);
        assertThat(reviews.reviewRows(id)).singleElement().extracting(ManualReviewTestApi.ReviewRow::decision)
                .isEqualTo(approveWon ? "APPROVED" : "REJECTED");
        if (approveWon) {
            assertThat(detail).containsEntry("review", "APPROVED").containsEntry("status", "PLACED");
            assertThat(reviews.outboxEvents(id)).doesNotContain("ORDER_REJECTED");
            assertThat(reviews.statusChanges(id)).isEmpty();
        } else {
            assertThat(detail).containsEntry("review", "REJECTED").containsEntry("status", "CANCELLED");
            assertThat(reviews.outboxEvents(id)).containsOnlyOnce("ORDER_REJECTED");
            assertThat(reviews.statusChanges(id)).containsExactly("PLACED>CANCELLED");
        }
    }

    // IT-37-03: row c (D6: both commands bump the version under the row lock)
    @Test
    void approveAgainstConfirmHasOneWinnerAndTheLoserSucceedsOnceWithTheNewVersion() throws Exception {
        String id = reviews.flagged(null).id();
        long version = reviews.version(id);
        var answers = race(() -> reviews.approve(moderator, id, version),
                () -> checkout.staffConfirm(secondModerator, id, Map.of("version", version)));
        assertOneWinner(answers);
        boolean approveWon = answers.getFirst().statusCode() == 200;
        long current = reviews.version(id);
        assertThat(current).isEqualTo(version + 1);
        var retry = approveWon ? checkout.staffConfirm(secondModerator, id, Map.of("version", current))
                : reviews.approve(moderator, id, current);
        assertThat(retry.statusCode()).as("the loser re-reads and succeeds once").isEqualTo(200);
        assertThat(reviews.statusChanges(id)).containsExactly("PLACED>CONFIRMED");
        assertThat(reviews.reviewRows(id)).singleElement().extracting(ManualReviewTestApi.ReviewRow::decision)
                .isEqualTo("APPROVED");
        assertThat(reviews.detail(moderator, id)).containsEntry("review", "APPROVED")
                .containsEntry("status", "CONFIRMED").containsEntry("version", (int) version + 2);
    }

    // IT-37-03: row d
    @Test
    void rejectAgainstConfirmNeverLeavesAConfirmedRejection() throws Exception {
        String id = reviews.flagged(null).id();
        long version = reviews.version(id);
        var answers = race(() -> reviews.reject(admin, id, version, REASON),
                () -> checkout.staffConfirm(moderator, id, Map.of("version", version)));
        assertOneWinner(answers);
        boolean rejectWon = answers.getFirst().statusCode() == 200;
        var detail = reviews.detail(moderator, id);
        if (rejectWon) {
            assertThat(detail).containsEntry("status", "CANCELLED").containsEntry("review", "REJECTED");
            assertThat(reviews.statusChanges(id)).containsExactly("PLACED>CANCELLED");
        } else {
            assertThat(detail).containsEntry("status", "CONFIRMED").containsEntry("review", "PENDING");
            assertThat(reviews.statusChanges(id)).containsExactly("PLACED>CONFIRMED");
            assertThat(reviews.reviewRows(id)).isEmpty();
        }
    }

    // IT-37-03: row f
    @Test
    void twoRejectsMakeOneCancellationAndOneNotice() throws Exception {
        String id = reviews.flagged(null).id();
        long version = reviews.version(id);
        var answers = race(() -> reviews.reject(admin, id, version, REASON),
                () -> reviews.reject(moderator, id, version, REASON));
        assertOneWinner(answers);
        assertThat(reviews.reviewRows(id)).singleElement().extracting(ManualReviewTestApi.ReviewRow::decision)
                .isEqualTo("REJECTED");
        assertThat(reviews.statusChanges(id)).containsExactly("PLACED>CANCELLED");
        assertThat(reviews.outboxEvents(id)).containsOnlyOnce("ORDER_REJECTED");
        assertThat(reviews.version(id)).isEqualTo(version + 1);
    }

    // IT-37-03: row g (D7: the review inputs are read after the lock wait and see the first decision)
    @Test
    void aCommandAtTheGuessedNextVersionBehindALockIsStale() throws Exception {
        var j = reviews.flagged(null).id();
        long jVersion = reviews.version(j);
        var jAnswers = queuedBehindLock(j, () -> reviews.approve(moderator, j, jVersion),
                () -> reviews.reject(admin, j, jVersion + 1, REASON));
        assertThat(jAnswers.getFirst().statusCode()).isEqualTo(200);
        assertError(jAnswers.getLast(), 409, "STALE_UPDATE");
        assertThat(reviews.reviewRows(j)).singleElement().extracting(ManualReviewTestApi.ReviewRow::decision)
                .isEqualTo("APPROVED");
        assertThat(reviews.outboxEvents(j)).doesNotContain("ORDER_REJECTED");
        assertThat(reviews.detail(moderator, j)).containsEntry("status", "PLACED").containsEntry("review", "APPROVED");

        var l = reviews.flagged(null).id();
        long lVersion = reviews.version(l);
        var lAnswers = queuedBehindLock(l, () -> reviews.approve(moderator, l, lVersion),
                () -> reviews.approve(admin, l, lVersion + 1));
        assertThat(lAnswers.getFirst().statusCode()).isEqualTo(200);
        assertError(lAnswers.getLast(), 409, "STALE_UPDATE");
        assertThat(reviews.reviewRows(l)).hasSize(1);
        assertThat(reviews.version(l)).isEqualTo(lVersion + 1);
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

    /**
     * A direct-connection blocker holds the Order row lock; {@code first} is sent and observed waiting, then
     * {@code second}, so PostgreSQL's queue fixes their lock order; the blocker then commits. Answers in send order.
     */
    private List<HttpResponse<String>> queuedBehindLock(String orderId, Callable<HttpResponse<String>> first,
                                                        Callable<HttpResponse<String>> second) throws Exception {
        try (Connection blocker = api.database().connect(); var executor = Executors.newFixedThreadPool(2)) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
                statement.setString(1, orderId);
                statement.execute();
            }
            int blockerPid;
            try (var statement = blocker.createStatement();
                 var result = statement.executeQuery("SELECT pg_backend_pid()")) {
                result.next();
                blockerPid = result.getInt(1);
            }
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
