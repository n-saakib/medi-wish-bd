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
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-06 a–g and l (AC3) on real PostgreSQL, never sleeping. Symmetric races (a–d) start behind a
 * {@link CyclicBarrier}; ordered races are pinned with direct-connection blockers and
 * {@link ConcurrentDiscountIT#awaitBlocked} as Ticket 40's IT-40-06: on the Order row (f), on a user row (g, l: the
 * uncommitted role change first, or a {@code FOR SHARE} blocker keeping the real role-change API waiting), and with
 * two blockers for a demotion raced into the outcome transaction (e). Exactly one winner per race, the loser
 * {@code 409} or {@code 404}, never {@code 403} or {@code 500}; one status row and one outbox row per accepted command.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-41-06 outcome races (@cross-08-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeConcurrencyIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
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

    // IT-41-06: a and b, the assignee in two sessions
    @Test
    void racedAssigneeOutcomesHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var second = dispatch.signIn(d1);
        String mixed = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long mv = review.version(mixed);
        var answers = race(() -> outcomes.delivered(d1.session(), mixed, mv),
                () -> outcomes.failed(second, mixed, mv, NOTE));
        assertOneWinner(answers);
        String won = answers.getFirst().statusCode() == 200 ? DELIVERED : FAILED;
        assertOneOutcome(mixed, mv, OUT + ">" + won);

        String twice = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long tv = review.version(twice);
        answers = race(() -> outcomes.delivered(d1.session(), twice, tv), () -> outcomes.delivered(second, twice, tv));
        assertOneWinner(answers);
        assertOneOutcome(twice, tv, OUT + ">" + DELIVERED);
    }

    // IT-41-06: c and d, staff at one version
    @Test
    void racedStaffOutcomesHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String mixed = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long mv = review.version(mixed);
        var answers = race(() -> outcomes.retry(moderator, mixed, mv, d2.id()),
                () -> outcomes.returned(admin, mixed, mv));
        assertOneWinner(answers);
        assertOneOutcome(mixed, mv, FAILED + ">" + (answers.getFirst().statusCode() == 200 ? OUT : RETURNED));

        String retried = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long rv = review.version(retried);
        answers = race(() -> outcomes.retry(moderator, retried, rv, d2.id()),
                () -> outcomes.retry(admin, retried, rv, d1.id()));
        assertOneWinner(answers);
        assertOneOutcome(retried, rv, FAILED + ">" + OUT);
        assertThat(dispatch.assignee(retried)).isEqualTo(answers.getFirst().statusCode() == 200 ? d2.username()
                : d1.username());

        String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long sv = review.version(returned);
        answers = race(() -> outcomes.returned(moderator, returned, sv), () -> outcomes.returned(admin, returned, sv));
        assertOneWinner(answers);
        assertOneOutcome(returned, sv, FAILED + ">" + RETURNED);
    }

    // IT-41-06: e, demotion first (two blockers: the Order row, then D1's user row)
    @Test
    void aDemotionRacedIntoTheOutcomeTransactionIsNotFound() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var before = outcomes.written(id);

        HttpResponse<String> answer;
        try (Connection orderBlocker = api.database().connect(); Connection userBlocker = api.database().connect();
             var executor = Executors.newSingleThreadExecutor()) {
            orderBlocker.setAutoCommit(false);
            userBlocker.setAutoCommit(false);
            lockOrder(orderBlocker, id);
            int orderPid = pid(orderBlocker);
            int userPid = pid(userBlocker);
            try {
                var pending = executor.submit(() -> outcomes.delivered(d1.session(), id, version));
                ConcurrentDiscountIT.awaitBlocked(api.database(), orderPid, 1);   // past authentication
                changeRoleUncommitted(userBlocker, d1.id(), "CUSTOMER");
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
        assertThat(outcomes.written(id)).as("nothing written").isEqualTo(before);
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
    }

    // IT-41-06: e, outcome first
    @Test
    void anOutcomeBeforeTheDemotionCommits() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var answers = beforeRoleChange(d1.id(), "CUSTOMER", () -> outcomes.failed(d1.session(), id, version, NOTE));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(answers.getFirst())).containsEntry("status", FAILED);
        assertThat(answers.getLast().statusCode()).as("then the demotion").isEqualTo(200);
        assertOneOutcome(id, version, OUT + ">" + FAILED);
    }

    // IT-41-06: f, ordered behind the Order row
    @Test
    void theFirstOutcomeMakesTheQueuedOneStale() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String failed = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long fv = review.version(failed);
        var answers = queuedBehindOrderLock(failed, () -> outcomes.returned(moderator, failed, fv),
                () -> outcomes.retry(admin, failed, fv, d2.id()));
        assertThat(answers.getFirst().statusCode()).as("returned first").isEqualTo(200);
        assertError(answers.getLast(), 409, "STALE_UPDATE");
        assertOneOutcome(failed, fv, FAILED + ">" + RETURNED);

        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long ov = review.version(out);
        answers = queuedBehindOrderLock(out, () -> outcomes.delivered(d1.session(), out, ov),
                () -> outcomes.failed(d1.session(), out, ov, NOTE));
        assertThat(answers.getFirst().statusCode()).as("delivered first").isEqualTo(200);
        assertError(answers.getLast(), 409, "STALE_UPDATE");
        assertOneOutcome(out, ov, OUT + ">" + DELIVERED);
    }

    // IT-41-06: g, staff failed against the re-promotion of the ineligible assignee (OD3)
    @Test
    void staffFailedAgainstTheAssigneesRepromotionHasOneOutcome() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String first = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        String second = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        dispatch.changeRole(admin, d1.id(), "CUSTOMER");

        // Promotion first: the assignee is eligible again when the lock is released, so the staff command is stale.
        long v1 = review.version(first);
        var before = outcomes.written(first);
        HttpResponse<String> answer;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            changeRoleUncommitted(blocker, d1.id(), "DELIVERY_PERSON");
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> outcomes.staffFailed(moderator, first, v1, NOTE));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                blocker.commit();
                answer = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(outcomes.written(first)).as("nothing written").isEqualTo(before);

        // Staff failed first: committed, then the promotion.
        dispatch.changeRole(admin, d1.id(), "CUSTOMER");
        long v2 = review.version(second);
        var answers = beforeRoleChange(d1.id(), "DELIVERY_PERSON",
                () -> outcomes.staffFailed(moderator, second, v2, NOTE));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", FAILED);
        assertThat(answers.getLast().statusCode()).isEqualTo(200);
        assertOneOutcome(second, v2, OUT + ">" + FAILED);
    }

    // IT-41-06: l, retry against the demotion of its target
    @Test
    void aRetryAgainstTheDemotionOfItsTargetHasOneOutcome() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String first = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long v1 = review.version(first);
        var before = outcomes.written(first);
        HttpResponse<String> answer;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            changeRoleUncommitted(blocker, d2.id(), "CUSTOMER");
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> outcomes.retry(moderator, first, v1, d2.id()));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                blocker.commit();
                answer = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(outcomes.written(first)).as("nothing written").isEqualTo(before);

        var d3 = dispatch.deliveryPerson();
        String second = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long v2 = review.version(second);
        var answers = beforeRoleChange(d3.id(), "CUSTOMER", () -> outcomes.retry(moderator, second, v2, d3.id()));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", OUT);
        assertThat(answers.getLast().statusCode()).isEqualTo(200);
        assertOneOutcome(second, v2, FAILED + ">" + OUT);
        assertThat(dispatch.assignee(second)).isEqualTo(d3.username());
    }

    /** The Order moved once from {@code version}: one new status row of {@code transition}, one outbox row per row. */
    private void assertOneOutcome(String orderId, long version, String transition) throws Exception {
        assertThat(review.version(orderId)).isEqualTo(version + 1);
        var events = outcomes.statusEvents(orderId);
        assertThat(events).filteredOn(event -> event.orderVersion() > version).singleElement()
                .satisfies(event -> assertThat(event.transition()).isEqualTo(transition));
        String to = transition.substring(transition.indexOf('>') + 1);
        String type = switch (to) {
            case DELIVERED -> "ORDER_DELIVERED";
            case FAILED -> "ORDER_DELIVERY_FAILED";
            case RETURNED -> "ORDER_RETURNED";
            default -> "ORDER_OUT_FOR_DELIVERY";
        };
        long expected = events.stream().filter(event -> event.to().equals(to)).count();
        assertThat(outcomes.events(orderId, type)).as(type).isEqualTo(expected);
    }

    /** A {@code FOR SHARE} blocker keeps the real role-change API waiting while {@code command} commits first. */
    private List<HttpResponse<String>> beforeRoleChange(UUID userId, String role,
                                                        Callable<HttpResponse<String>> command) throws Exception {
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.prepareStatement("SELECT id FROM users WHERE id = ? FOR SHARE")) {
                statement.setObject(1, userId);
                statement.execute();
            }
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> dispatch.roleChange(admin, userId, role));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                var answer = command.call();
                blocker.commit();
                return List.of(answer, pending.get(30, TimeUnit.SECONDS));
            } finally {
                blocker.rollback();
            }
        }
    }

    /** What {@code RoleAssignmentService.changeRole} does to the user's role, left uncommitted. */
    private static void changeRoleUncommitted(Connection blocker, UUID userId, String role) throws SQLException {
        try (var lock = blocker.prepareStatement("SELECT id FROM users WHERE id = ? FOR NO KEY UPDATE");
             var delete = blocker.prepareStatement("DELETE FROM user_roles WHERE user_id = ?");
             var insert = blocker.prepareStatement("INSERT INTO user_roles (user_id, role) VALUES (?, ?)")) {
            lock.setObject(1, userId);
            lock.execute();
            delete.setObject(1, userId);
            delete.executeUpdate();
            insert.setObject(1, userId);
            insert.setString(2, role);
            insert.executeUpdate();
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
