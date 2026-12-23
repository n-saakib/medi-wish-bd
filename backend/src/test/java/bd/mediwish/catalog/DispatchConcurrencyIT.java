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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_ORDERS;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Tickets 37 and 40 (IT-37-03, IT-37-06, IT-40-06; C8–C10, D6, D7, K8, K14, K15; AC2, AC3, AC6) on real PostgreSQL:
 * review and dispatch races, the demotion of the people involved, a lost connection, a failure at commit and a
 * restart. No test sleeps to order two requests: a direct-connection blocker holds a row and
 * {@link ConcurrentDiscountIT#awaitBlocked} fixes the order in which they wait for it (the Order row; for a demoted
 * person the user row). Exactly one winner per race, never {@code 403} or {@code 500}. Failing triggers are installed
 * only after the fixture Orders are built.
 */
@Tag("integration")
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

    // IT-37-03: a, b, f; g (D7: the + 1 rows can only be refused by the review state, read after the lock wait)
    @Test
    @Tag("concurrency")
    @DisplayName("IT-37-03 concurrent reviewers (@cross-08-37)")
    void theFirstReviewDecisionMakesTheQueuedOneStale() throws Exception {
        record Row(String first, String second, int ahead) {}
        for (var row : List.of(new Row("approve", "reject", 0), new Row("reject", "reject", 0),
                new Row("approve", "reject", 1), new Row("approve", "approve", 1))) {
            String id = review.flagged(null).id();
            long version = review.version(id);
            var answers = queuedBehindOrderLock(id, () -> command(row.first(), moderator, id, version, null),
                    () -> command(row.second(), admin, id, version + row.ahead(), null));
            assertThat(answers.getFirst().statusCode()).as("%s: the first", row).isEqualTo(200);
            assertStale(row.toString(), answers.getLast());
            boolean approved = row.first().equals("approve");
            assertOrder(row.toString(), id, version + 1, approved ? "PLACED" : "CANCELLED",
                    approved ? List.of() : List.of("PLACED>CANCELLED"),
                    approved ? List.of("ORDER_PLACED") : List.of("ORDER_PLACED", "ORDER_REJECTED"));
            assertDecision(row.toString(), id, approved ? "APPROVED" : "REJECTED");
        }
    }

    // IT-37-03: c, d (D6: both commands bump the version under the row lock); IT-37-01: h
    @Test
    @Tag("concurrency")
    @DisplayName("IT-37-03 a review and a confirm (@cross-34-37)")
    void aReviewAndAConfirmAtOneVersionHaveOneWinner() throws Exception {
        record Row(String first, String second, int again, String status, String decision, List<String> changes,
                   List<String> events) {}
        var confirmed = List.of("PLACED>CONFIRMED");
        var customer = notifications.customer(true).actor();   // with an email, so a confirmation writes its notice
        for (var row : List.of(
                new Row("approve", "confirm", 200, "CONFIRMED", "APPROVED", confirmed,
                        List.of("ORDER_CONFIRMED", "ORDER_PLACED")),
                new Row("confirm", "approve", 200, "CONFIRMED", "APPROVED", confirmed,
                        List.of("ORDER_CONFIRMED", "ORDER_PLACED")),
                new Row("reject", "confirm", 409, "CANCELLED", "REJECTED", List.of("PLACED>CANCELLED"),
                        List.of("ORDER_PLACED", "ORDER_REJECTED")),
                new Row("confirm", "reject", 200, "CANCELLED", "REJECTED",
                        List.of("PLACED>CONFIRMED", "CONFIRMED>CANCELLED"),
                        List.of("ORDER_CONFIRMED", "ORDER_PLACED", "ORDER_REJECTED")))) {
            String as = row.first() + " then " + row.second();
            String id = review.flagged(customer).id();
            long version = review.version(id);
            var answers = queuedBehindOrderLock(id, () -> command(row.first(), moderator, id, version, null),
                    () -> command(row.second(), admin, id, version, null));
            assertThat(answers.getFirst().statusCode()).as("%s: the first", as).isEqualTo(200);
            assertStale(as, answers.getLast());
            var again = command(row.second(), admin, id, review.version(id), null);
            assertThat(again.statusCode()).as("%s: the loser again at the new version", as).isEqualTo(row.again());
            if (row.again() == 409) assertError(again, 409, "STALE_UPDATE");
            assertOrder(as, id, version + (row.again() == 200 ? 2 : 1), row.status(), row.changes(), row.events());
            assertDecision(as, id, row.decision());
        }
    }

    // IT-40-06: a, b, f (@cross-08-40, @cross-37-40)
    @Test
    @Tag("concurrency")
    void readyAgainstAReviewOrAnotherReadyHasOneWinner() throws Exception {
        record Row(String first, String second, DispatchTestApi.Kind kind, String status, String reviewState,
                   List<String> changes, List<String> events) {}
        var ready = List.of("PLACED>CONFIRMED", "CONFIRMED>READY_FOR_DELIVERY");
        var plain = List.of("ORDER_PLACED");                  // a guest confirmation writes no notice
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var d3 = dispatch.deliveryPerson();
        for (var row : List.of(
                new Row("ready", "ready", PLAIN, READY, null, ready, plain),
                new Row("ready", "approve", FLAGGED, READY, "PENDING", ready, plain),
                new Row("approve", "ready", FLAGGED, "CONFIRMED", "APPROVED", List.of("PLACED>CONFIRMED"), plain),
                new Row("ready", "reject", FLAGGED, READY, "PENDING", ready, plain),
                new Row("reject", "ready", FLAGGED, "CANCELLED", "REJECTED",
                        List.of("PLACED>CONFIRMED", "CONFIRMED>CANCELLED"),
                        List.of("ORDER_PLACED", "ORDER_REJECTED")),
                new Row("assignment", "assignment", PLAIN, READY, null, ready, plain))) {
            String as = row.first() + " then " + row.second();
            boolean reassign = row.first().equals("assignment");
            String id = reassign ? dispatch.readyOrder(row.kind(), null, moderator, d1).id()
                    : dispatch.confirmed(row.kind(), null, moderator).id();
            long version = review.version(id);
            var answers = queuedBehindOrderLock(id, () -> command(row.first(), moderator, id, version, d2.id()),
                    () -> command(row.second(), admin, id, version, d3.id()));
            assertThat(answers.getFirst().statusCode()).as("%s: the first", as).isEqualTo(200);
            assertStale(as, answers.getLast());
            assertOrder(as, id, version + 1, row.status(), row.changes(), row.events());
            if (row.reviewState() != null) {
                assertThat(review.detail(moderator, id)).as(as).containsEntry("review", row.reviewState());
            }
            var assignees = reassign ? List.of(d1.username(), d2.username())
                    : row.first().equals("ready") ? List.of(d2.username()) : List.<String>of();
            assertThat(dispatch.assignmentRows(id)).as(as).extracting(DispatchTestApi.AssignmentRow::deliveryPerson)
                    .containsExactlyElementsOf(assignees);
        }
    }

    // IT-40-06: d, f
    @Test
    @Tag("concurrency")
    void pickupAndReassignmentFollowTheLockOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String first = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long fv = review.version(first);
        var answers = queuedBehindOrderLock(first, () -> dispatch.assignment(moderator, first, fv, d2.id()),
                () -> dispatch.pickup(d1.session(), first, fv));
        assertThat(answers.getFirst().statusCode()).as("reassign first").isEqualTo(200);
        assertError(answers.getLast(), 404, "NOT_FOUND");
        assertThat(review.detail(moderator, first)).containsEntry("status", READY);
        assertThat(dispatch.assignee(first)).isEqualTo(d2.username());

        String second = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long sv = review.version(second);
        answers = queuedBehindOrderLock(second, () -> dispatch.pickup(d1.session(), second, sv),
                () -> dispatch.assignment(moderator, second, sv, d2.id()));
        assertThat(answers.getFirst().statusCode()).as("pickup first").isEqualTo(200);
        assertStale("reassignment after the pickup", answers.getLast());
        assertThat(review.detail(moderator, second)).containsEntry("status", OUT);
        assertThat(dispatch.assignee(second)).isEqualTo(d1.username());
        assertThat(dispatch.assignmentRows(second)).hasSize(1);

        String twice = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long tv = review.version(twice);
        var secondSession = dispatch.signIn(d1);
        answers = queuedBehindOrderLock(twice, () -> dispatch.pickup(d1.session(), twice, tv),
                () -> dispatch.pickup(secondSession, twice, tv));
        assertThat(answers.getFirst().statusCode()).as("the first pickup").isEqualTo(200);
        assertStale("the second pickup", answers.getLast());
        assertThat(review.statusChanges(twice)).containsOnlyOnce("READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
        assertThat(dispatch.outForDeliveryEvents(twice)).isOne();
    }

    // IT-40-06: e (@cross-37-40)
    @Test
    @Tag("concurrency")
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

    // IT-40-06: c (@cross-08-40): the command behind the demotion of its target, then before it
    @ParameterizedTest
    @ValueSource(strings = {"ready", "assignment"})
    @Tag("concurrency")
    void readyAndAssignmentAgainstTheDemotionOfTheirTargetHaveOneOutcome(String command) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var behind = dispatch.deliveryPerson();
        String id = command.equals("ready") ? dispatch.confirmed(PLAIN, null, moderator).id()
                : dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var before = dispatch.written(id);
        HttpResponse<String> answer;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            demoteUncommitted(blocker, behind.id());
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> command(command, moderator, id, version, behind.id()));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                blocker.commit();
                answer = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertStale(command + " behind the demotion", answer);
        assertThat(dispatch.written(id)).as("nothing written").isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);

        var ahead = dispatch.deliveryPerson();
        String other = command.equals("ready") ? dispatch.confirmed(PLAIN, null, moderator).id()
                : dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long otherVersion = review.version(other);
        HttpResponse<String> demotion;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            shareUserRow(blocker, ahead.id());
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> dispatch.roleChange(admin, ahead.id(), "CUSTOMER"));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                answer = command(command, moderator, other, otherVersion, ahead.id());
                blocker.commit();
                demotion = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertThat(answer.statusCode()).as("%s commits first", command).isEqualTo(200);
        assertThat(demotion.statusCode()).as("then the demotion").isEqualTo(200);
        var shown = review.detail(moderator, other);
        assertThat(shown).containsEntry("status", READY);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", ahead.username())
                .containsEntry("eligible", false);
    }

    // IT-40-06: g (@cross-08-40): the demotion raced into the pickup transaction (two blockers), then behind it
    @Test
    @Tag("concurrency")
    void pickupAgainstTheDemotionOfTheAssigneeHasOneOutcome() throws Exception {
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

        var d2 = dispatch.deliveryPerson();
        String picked = dispatch.readyOrder(PLAIN, null, moderator, d2).id();
        long pickedVersion = review.version(picked);
        HttpResponse<String> demotion;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            shareUserRow(blocker, d2.id());
            int pid = pid(blocker);
            try {
                var pending = executor.submit(() -> dispatch.roleChange(admin, d2.id(), "CUSTOMER"));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid, 1);
                answer = dispatch.pickup(d2.session(), picked, pickedVersion);
                blocker.commit();
                demotion = pending.get(30, TimeUnit.SECONDS);
            } finally {
                blocker.rollback();
            }
        }
        assertThat(DispatchTestApi.deliveryItem(answer)).containsEntry("status", OUT);
        assertThat(demotion.statusCode()).isEqualTo(200);
        assertError(dispatch.deliveryOrders(d2.session(), "?status=" + OUT), 401, "AUTHENTICATION_REQUIRED");
        assertThat(review.detail(moderator, picked)).containsEntry("status", OUT);
    }

    // IT-40-06: h
    @Test
    @Tag("recovery")
    @DisplayName("IT-40-06 dispatch recovery")
    void aConnectionLostDuringThePickupLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = dispatch.readyOrder(PLAIN, null, moderator, d1);
        long version = review.version(order.id());
        var before = dispatch.written(order.id());
        String path = DELIVERY_ORDERS + "/" + order.id() + "/pickup";
        String body = encode(DispatchTestApi.pickupBody(version));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + d1.session().token(), "Content-Type",
                    "application/json");
            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                try (var statement = blocker.prepareStatement("SELECT id FROM orders WHERE id = ?::uuid FOR UPDATE")) {
                    statement.setString(1, order.id());
                    statement.execute();
                }
                int blockerPid = pid(blocker);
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
            assertOmits(lost, List.of(order.id(), order.tracking()));
            assertThat(dispatch.written(order.id())).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(DispatchTestApi.deliveryItem(recovered)).containsEntry("status", OUT);
        }
        assertThat(review.statusChanges(order.id())).containsOnlyOnce("READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
        assertThat(dispatch.outForDeliveryEvents(order.id())).isOne();
    }

    // IT-37-06: b (C9); IT-40-06: i; IT-40-09: no pickup without its notice (K15; @cross-26-37, @cross-26-40)
    @Test
    @Tag("recovery")
    @DisplayName("IT-37-06, IT-40-06, IT-40-09 failure at commit (@cross-26-37, @cross-26-40)")
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String approve = review.flagged(notifications.customer(true).actor()).id();
        String reject = review.flagged(notifications.customer(true).actor()).id();
        String rejectNotice = review.flagged(null).id();
        String ready = dispatch.confirmed(PLAIN, null, moderator).id();
        String reassign = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String pickup = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String pickupNotice = dispatch.readyOrder(PLAIN, null, moderator, d1).id();

        failThenRetry(approve, false, () -> command("approve", moderator, approve, review.version(approve), null),
                "PLACED", "order_reviews");
        for (var id : List.of(reject, rejectNotice)) {
            failThenRetry(id, id.equals(rejectNotice), () -> command("reject", moderator, id, review.version(id), null),
                    "CANCELLED", "order_reviews", "order_status_changes", "outbox_events");
            assertThat(review.statusChanges(id)).containsExactly("PLACED>CANCELLED");
            assertThat(review.outboxEvents(id)).containsOnlyOnce("ORDER_REJECTED");
        }
        failThenRetry(ready, false, () -> command("ready", moderator, ready, review.version(ready), d1.id()),
                READY, "order_status_changes", "order_assignments");
        failThenRetry(reassign, false, () -> command("assignment", moderator, reassign, review.version(reassign),
                d2.id()), READY, "order_assignments");
        for (var id : List.of(pickup, pickupNotice)) {
            failThenRetry(id, id.equals(pickupNotice), () -> dispatch.pickup(d1.session(), id, review.version(id)),
                    OUT, "order_status_changes", "outbox_events");
            assertThat(dispatch.dispatchedRevision(id)).isOne();
            assertThat(dispatch.outForDeliveryEvents(id)).isOne();
        }
    }

    // IT-37-06: c; IT-40-06: j; IT-40-09 (@cross-26-37, @cross-26-40): one restart, no command's notice sent before it
    @Test
    @Tag("recovery")
    @DisplayName("IT-37-06, IT-40-06, IT-40-09 restart (@cross-26-37, @cross-26-40)")
    void decisionsAssignmentsAndPendingNoticesSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var confirmed = review.plain(customer.actor());
        var ready = dispatch.readyOrder(APPROVED, null, moderator, d1).order();
        var rejected = review.flagged(null);
        var out = dispatch.readyOrder(PLAIN, null, moderator, d1).order();
        notifications.drain();                        // the placement and fixture notices go before the commands
        ControlledNotificationProviders.reset();
        assertThat(checkout.staffConfirm(moderator, confirmed.id(), Map.of("version", review.version(confirmed.id())))
                .statusCode()).isEqualTo(200);
        assertThat(command("reject", admin, rejected.id(), review.version(rejected.id()), null).statusCode())
                .isEqualTo(200);
        dispatch.pickedUp(d1, out.id());
        var ids = List.of(confirmed.id(), ready.id(), rejected.id(), out.id());
        var details = new ArrayList<Map<String, Object>>();
        var rows = new ArrayList<List<String>>();
        for (var id : ids) {
            details.add(review.detail(admin, id));
            rows.add(dispatch.written(id));           // the dispatched columns, reviews and assignments
        }
        var waiting = queue(checkout.staffQueue(admin, REVIEW_QUEUE));

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        for (int i = 0; i < ids.size(); i++) {
            assertThat(review.detail(staff, ids.get(i))).isEqualTo(details.get(i));
            assertThat(dispatch.written(ids.get(i))).isEqualTo(rows.get(i));
        }
        assertThat(queue(checkout.staffQueue(staff, REVIEW_QUEUE))).isEqualTo(waiting);
        var session = dispatch.signIn(d1);
        assertThat(dispatch.listed(session, READY)).containsExactly(ready.id());
        assertThat(dispatch.listed(session, OUT)).containsExactly(out.id());
        assertThat(review.dispatchEligible(staff, ready.id())).isTrue();
        assertThat(review.dispatchEligible(staff, rejected.id())).isFalse();
        assertThat(review.contentsRevision(ready.id())).isOne();
        assertThat(json(review.customerView(rejected))).containsEntry("status", "CANCELLED");
        assertThat(NotificationTestApi.deliveries(api.database(), rejected.tracking(), "ORDER_REJECTED"))
                .as("not fanned out before the restart").isEmpty();
        assertThat(ControlledNotificationProviders.calls()).isEmpty();

        notifications.runOnce(t0());
        notifications.runOnce(t0());
        assertSentOnce(confirmed.tracking(), "ORDER_CONFIRMED", "EMAIL", customer.email());
        assertThat(ControlledNotificationProviders.calls()).filteredOn(call -> call.channel().equals("EMAIL"))
                .singleElement().satisfies(call -> {
                    assertThat(call.subject())
                            .isEqualTo("Your Medi Wish order " + confirmed.tracking() + " is confirmed");
                    assertThat(call.text()).isEqualTo("Medi Wish: your order " + confirmed.tracking()
                            + " is confirmed and is being prepared for delivery.");
                });
        assertSentOnce(rejected.tracking(), "ORDER_REJECTED", "SMS", mobile(rejected.id()));
        assertSentOnce(out.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS", mobile(out.id()));
        assertThat(ControlledNotificationProviders.calls()).as("nothing else was waiting").hasSize(3);
        dispatch.pickedUp(new DispatchTestApi.Person(d1.account(), session), ready.id());
    }

    // ---- Helpers ----

    /** Sends one command; {@code target} is the DeliveryPerson of {@code ready} and {@code assignment}. */
    private HttpResponse<String> command(String name, CatalogTestApi.Actor actor, String id, long version, UUID target)
            throws Exception {
        return switch (name) {
            case "approve" -> review.approve(actor, id, version);
            case "reject" -> review.reject(actor, id, version, REASON);
            case "confirm" -> checkout.staffConfirm(actor, id, Map.of("version", version));
            case "ready" -> dispatch.ready(actor, id, version, target);
            case "assignment" -> dispatch.assignment(actor, id, version, target);
            default -> throw new IllegalArgumentException(name);
        };
    }

    private static void assertStale(String as, HttpResponse<String> answer) {
        assertThat(answer.statusCode()).as(as).isEqualTo(409);
        assertError(answer, 409, "STALE_UPDATE");
    }

    /** The Order's version, status, status rows and outbox event types, all exact. */
    private void assertOrder(String as, String id, long version, String status, List<String> changes,
                             List<String> events) throws Exception {
        assertThat(review.version(id)).as(as).isEqualTo(version);
        assertThat(review.detail(moderator, id)).as(as).containsEntry("status", status);
        assertThat(review.statusChanges(id)).as(as).containsExactlyElementsOf(changes);
        assertThat(review.outboxEvents(id)).as(as).containsExactlyElementsOf(events);
    }

    /** Exactly one review row of this decision, and the detail shows it. */
    private void assertDecision(String as, String id, String decision) throws Exception {
        assertThat(review.reviewRows(id)).as(as).singleElement()
                .extracting(ManualReviewTestApi.ReviewRow::decision).isEqualTo(decision);
        assertThat(review.detail(moderator, id)).as(as).containsEntry("review", decision);
    }

    /**
     * The command fails at commit (on the Order update, or on the outbox insert) and writes nothing; sent again it
     * answers {@code 200} and adds exactly one row to each of {@code tables}.
     */
    private void failThenRetry(String id, boolean outbox, Callable<HttpResponse<String>> command, String status,
                               String... tables) throws Exception {
        String as = status + (outbox ? " with a failing outbox insert" : " with a failing Order update");
        long version = review.version(id);
        var before = dispatch.written(id);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, id);
        try (var ignored = outbox ? notifications.withFailingTrigger("outbox_events")
                : notifications.withFailingUpdateTrigger("orders")) {
            var failed = command.call();
            assertThat(failed.statusCode()).as(as).isEqualTo(500);
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(id, tracking, REASON));
        }
        assertThat(dispatch.written(id)).as("%s: nothing written", as).isEqualTo(before);

        assertThat(command.call().statusCode()).as("%s: the retry succeeds", as).isEqualTo(200);
        assertThat(review.version(id)).as(as).isEqualTo(version + 1);
        assertThat(review.detail(moderator, id)).as(as).containsEntry("status", status);
        var after = dispatch.written(id);
        var kept = before.subList(1, before.size());          // the first entry is the Order row, which changes
        assertThat(after).as(as).containsAll(kept);
        assertThat(after.subList(1, after.size()).stream().filter(row -> !kept.contains(row))
                .map(row -> row.substring(0, row.indexOf('|')))).as(as).containsExactlyInAnyOrder(tables);
    }

    private void assertSentOnce(String tracking, String type, String channel, String recipient) throws SQLException {
        assertThat(NotificationTestApi.deliveries(api.database(), tracking, type)).as(type).singleElement()
                .satisfies(delivery -> {
                    assertThat(delivery.channel()).isEqualTo(channel);
                    assertThat(delivery.state()).isEqualTo("SENT");
                    assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).singleElement()
                            .satisfies(call -> {
                                assertThat(call.channel()).isEqualTo(channel);
                                assertThat(call.recipient()).isEqualTo(recipient);
                            });
                });
    }

    private String mobile(String orderId) throws SQLException {
        return api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class, orderId);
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
