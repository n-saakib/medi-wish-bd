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
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 delivery outcomes under concurrency and failure (AC3) on real PostgreSQL, never sleeping. Competing
 * commands are queued behind a direct-connection lock on the Order row, or on a user row (the uncommitted role change
 * first, or a {@code FOR SHARE} blocker keeping the real role-change API waiting), with two blockers for a demotion
 * raced into the outcome transaction: exactly one winner, the loser {@code 409} or {@code 404}, one status row and one
 * outbox row per accepted command. A failure at commit rolls the whole command back and the retry succeeds once; the
 * outcomes, pending notices and collections survive a restart and each notice is sent once.
 */
@Tag("integration")
@DisplayName("IT-41-06 outcome races and recovery (@cross-08-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeConcurrencyIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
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
        checkout = new CheckoutApi(api);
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

    // IT-41-06a, b, c, d, f: ordered behind the Order row
    @Test
    @Tag("concurrency")
    void theFirstOutcomeMakesTheQueuedOneStale() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var second = dispatch.signIn(d1);

        String mixed = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long mv = review.version(mixed);
        firstWins(mixed, mv, OUT + ">" + DELIVERED, () -> outcomes.delivered(d1.session(), mixed, mv),
                () -> outcomes.failed(second, mixed, mv, NOTE));

        String twice = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long tv = review.version(twice);
        firstWins(twice, tv, OUT + ">" + DELIVERED, () -> outcomes.delivered(d1.session(), twice, tv),
                () -> outcomes.delivered(second, twice, tv));

        String returnedFirst = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long fv = review.version(returnedFirst);
        firstWins(returnedFirst, fv, FAILED + ">" + RETURNED, () -> outcomes.returned(moderator, returnedFirst, fv),
                () -> outcomes.retry(admin, returnedFirst, fv, d2.id()));

        String retried = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long rv = review.version(retried);
        firstWins(retried, rv, FAILED + ">" + OUT, () -> outcomes.retry(moderator, retried, rv, d2.id()),
                () -> outcomes.retry(admin, retried, rv, d1.id()));
        assertThat(dispatch.assignee(retried)).isEqualTo(d2.username());

        String returnedTwice = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long sv = review.version(returnedTwice);
        firstWins(returnedTwice, sv, FAILED + ">" + RETURNED, () -> outcomes.returned(moderator, returnedTwice, sv),
                () -> outcomes.returned(admin, returnedTwice, sv));
    }

    // IT-41-06e: demotion first (two blockers: the Order row, then D1's user row), then the outcome first
    @Test
    @Tag("concurrency")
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

        var d2 = dispatch.deliveryPerson();
        String outcomeFirst = outcomes.outOrder(PLAIN, null, moderator, d2).id();
        long ov = review.version(outcomeFirst);
        var answers = beforeRoleChange(d2.id(), "CUSTOMER",
                () -> outcomes.failed(d2.session(), outcomeFirst, ov, NOTE));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(answers.getFirst())).as("outcome first")
                .containsEntry("status", FAILED);
        assertThat(answers.getLast().statusCode()).as("outcome first: then the demotion").isEqualTo(200);
        assertOneOutcome(outcomeFirst, ov, OUT + ">" + FAILED);
    }

    // IT-41-06: g, staff failed against the re-promotion of the ineligible assignee (OD3)
    @Test
    @Tag("concurrency")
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
    @Tag("concurrency")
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

    // IT-41-06i, IT-41-09 (a rolled-back command writes no notice): failure at commit
    @Test
    @Tag("recovery")
    void aFailureAtCommitRollsTheWholeOutcomeBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        // The trigger on orders fails the whole transaction; the one on outbox_events also catches a notice written
        // after the commit.
        for (String table : List.of("orders", "outbox_events")) {
            String delivered = outcomes.outOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(delivered, table, "ORDER_DELIVERED",
                    () -> outcomes.delivered(d1.session(), delivered, review.version(delivered)));
            assertThat(review.detail(moderator, delivered)).containsEntry("status", DELIVERED);

            String failed = outcomes.outOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(failed, table, "ORDER_DELIVERY_FAILED",
                    () -> outcomes.failed(d1.session(), failed, review.version(failed), NOTE));
            assertThat(outcomes.statusNotes(failed)).containsExactly(NOTE);

            var closing = dispatch.deliveryPerson();
            String staffFailed = outcomes.outOrder(PLAIN, null, moderator, closing).id();
            dispatch.accountState(closing.id(), "CLOSURE_REQUESTED");
            failThenRetry(staffFailed, table, "ORDER_DELIVERY_FAILED",
                    () -> outcomes.staffFailed(moderator, staffFailed, review.version(staffFailed), NOTE));
            assertThat(outcomes.statusNotes(staffFailed)).containsExactly(NOTE);

            String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(returned, table, "ORDER_RETURNED",
                    () -> outcomes.returned(moderator, returned, review.version(returned)));
            assertThat(review.detail(moderator, returned)).containsEntry("status", RETURNED);

            String retried = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
            int assignments = dispatch.assignmentRows(retried).size();
            failThenRetry(retried, table, "ORDER_OUT_FOR_DELIVERY",
                    () -> outcomes.retry(moderator, retried, review.version(retried), d2.id()));
            assertThat(dispatch.assignee(retried)).isEqualTo(d2.username());
            assertThat(dispatch.assignmentRows(retried)).hasSize(assignments + 1);
        }
        // A retry also writes the next assignment row.
        String reassigned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        failThenRetry(reassigned, "order_assignments", "ORDER_OUT_FOR_DELIVERY",
                () -> outcomes.retry(moderator, reassigned, review.version(reassigned), d2.id()));
    }

    // IT-41-06k, IT-42-06i: restart, with a recorded and a voided collection
    @Test
    @Tag("recovery")
    void outcomesAndTheirPendingNoticesSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var delivered = outcomes.outOrder(PLAIN, null, moderator, d1);
        var failed = outcomes.outOrder(PLAIN, null, moderator, d1);
        var returned = outcomes.failedOrder(PLAIN, null, moderator, d1);
        String recorded = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        String voided = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        assertThat(collections.voidCollection(admin, voided, review.version(voided), REASON).statusCode())
                .isEqualTo(200);
        notifications.drain();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        outcomes.markFailed(d1, failed.id(), NOTE);
        StaffOrderIT.detail(outcomes.returned(moderator, returned.id(), review.version(returned.id())));
        var orders = List.of(delivered, failed, returned);
        var details = new ArrayList<Map<String, Object>>();
        var rows = new ArrayList<Object>();
        for (var order : orders) {
            details.add(review.detail(moderator, order.id()));
            rows.add(List.of(outcomes.statusEvents(order.id()), outcomes.dispatchedSnapshot(order.id()),
                    outcomes.written(order.id())));
        }

        var collected = List.of(recorded, voided);
        var shown = new ArrayList<Map<String, Object>>();
        var cash = new ArrayList<Object>();
        for (String id : collected) {
            shown.add(collections.detail(moderator, id));
            cash.add(List.of(collections.collectionRows(id), review.version(id)));
        }
        var total = collections.collectionTotal();

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        for (int i = 0; i < collected.size(); i++) {
            String id = collected.get(i);
            assertThat(collections.detail(staff, id)).isEqualTo(shown.get(i));
            assertThat(List.of(collections.collectionRows(id), review.version(id))).isEqualTo(cash.get(i));
        }
        assertThat(collections.collectionTotal()).as("nothing recorded again").isEqualTo(total);
        for (int i = 0; i < orders.size(); i++) {
            String id = orders.get(i).id();
            assertThat(review.detail(staff, id)).isEqualTo(details.get(i));
            assertThat(List.of(outcomes.statusEvents(id), outcomes.dispatchedSnapshot(id), outcomes.written(id)))
                    .isEqualTo(rows.get(i));
        }
        assertThat(outcomes.statusNotes(failed.id())).containsExactly(NOTE);
        notifications.runOnce(t0());
        var types = List.of("ORDER_DELIVERED", "ORDER_DELIVERY_FAILED", "ORDER_RETURNED");
        var sent = new ArrayList<NotificationTestApi.Delivery>();
        for (int i = 0; i < orders.size(); i++) {
            var delivery = notifications.delivery(orders.get(i).tracking(), types.get(i), "SMS");
            assertThat(delivery.state()).as(types.get(i)).isEqualTo("SENT");
            sent.add(delivery);
        }
        notifications.runOnce(t0());
        for (var delivery : sent) {
            assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("once").hasSize(1);
        }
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

    /** {@code first} queued before {@code second}: only {@code first} is accepted and writes one outcome. */
    private void firstWins(String orderId, long version, String transition, Callable<HttpResponse<String>> first,
                           Callable<HttpResponse<String>> second) throws Exception {
        var answers = queuedBehindOrderLock(orderId, first, second);
        assertThat(answers.getFirst().statusCode()).as("%s: first", transition).isEqualTo(200);
        assertError(answers.getLast(), 409, "STALE_UPDATE");
        assertOneOutcome(orderId, version, transition);
    }

    /**
     * The command fails at commit with a trigger on {@code table} and writes nothing, then succeeds once with one status
     * row and one {@code eventType} outbox row.
     */
    private void failThenRetry(String orderId, String table, String eventType, Callable<HttpResponse<String>> command)
            throws Exception {
        String label = table + " " + eventType;
        long version = review.version(orderId);
        var before = outcomes.written(orderId);
        int statusRows = outcomes.statusEvents(orderId).size();
        long events = outcomes.events(orderId, eventType);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, orderId);
        try (var ignored = "orders".equals(table) ? notifications.withFailingUpdateTrigger(table)
                : notifications.withFailingTrigger(table)) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking, NOTE));
        }
        assertThat(outcomes.written(orderId)).as("%s: nothing written", label).isEqualTo(before);
        assertThat(review.version(orderId)).isEqualTo(version);
        assertThat(command.call().statusCode()).as("%s: the retry succeeds", label).isEqualTo(200);
        assertThat(review.version(orderId)).isEqualTo(version + 1);
        assertThat(outcomes.statusEvents(orderId)).as("%s: one status row", label).hasSize(statusRows + 1).last()
                .satisfies(event -> assertThat(event.orderVersion()).isEqualTo(version + 1));
        assertThat(outcomes.events(orderId, eventType)).as("%s: one outbox row", label).isEqualTo(events + 1);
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
}
