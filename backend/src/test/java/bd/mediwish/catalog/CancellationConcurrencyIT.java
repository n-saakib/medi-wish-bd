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

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.NONE;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.CancellationTestApi.SUPPORT;
import static bd.mediwish.catalog.CancellationTestApi.pid;
import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 IT-38-06 (AC2, AC5; K8, K12, K13) on real PostgreSQL. Races never sleep: they are released by a
 * {@link CyclicBarrier} or pinned with a blocker on a separate JDBC connection and the package-private
 * {@code ConcurrentDiscountIT.awaitBlocked(db, gatePid, n)}. Each race has exactly one winner; the loser answers
 * {@code 409} or {@code 404}, never {@code 403} or {@code 500}; one status row and one outbox row per accepted command.
 * Recovery rows (h–k) lose the connection, fail at commit, replay a committed command and restart the application.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-38-06 cancellation races and recovery (@cross-08-38, @cross-37-38, @cross-40-38)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationConcurrencyIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CancellationTestApi cancels;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        cancels = new CancellationTestApi(new DeliveryOutcomeTestApi(dispatch));
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void reset() throws Exception {
        ControlledNotificationProviders.reset();
        cancels.resetCutoff();
    }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-38-06: a change first (I1, K13, D6)
    @Test
    void aCutoffNarrowedBeforeTheCancelReadsTheSettingRefusesIt() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = dispatch.confirmed(PLAIN, k, moderator);
        var before = cancels.written(order.id());
        HttpResponse<String> answer;
        try (Connection holder = cancels.holdSettings(CONFIRMED); var executor = Executors.newSingleThreadExecutor()) {
            try {
                var pending = executor.submit(() -> cancels.customerCancel(k, order.id()));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid(holder), 1);
                holder.commit();
                answer = pending.get(30, TimeUnit.SECONDS);
            } finally {
                holder.rollback();
            }
        }
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(cancels.written(order.id())).isEqualTo(before);
        assertThat(cancels.optionShown(order)).isEqualTo(SUPPORT);
        assertThat(cancels.staffView(moderator, order.id())).containsEntry("status", CONFIRMED);
    }

    // IT-38-06: a cancel first (I1, K13, D6): the PUT waits on the cancel's FOR SHARE until it commits
    @Test
    void aCancelHoldingTheSettingReadCommitsBeforeTheCutoffChange() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = dispatch.confirmed(PLAIN, k, moderator);
        long key = 38_060_001L;
        HttpResponse<String> cancel;
        HttpResponse<String> change;
        try (var ignored = cancels.holdCancelCommit(order.id(), key);
             Connection gate = cancels.advisoryGate(key);
             var executor = Executors.newFixedThreadPool(2)) {
            try {
                var cancelling = executor.submit(() -> cancels.customerCancel(k, order.id()));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid(gate), 1);
                var changing = executor.submit(() -> cancels.cutoffWrite(admin, Map.of("cutoff", CONFIRMED)));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid(gate), 2);
                gate.rollback();
                cancel = cancelling.get(30, TimeUnit.SECONDS);
                change = changing.get(30, TimeUnit.SECONDS);
            } finally {
                gate.rollback();
            }
        }
        assertThat(CancellationTestApi.accountDetail(cancel)).containsEntry("status", CANCELLED);
        assertThat(CancellationTestApi.setting(change)).containsEntry("cutoff", CONFIRMED);
        assertThat(cancels.cutoffAudit()).hasSize(1);
        assertThat(cancels.cancellationRow(order.id()).at()).isBefore(cancels.cutoffAudit().getFirst().at());
        assertThat(cancels.storedStatus(order.id())).isEqualTo(CANCELLED);
        assertThat(cancels.optionShown(order)).isEqualTo(NONE);
        assertThat(cancels.cancelEvents(order.id())).isOne();
    }

    // IT-38-06: b staff cancel x pickup (K12, D15)
    @Test
    void staffCancelAndPickupHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String raced = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        var answers = race(() -> cancels.staffCancel(moderator, raced, review.version(raced), REASON),
                () -> dispatch.pickup(d1.session(), raced, review.version(raced)));
        assertCancelVersusPickup(raced, answers);

        String cancelFirst = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long cv = review.version(cancelFirst);
        assertCancelVersusPickup(cancelFirst, forced(cancelFirst,
                () -> cancels.staffCancel(moderator, cancelFirst, cv, REASON),
                () -> dispatch.pickup(d1.session(), cancelFirst, cv)));
        assertThat(cancels.storedStatus(cancelFirst)).isEqualTo(CANCELLED);

        // Single cause: the staff cancel carries the post-pickup version, so its 409 is the Out status alone.
        String pickupFirst = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long pv = review.version(pickupFirst);
        assertCancelVersusPickup(pickupFirst, forced(pickupFirst,
                () -> dispatch.pickup(d1.session(), pickupFirst, pv),
                () -> cancels.staffCancel(moderator, pickupFirst, pv + 1, REASON)).reversed());
        assertThat(cancels.storedStatus(pickupFirst)).isEqualTo(OUT);
        assertThat(review.version(pickupFirst)).as("the cancel was sent at the current version").isEqualTo(pv + 1);
    }

    // IT-38-06: c customer cancel x pickup under cutoff OUT_FOR_DELIVERY
    @Test
    void customerCancelAndPickupHaveOneWinner() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        try {
            cancels.setCutoff(admin, OUT);
            String raced = dispatch.readyOrder(PLAIN, k, moderator, d1).id();
            assertCancelVersusPickup(raced, race(() -> cancels.customerCancel(k, raced),
                    () -> dispatch.pickup(d1.session(), raced, review.version(raced))));

            String cancelFirst = dispatch.readyOrder(PLAIN, k, moderator, d1).id();
            long cv = review.version(cancelFirst);
            assertCancelVersusPickup(cancelFirst, forced(cancelFirst, () -> cancels.customerCancel(k, cancelFirst),
                    () -> dispatch.pickup(d1.session(), cancelFirst, cv)));
            assertThat(cancels.storedStatus(cancelFirst)).isEqualTo(CANCELLED);

            String pickupFirst = dispatch.readyOrder(PLAIN, k, moderator, d1).id();
            long pv = review.version(pickupFirst);
            assertCancelVersusPickup(pickupFirst, forced(pickupFirst,
                    () -> dispatch.pickup(d1.session(), pickupFirst, pv),
                    () -> cancels.customerCancel(k, pickupFirst)).reversed());
            assertThat(cancels.storedStatus(pickupFirst)).isEqualTo(OUT);
        } finally {
            cancels.restoreDefault(admin);
        }
    }

    // IT-38-06: d duplicates
    @Test
    void duplicateCancelsHaveOneWinner() throws Exception {
        var k = dispatch.person("CUSTOMER");
        var second = dispatch.signIn(k);
        var account = review.plain(k.session());
        assertOneCancel(account.id(), forced(account.id(), () -> cancels.customerCancel(k.session(), account.id()),
                () -> cancels.customerCancel(second, account.id())));

        var guest = review.plain(null);
        String one = cancels.open(guest);
        String two = cancels.open(guest);
        assertOneCancel(guest.id(), forced(guest.id(), () -> cancels.guestCancel(one),
                () -> cancels.guestCancel(two)));

        String staff = review.plain(null).id();
        long version = review.version(staff);
        assertOneCancel(staff, forced(staff, () -> cancels.staffCancel(moderator, staff, version, REASON),
                () -> cancels.staffCancel(admin, staff, version, REASON)));
    }

    // IT-38-06: e customer cancel x staff cancel, x ready, x reject; reassignment (section 7)
    @Test
    void customerCancelAgainstOtherStaffCommandsHasOneWinner() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();

        String both = review.plain(k).id();
        var bothAnswers = forced(both, () -> cancels.customerCancel(k, both),
                () -> cancels.staffCancel(moderator, both, review.version(both), REASON));
        assertOneCancel(both, bothAnswers);
        assertThat(bothAnswers.getFirst().statusCode()).as("the customer queued first and won").isEqualTo(200);
        assertThat(cancels.cancellationRow(both).byCustomer()).isTrue();
        String staffFirst = review.plain(k).id();
        cancels.staffCancelled(moderator, staffFirst);
        assertError(cancels.customerCancel(k, staffFirst), 409, "STALE_UPDATE");
        assertThat(cancels.cancellationRow(staffFirst).byCustomer()).isFalse();

        // ready first -> the customer cancel is past the default cutoff
        String readyFirst = dispatch.confirmed(PLAIN, k, moderator).id();
        long rv = review.version(readyFirst);
        var readyAnswers = forced(readyFirst, () -> dispatch.ready(moderator, readyFirst, rv, d1.id()),
                () -> cancels.customerCancel(k, readyFirst));
        assertThat(readyAnswers.getFirst().statusCode()).isEqualTo(200);
        assertError(readyAnswers.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(readyFirst)).isEqualTo(READY);
        String cancelBeforeReady = dispatch.confirmed(PLAIN, k, moderator).id();
        long cbr = review.version(cancelBeforeReady);
        var cancelAnswers = forced(cancelBeforeReady, () -> cancels.customerCancel(k, cancelBeforeReady),
                () -> dispatch.ready(moderator, cancelBeforeReady, cbr, d1.id()));
        assertThat(cancelAnswers.getFirst().statusCode()).isEqualTo(200);
        assertError(cancelAnswers.get(1), 409, "STALE_UPDATE");

        // Ticket 37 reject (@cross-37-38)
        var flagged = review.flagged(k);
        long fv = review.version(flagged.id());
        var rejectAnswers = forced(flagged.id(), () -> review.reject(moderator, flagged.id(), fv,
                "Synthetic rejection reason."), () -> cancels.customerCancel(k, flagged.id()));
        assertThat(rejectAnswers.getFirst().statusCode()).isEqualTo(200);
        assertError(rejectAnswers.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.cancelEvents(flagged.id())).isZero();
        var cancelFlagged = review.flagged(k);
        long cfv = review.version(cancelFlagged.id());
        var cancelThenReject = forced(cancelFlagged.id(), () -> cancels.customerCancel(k, cancelFlagged.id()),
                () -> review.reject(moderator, cancelFlagged.id(), cfv, "Synthetic rejection reason."));
        assertThat(cancelThenReject.getFirst().statusCode()).isEqualTo(200);
        assertError(cancelThenReject.get(1), 409, "STALE_UPDATE");
        assertThat(review.outboxEvents(cancelFlagged.id())).doesNotContain("ORDER_REJECTED");

        // Reassignment carries no customer version (section 7)
        try {
            cancels.setCutoff(admin, OUT);
            String reassigned = dispatch.readyOrder(PLAIN, k, moderator, d1).id();
            assertThat(dispatch.assignment(moderator, reassigned, review.version(reassigned), d2.id()).statusCode())
                    .isEqualTo(200);
            assertThat(CancellationTestApi.accountDetail(cancels.customerCancel(k, reassigned)))
                    .containsEntry("status", CANCELLED);
            String cancelThenReassign = dispatch.readyOrder(PLAIN, k, moderator, d1).id();
            long crv = review.version(cancelThenReassign);
            CancellationTestApi.accountDetail(cancels.customerCancel(k, cancelThenReassign));
            assertError(dispatch.assignment(moderator, cancelThenReassign, crv, d2.id()), 409, "STALE_UPDATE");
            assertThat(dispatch.assignee(cancelThenReassign)).isEqualTo(d1.username());
        } finally {
            cancels.restoreDefault(admin);
        }
    }

    // IT-38-06: f demotion of M, two sequential cases (@cross-08-38)
    @Test
    void aDemotedModeratorCannotCancelAndAnEarlierCancelStaysCommitted() throws Exception {
        var m2 = dispatch.person("MODERATOR");
        String refused = review.plain(null).id();
        String kept = review.plain(null).id();
        cancels.staffCancelled(m2.session(), kept);
        var before = cancels.written(refused);
        dispatch.changeRole(admin, m2.id(), "CUSTOMER");
        assertError(cancels.staffCancel(m2.session(), refused, review.version(refused), REASON), 401,
                "AUTHENTICATION_REQUIRED");
        assertThat(cancels.written(refused)).isEqualTo(before);
        assertThat(cancels.storedStatus(kept)).isEqualTo(CANCELLED);
        assertThat(cancels.cancellationRow(kept).actor()).isEqualTo(m2.username());
    }

    // IT-38-06: g two Admins change the cutoff at once
    @Test
    void twoAdminsChangingTheCutoffAtOnceChainTheirAuditRows() throws Exception {
        var a2 = dispatch.person("ADMIN").session();
        List<HttpResponse<String>> answers;
        try (Connection holder = cancels.holdSettings(null); var executor = Executors.newFixedThreadPool(2)) {
            try {
                var one = executor.submit(() -> cancels.cutoffWrite(admin, Map.of("cutoff", CONFIRMED)));
                var two = executor.submit(() -> cancels.cutoffWrite(a2, Map.of("cutoff", OUT)));
                ConcurrentDiscountIT.awaitBlocked(api.database(), pid(holder), 2);
                holder.rollback();
                answers = List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
            } finally {
                holder.rollback();
            }
        }
        assertThat(answers).extracting(HttpResponse::statusCode).containsOnly(200);
        var audit = cancels.cutoffAudit();
        assertThat(audit).hasSize(2);
        var first = audit.get(1);
        var last = audit.getFirst();
        assertThat(first.oldCutoff()).isEqualTo(DEFAULT_CUTOFF);
        assertThat(last.oldCutoff()).as("chained").isEqualTo(first.newCutoff());
        assertThat(cancels.storedCutoff()).isEqualTo(last.newCutoff());
        cancels.restoreDefault(admin);
    }

    // IT-38-06: h lost connection during the cancel's lock wait
    @Test
    @Tag("recovery")
    void aConnectionLostDuringTheCancelLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = review.plain(k);
        var before = cancels.written(order.id());
        String path = ACCOUNT_ORDERS + "/" + order.id() + "/cancel";
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + k.token(), "Content-Type", "application/json");
            HttpResponse<String> lost;
            try (Connection holder = cancels.holdOrder(order.id()); var executor = Executors.newSingleThreadExecutor()) {
                var pending = executor.submit(() -> proxied.send("POST", path, headers, "{}"));
                try {
                    ConcurrentDiscountIT.awaitBlocked(api.database(), pid(holder), 1);
                    proxy.disconnect();
                } finally {
                    holder.rollback();
                }
                lost = pending.get(30, TimeUnit.SECONDS);
            } finally {
                proxy.reconnect();
            }
            assertError(lost, 500, "INTERNAL_ERROR");
            assertOmits(lost, List.of(order.id(), order.tracking()));
            assertThat(cancels.written(order.id())).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, "{}");
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(CancellationTestApi.accountDetail(recovered)).containsEntry("status", CANCELLED);
        }
        assertThat(cancels.cancellationRow(order.id()).byCustomer()).isTrue();
        assertThat(cancels.cancelEvents(order.id())).isOne();
    }

    // IT-38-06: i a failure at commit rolls the whole command back
    @Test
    @Tag("recovery")
    void aFailureAtCommitRollsTheCancelOrTheCutoffChangeBack() throws Exception {
        var k = api.actor("CUSTOMER");
        for (String table : List.of("order_status_changes", "outbox_events")) {
            var order = review.plain(k);
            long version = review.version(order.id());
            var before = cancels.written(order.id());
            // Placed before the trigger: placement itself writes order_status_changes and ORDER_PLACED.
            String staff = review.plain(null).id();
            var staffBefore = cancels.written(staff);
            try (var ignored = notifications.withFailingTrigger(table)) {
                var failed = cancels.customerCancel(k, order.id());
                assertError(failed, 500, "INTERNAL_ERROR");
                assertOmits(failed, List.of(order.id(), order.tracking()));
                assertError(cancels.staffCancel(moderator, staff, review.version(staff), REASON), 500,
                        "INTERNAL_ERROR");
                assertThat(cancels.written(staff)).isEqualTo(staffBefore);
            }
            assertThat(cancels.written(order.id())).as("%s: nothing written", table).isEqualTo(before);
            assertThat(review.version(order.id())).isEqualTo(version);
            assertThat(cancels.storedStatus(order.id())).isEqualTo(PLACED);
            cancels.cancelledOrder(null, order);
            assertThat(cancels.cancelEvents(order.id())).isOne();
        }
        try (var ignored = notifications.withFailingTrigger("cancellation_cutoff_changes")) {
            assertError(cancels.cutoffWrite(admin, Map.of("cutoff", CONFIRMED)), 500, "INTERNAL_ERROR");
        }
        assertThat(cancels.storedCutoff()).isEqualTo(DEFAULT_CUTOFF);
        assertThat(cancels.cutoffAudit()).isEmpty();
        cancels.setCutoff(admin, CONFIRMED);
        assertThat(cancels.cutoffAudit()).hasSize(1);
        cancels.restoreDefault(admin);
    }

    // IT-38-06: j lost response: the replayed command is refused
    @Test
    @Tag("recovery")
    void aReplayedCommittedCancelIsRefusedAndWritesNothing() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = review.plain(k);
        CancellationTestApi.accountDetail(cancels.customerCancel(k, order.id()));
        var after = cancels.written(order.id());
        assertError(cancels.customerCancel(k, order.id()), 409, "STALE_UPDATE");
        assertThat(cancels.written(order.id())).isEqualTo(after);

        var guest = review.plain(null);
        String cookie = cancels.open(guest);
        CancellationTestApi.tracked(cancels.guestCancel(cookie));
        assertError(cancels.guestCancel(cookie), 409, "STALE_UPDATE");

        String staff = review.plain(null).id();
        long version = review.version(staff);
        CancellationTestApi.staffDetail(cancels.staffCancel(moderator, staff, version, REASON));
        var staffAfter = cancels.written(staff);
        assertError(cancels.staffCancel(moderator, staff, version, REASON), 409, "STALE_UPDATE");
        assertThat(cancels.written(staff)).isEqualTo(staffAfter);
        for (String id : List.of(order.id(), guest.id(), staff)) {
            cancels.cancellationRow(id);
            assertThat(cancels.cancelEvents(id)).isOne();
        }
    }

    // IT-38-06: k restart after each command
    @Test
    @Tag("recovery")
    void cancellationsTheCutoffAndPendingNoticesSurviveARestart() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = review.plain(k);
        String staff = review.plain(null).id();
        notifications.drain();
        ControlledNotificationProviders.reset();

        cancels.cancelledOrder(null, order);
        api.restart(TODAY);
        assertThat(cancels.storedStatus(order.id())).isEqualTo(CANCELLED);

        var m = api.actor("MODERATOR");
        cancels.staffCancelled(m, staff);
        api.restart(TODAY);
        assertThat(cancels.cancellationRow(staff).note()).isEqualTo(REASON);

        var a = checkout.admin();
        cancels.setCutoff(a, CONFIRMED);
        var audit = cancels.cutoffAudit();
        api.restart(TODAY);
        assertThat(cancels.storedCutoff()).isEqualTo(CONFIRMED);
        assertThat(cancels.cutoffAudit()).isEqualTo(audit);

        assertThat(cancels.cancelEvents(order.id())).isOne();
        assertThat(cancels.cancelEvents(staff)).isOne();
        notifications.runOnce(t0());
        notifications.runOnce(t0());
        for (String tracking : List.of(order.tracking(), api.database().single(
                "SELECT tracking_number FROM orders WHERE id = ?::uuid", String.class, staff))) {
            var sms = notifications.delivery(tracking, "ORDER_CANCELLED", "SMS");
            assertThat(sms.state()).isEqualTo("SENT");
            assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).as("sent once").hasSize(1);
        }
        cancels.restoreDefault(checkout.admin());
    }

    /** One cancel winner: the other answers {@code 409}; one status row and one outbox row. */
    private void assertOneCancel(String orderId, List<HttpResponse<String>> answers) throws Exception {
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        assertError(answers.stream().filter(answer -> answer.statusCode() == 409).findFirst().orElseThrow(), 409,
                "STALE_UPDATE");
        cancels.cancellationRow(orderId);
        assertThat(cancels.cancelEvents(orderId)).isOne();
    }

    /**
     * {@code answers} = [cancel, pickup]: cancel wins and pickup answers {@code 404}, or pickup wins and the cancel
     * answers {@code 409} with no status row for the loser.
     */
    private void assertCancelVersusPickup(String orderId, List<HttpResponse<String>> answers) throws Exception {
        var cancel = answers.getFirst();
        var pickup = answers.get(1);
        if (cancel.statusCode() == 200) {
            assertError(pickup, 404, "NOT_FOUND");
            assertThat(cancels.storedStatus(orderId)).isEqualTo(CANCELLED);
            assertThat(cancels.cancelEvents(orderId)).isOne();
        } else {
            assertError(cancel, 409, "STALE_UPDATE");
            assertThat(pickup.statusCode()).isEqualTo(200);
            assertThat(cancels.storedStatus(orderId)).isEqualTo(OUT);
            assertThat(review.statusChanges(orderId)).noneMatch(change -> change.endsWith(">" + CANCELLED));
            assertThat(cancels.cancelEvents(orderId)).isZero();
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
    private List<HttpResponse<String>> forced(String orderId, Callable<HttpResponse<String>> first,
                                              Callable<HttpResponse<String>> second) throws Exception {
        try (Connection blocker = cancels.holdOrder(orderId); var executor = Executors.newFixedThreadPool(2)) {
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
