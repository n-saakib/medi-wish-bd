package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-06 a–g (K8, K14; AC3) on real PostgreSQL, never sleeping. Symmetric races (a, b, f) start behind a
 * {@link CyclicBarrier}; ordered races are pinned with a direct-connection blocker and
 * {@link ConcurrentDiscountIT#awaitBlocked}: on the Order row (d, e), on the chosen person's user row (c: demotion
 * first = the blocker does what {@code RoleAssignmentService.changeRole} does, uncommitted; command first = a
 * {@code FOR SHARE} blocker keeps the real role-change API waiting), and with two blockers for a demotion raced into
 * the pickup transaction (g: Order row, then D1's user row), so pickup waits inside its transaction rather than in
 * authentication. Exactly one winner per race, never {@code 403} or {@code 500}.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-40-06 dispatch races (@cross-08-40, @cross-37-40)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchConcurrencyIT {
    private static final String REASON = "Synthetic: prescription missing";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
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

    // IT-40-06: a
    @Test
    void twoReadiesAtOneVersionMakeOneAssignment() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.confirmed(PLAIN, null, moderator).id();
        long version = review.version(id);
        var answers = race(() -> dispatch.ready(moderator, id, version, d1.id()),
                () -> dispatch.ready(admin, id, version, d2.id()));
        assertOneWinner(answers);
        String winner = answers.getFirst().statusCode() == 200 ? d1.username() : d2.username();
        assertThat(dispatch.assignmentRows(id)).singleElement()
                .extracting(DispatchTestApi.AssignmentRow::deliveryPerson).isEqualTo(winner);
        assertThat(review.statusChanges(id)).containsOnlyOnce("CONFIRMED>READY_FOR_DELIVERY");
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    // IT-40-06: b
    @Test
    void readyAgainstApproveOrRejectHasOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String approved = dispatch.confirmed(FLAGGED, null, moderator).id();
        long av = review.version(approved);
        var answers = race(() -> dispatch.ready(moderator, approved, av, d1.id()),
                () -> review.approve(admin, approved, av));
        assertOneWinner(answers);
        boolean readyWon = answers.getFirst().statusCode() == 200;
        assertThat(review.detail(moderator, approved)).containsEntry("status", readyWon ? READY : "CONFIRMED")
                .containsEntry("review", readyWon ? "PENDING" : "APPROVED");
        assertThat(dispatch.assignmentRows(approved)).hasSize(readyWon ? 1 : 0);

        String rejected = dispatch.confirmed(FLAGGED, null, moderator).id();
        long rv = review.version(rejected);
        answers = race(() -> dispatch.ready(moderator, rejected, rv, d1.id()),
                () -> review.reject(admin, rejected, rv, REASON));
        assertOneWinner(answers);
        readyWon = answers.getFirst().statusCode() == 200;
        assertThat(review.detail(moderator, rejected)).containsEntry("status", readyWon ? READY : "CANCELLED");
        assertThat(review.statusChanges(rejected)).containsExactly("PLACED>CONFIRMED",
                readyWon ? "CONFIRMED>READY_FOR_DELIVERY" : "CONFIRMED>CANCELLED");
    }

    // IT-40-06: c, demotion first
    @ParameterizedTest
    @ValueSource(strings = {"ready", "assignment"})
    void aCommandBehindADemotionOfItsTargetIsStale(String command) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var target = dispatch.deliveryPerson();
        String id = command.equals("ready") ? dispatch.confirmed(PLAIN, null, moderator).id()
                : dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var before = dispatch.written(id);

        HttpResponse<String> answer;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            demoteUncommitted(blocker, target.id());
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> send(command, id, version, target.id()));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                blocker.commit();
                answer = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).as("nothing written").isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);
    }

    // IT-40-06: c, command first
    @ParameterizedTest
    @ValueSource(strings = {"ready", "assignment"})
    void aCommandBeforeADemotionCommitsAndTheAssigneeBecomesIneligible(String command) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var target = dispatch.deliveryPerson();
        String id = command.equals("ready") ? dispatch.confirmed(PLAIN, null, moderator).id()
                : dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);

        HttpResponse<String> answer;
        HttpResponse<String> demotion;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            shareUserRow(blocker, target.id());
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> dispatch.roleChange(admin, target.id(), "CUSTOMER"));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                answer = send(command, id, version, target.id());
                blocker.commit();
                demotion = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertThat(answer.statusCode()).as("the command commits first").isEqualTo(200);
        assertThat(demotion.statusCode()).as("then the demotion").isEqualTo(200);
        var shown = review.detail(moderator, id);
        assertThat(shown).containsEntry("status", READY);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", target.username())
                .containsEntry("eligible", false);
    }

    // IT-40-06: d
    @Test
    void pickupAgainstReassignmentFollowsTheLockOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String first = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long fv = review.version(first);
        var answers = queuedBehindOrderLock(first, () -> dispatch.assignment(moderator, first, fv, d2.id()),
                () -> dispatch.pickup(d1.session(), first, fv));
        assertThat(answers.getFirst().statusCode()).as("reassign first").isEqualTo(200);
        assertError(answers.getLast(), 404, "NOT_FOUND");
        assertThat(review.detail(moderator, first)).containsEntry("status", READY);

        String second = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long sv = review.version(second);
        answers = queuedBehindOrderLock(second, () -> dispatch.pickup(d1.session(), second, sv),
                () -> dispatch.assignment(moderator, second, sv, d2.id()));
        assertThat(answers.getFirst().statusCode()).as("pickup first").isEqualTo(200);
        assertError(answers.getLast(), 409, "STALE_UPDATE");
        assertThat(review.detail(moderator, second)).containsEntry("status", OUT);
        assertThat(dispatch.assignmentRows(second)).hasSize(1);
    }

    // IT-40-06: e
    @Test
    void pickupNeverDispatchesAPendingReview() throws Exception {
        var d1 = dispatch.deliveryPerson();
        // approve first: the pickup at the old version is stale; pickup first: the gate refuses, approve succeeds.
        String a = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        long av = review.version(a);
        var answers = queuedBehindOrderLock(a, () -> review.approve(moderator, a, av),
                () -> dispatch.pickup(d1.session(), a, av));
        assertThat(answers.getFirst().statusCode()).isEqualTo(200);
        assertError(answers.getLast(), 409, "STALE_UPDATE");
        assertThat(dispatch.item(d1.session(), READY, a)).containsEntry("pickupAllowed", true);
        dispatch.pickedUp(d1, a);                                                  // the second press works

        String b = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        long bv = review.version(b);
        answers = queuedBehindOrderLock(b, () -> dispatch.pickup(d1.session(), b, bv),
                () -> review.approve(moderator, b, bv));
        assertError(answers.getFirst(), 409, "STALE_UPDATE");
        assertThat(answers.getLast().statusCode()).isEqualTo(200);
        assertThat(review.detail(moderator, b)).containsEntry("status", READY).containsEntry("review", "APPROVED");

        // reject first: the pickup is outside visibility; pickup first: the gate refuses, the reject cancels.
        String c = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        long cv = review.version(c);
        answers = queuedBehindOrderLock(c, () -> review.reject(moderator, c, cv, REASON),
                () -> dispatch.pickup(d1.session(), c, cv));
        assertThat(answers.getFirst().statusCode()).isEqualTo(200);
        assertError(answers.getLast(), 404, "NOT_FOUND");

        String e = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        long ev = review.version(e);
        answers = queuedBehindOrderLock(e, () -> dispatch.pickup(d1.session(), e, ev),
                () -> review.reject(moderator, e, ev, REASON));
        assertError(answers.getFirst(), 409, "STALE_UPDATE");
        assertThat(answers.getLast().statusCode()).isEqualTo(200);
        for (String id : List.of(c, e)) {
            assertThat(review.detail(moderator, id)).containsEntry("status", "CANCELLED");
            assertThat(dispatch.dispatchedRevision(id)).isNull();
        }
        assertThat(api.database().single("SELECT count(*) FROM orders o WHERE o.status = 'OUT_FOR_DELIVERY' "
                + "AND o.id::text IN (?, ?, ?, ?) AND EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id "
                + "AND l.require_validation) AND NOT EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id "
                + "AND r.decision = 'APPROVED' AND r.contents_revision = o.dispatched_contents_revision)", Long.class,
                a, b, c, e)).as("never dispatched with review PENDING").isZero();
    }

    // IT-40-06: f
    @Test
    void duplicatePickupsAndReassignmentsHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var d3 = dispatch.deliveryPerson();
        String picked = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long pv = review.version(picked);
        var secondSession = dispatch.signIn(d1);
        var answers = race(() -> dispatch.pickup(d1.session(), picked, pv),
                () -> dispatch.pickup(secondSession, picked, pv));
        assertOneWinner(answers);
        assertThat(review.statusChanges(picked)).containsOnlyOnce("READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
        assertThat(dispatch.outForDeliveryEvents(picked)).isOne();

        String moved = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long mv = review.version(moved);
        answers = race(() -> dispatch.assignment(moderator, moved, mv, d2.id()),
                () -> dispatch.assignment(admin, moved, mv, d3.id()));
        assertOneWinner(answers);
        assertThat(dispatch.assignmentRows(moved)).hasSize(2);
        assertThat(review.version(moved)).isEqualTo(mv + 1);
    }

    // IT-40-06: g, demotion first (two blockers)
    @Test
    void aDemotionRacedIntoThePickupTransactionIsNotFound() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var before = dispatch.written(id);

        HttpResponse<String> answer;
        try (Connection orderBlocker = api.database().connect(); Connection userBlocker = api.database().connect();
             var executor = Executors.newSingleThreadExecutor()) {
            orderBlocker.setAutoCommit(false);
            userBlocker.setAutoCommit(false);
            lockOrder(orderBlocker, id);
            int orderPid = pid(orderBlocker);
            int userPid = pid(userBlocker);
            try {
                var pending = executor.submit(() -> dispatch.pickup(d1.session(), id, version));
                ConcurrentDiscountIT.awaitBlocked(api.database(), orderPid, 1);   // past authentication
                demoteUncommitted(userBlocker, d1.id());
                orderBlocker.commit();
                ConcurrentDiscountIT.awaitBlocked(api.database(), userPid, 1);    // in findByIdForShare
                userBlocker.commit();
                answer = pending.get(30, TimeUnit.SECONDS);
            } finally {
                orderBlocker.rollback();
                userBlocker.rollback();
            }
        }
        assertError(answer, 404, "NOT_FOUND");
        assertThat(dispatch.written(id)).as("nothing written").isEqualTo(before);
        assertThat(review.detail(moderator, id)).containsEntry("status", READY);
    }

    // IT-40-06: g, pickup first
    @Test
    void aPickupBeforeTheDemotionCommits() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);

        HttpResponse<String> answer;
        HttpResponse<String> demotion;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            shareUserRow(blocker, d1.id());
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> dispatch.roleChange(admin, d1.id(), "CUSTOMER"));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                answer = dispatch.pickup(d1.session(), id, version);
                blocker.commit();
                demotion = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertThat(DispatchTestApi.deliveryItem(answer)).containsEntry("status", OUT);
        assertThat(demotion.statusCode()).isEqualTo(200);
        assertError(dispatch.deliveryOrders(d1.session(), "?status=" + OUT), 401, "AUTHENTICATION_REQUIRED");
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
    }

    private HttpResponse<String> send(String command, String id, long version, UUID target) throws Exception {
        return command.equals("ready") ? dispatch.ready(moderator, id, version, target)
                : dispatch.assignment(moderator, id, version, target);
    }

    /** What {@code RoleAssignmentService.changeRole} does to the target, left uncommitted. */
    private static void demoteUncommitted(Connection blocker, UUID userId) throws SQLException {
        try (var lock = blocker.prepareStatement("SELECT id FROM users WHERE id = ? FOR NO KEY UPDATE");
             var delete = blocker.prepareStatement("DELETE FROM user_roles WHERE user_id = ?");
             var insert = blocker.prepareStatement("INSERT INTO user_roles (user_id, role) VALUES (?, 'CUSTOMER')")) {
            lock.setObject(1, userId);
            lock.execute();
            delete.setObject(1, userId);
            delete.executeUpdate();
            insert.setObject(1, userId);
            insert.executeUpdate();
        }
    }

    private static void shareUserRow(Connection blocker, UUID userId) throws SQLException {
        try (var statement = blocker.prepareStatement("SELECT id FROM users WHERE id = ? FOR SHARE")) {
            statement.setObject(1, userId);
            statement.execute();
        }
    }

    private static void lockOrder(Connection blocker, String orderId) throws SQLException {
        try (var statement = blocker.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
            statement.setString(1, orderId);
            statement.execute();
        }
    }

    private static int pid(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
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
            lockOrder(blocker, orderId);
            int blockerPid = pid(blocker);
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
