package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.function.Executable;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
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
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Ticket 38 IT-38-06 (AC2, AC5; K8, K12, K13) on real PostgreSQL. Races never sleep: they are queued behind a blocker
 * on a separate JDBC connection with the package-private {@code ConcurrentDiscountIT.awaitBlocked(db, gatePid, n)}.
 * Each race has exactly one winner; the loser answers {@code 409} or {@code 404}, never {@code 403} or {@code 500};
 * one status row and one outbox row per accepted command. Recovery rows fail at commit and restart the application.
 * The lost connection of the slice is {@code OrderRevisionConcurrencyIT}'s; a demotion ending sessions is
 * {@code StaffRoleIT}'s.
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

    // IT-38-06: b staff cancel x pickup (K12, D15) and c customer cancel x pickup under cutoff OUT_FOR_DELIVERY, each
    // in both orders. Every row is queued behind the Order lock, so the first command wins.
    @Test
    void staffCancelAndPickupHaveOneWinner() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var rows = new ArrayList<Executable>();
        for (boolean byCustomer : new boolean[] {false, true}) {
            for (boolean cancelFirst : new boolean[] {true, false}) {
                rows.add(() -> {
                    String row = (byCustomer ? "customer" : "staff") + " cancel, "
                            + (cancelFirst ? "cancel first" : "pickup first");
                    if (byCustomer) cancels.setCutoff(admin, OUT);
                    String id = dispatch.readyOrder(PLAIN, byCustomer ? k : null, moderator, d1).id();
                    long version = review.version(id);
                    int statusRows = review.statusChanges(id).size();
                    int outbox = review.outboxEvents(id).size();
                    // Single cause: queued second, the staff cancel carries the post-pickup version, so its 409 is
                    // the Out status alone.
                    Callable<HttpResponse<String>> cancel = byCustomer ? () -> cancels.customerCancel(k, id)
                            : () -> cancels.staffCancel(moderator, id, cancelFirst ? version : version + 1, REASON);
                    Callable<HttpResponse<String>> pickup = () -> dispatch.pickup(d1.session(), id, version);
                    var answers = cancelFirst ? forced(id, cancel, pickup) : forced(id, pickup, cancel).reversed();
                    assertThat(answers.get(cancelFirst ? 0 : 1).statusCode()).as(row + ": first wins").isEqualTo(200);
                    assertCancelVersusPickup(id, answers);
                    assertThat(review.statusChanges(id)).as(row).hasSize(statusRows + 1);
                    assertThat(review.outboxEvents(id)).as(row).hasSize(outbox + 1);
                    assertThat(review.version(id)).as(row).isEqualTo(version + 1);
                });
            }
        }
        assertAll(rows);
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

    // IT-38-06: e customer cancel x staff cancel, x ready, x reject, each in both orders; reassignment (section 7)
    @Test
    void customerCancelAgainstOtherStaffCommandsHasOneWinner() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();

        for (boolean customerFirst : new boolean[] {true, false}) {
            String id = review.plain(k).id();
            var answers = bothOrders(id, customerFirst, () -> cancels.customerCancel(k, id),
                    () -> cancels.staffCancel(moderator, id, review.version(id), REASON));
            assertOneCancel(id, answers);
            assertThat(cancels.cancellationRow(id).byCustomer()).as("staff cancel, customer first %s", customerFirst)
                    .isEqualTo(customerFirst);
        }

        // Ready: past the default cutoff the customer cancel loses to it.
        for (boolean customerFirst : new boolean[] {true, false}) {
            String id = dispatch.confirmed(PLAIN, k, moderator).id();
            long version = review.version(id);
            var answers = bothOrders(id, customerFirst, () -> cancels.customerCancel(k, id),
                    () -> dispatch.ready(moderator, id, version, d1.id()));
            assertError(answers.get(customerFirst ? 1 : 0), 409, "STALE_UPDATE");
            assertThat(cancels.storedStatus(id)).as("ready, customer first %s", customerFirst)
                    .isEqualTo(customerFirst ? CANCELLED : READY);
        }

        // Ticket 37 reject (@cross-37-38)
        for (boolean customerFirst : new boolean[] {true, false}) {
            var flagged = review.flagged(k);
            long version = review.version(flagged.id());
            var answers = bothOrders(flagged.id(), customerFirst, () -> cancels.customerCancel(k, flagged.id()),
                    () -> review.reject(moderator, flagged.id(), version, "Synthetic rejection reason."));
            assertError(answers.get(customerFirst ? 1 : 0), 409, "STALE_UPDATE");
            assertThat(cancels.cancelEvents(flagged.id())).as("reject, customer first %s", customerFirst)
                    .isEqualTo(customerFirst ? 1 : 0);
            assertThat(review.outboxEvents(flagged.id()).contains("ORDER_REJECTED")).isEqualTo(!customerFirst);
        }

        // Reassignment carries no customer version (section 7)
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
    }

    /** The two commands queued behind the Order lock in the given order; answers as [first argument, second]. */
    private List<HttpResponse<String>> bothOrders(String orderId, boolean leftFirst,
                                                  Callable<HttpResponse<String>> left,
                                                  Callable<HttpResponse<String>> right) throws Exception {
        var answers = leftFirst ? forced(orderId, left, right) : forced(orderId, right, left).reversed();
        assertThat(answers.get(leftFirst ? 0 : 1).statusCode()).as("the first queued command wins").isEqualTo(200);
        return answers;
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

    // IT-38-06: i a failure at commit rolls the whole command back. A deferred trigger fires after every statement
    // has run, so a status or outbox row written in a transaction of its own would stay and written() would show it.
    // The outbox rows catch a notice written after the commit.
    @Test
    @Tag("recovery")
    void aFailureAtCommitRollsTheCancelOrTheCutoffChangeBack() throws Exception {
        var k = api.actor("CUSTOMER");
        var rows = new ArrayList<Executable>();
        for (boolean byCustomer : new boolean[] {true, false}) {
            for (String table : List.of("orders", "outbox_events")) {
                rows.add(() -> {
                    String row = (byCustomer ? "customer" : "staff") + " cancel, failure on " + table;
                    // Placed before the trigger: placement itself writes orders and ORDER_PLACED.
                    var order = review.plain(byCustomer ? k : null);
                    long version = review.version(order.id());
                    var before = cancels.written(order.id());
                    Callable<HttpResponse<String>> command = byCustomer ? () -> cancels.customerCancel(k, order.id())
                            : () -> cancels.staffCancel(moderator, order.id(), version, REASON);
                    try (var ignored = table.equals("orders") ? notifications.withFailingUpdateTrigger(table)
                            : notifications.withFailingTrigger(table)) {
                        var failed = command.call();
                        assertThat(failed.statusCode()).as(row).isEqualTo(500);
                        assertError(failed, 500, "INTERNAL_ERROR");
                        assertOmits(failed, List.of(order.id(), order.tracking()));
                    }
                    assertThat(cancels.written(order.id())).as(row + ": nothing written").isEqualTo(before);
                    assertThat(review.version(order.id())).as(row).isEqualTo(version);
                    assertThat(cancels.storedStatus(order.id())).as(row).isEqualTo(PLACED);
                    assertThat(command.call().statusCode()).as(row + ": retry").isEqualTo(200);
                    cancels.cancellationRow(order.id());
                    assertThat(cancels.cancelEvents(order.id())).as(row).isOne();
                });
            }
        }
        rows.add(() -> {
            try (var ignored = notifications.withFailingTrigger("cancellation_cutoff_changes")) {
                assertError(cancels.cutoffWrite(admin, Map.of("cutoff", CONFIRMED)), 500, "INTERNAL_ERROR");
            }
            assertThat(cancels.storedCutoff()).as("cutoff change").isEqualTo(DEFAULT_CUTOFF);
            assertThat(cancels.cutoffAudit()).as("cutoff change").isEmpty();
            cancels.setCutoff(admin, CONFIRMED);
            assertThat(cancels.cutoffAudit()).hasSize(1);
        });
        assertAll(rows);
    }

    // IT-38-06: k and IT-38-03 f: one restart after account, guest and staff cancels and a changed cutoff
    @Test
    @Tag("recovery")
    void cancellationsTheCutoffAndPendingNoticesSurviveARestart() throws Exception {
        var k = api.actor("CUSTOMER");
        var account = review.plain(k);
        var guest = review.plain(null);
        var staff = review.plain(null);
        notifications.drain();
        ControlledNotificationProviders.reset();

        cancels.cancelledOrder(null, account);
        cancels.cancelledOrder(null, guest);
        cancels.cancelledOrder(moderator, staff);
        cancels.setCutoff(admin, CONFIRMED);
        var orderSide = cancels.orderSide();
        var audit = cancels.cutoffAudit();
        api.restart(TODAY);

        assertThat(cancels.orderSide()).as("Orders, status rows and pending notices").isEqualTo(orderSide);
        assertThat(cancels.cancellationRow(staff.id()).note()).isEqualTo(REASON);
        assertThat(cancels.storedCutoff()).isEqualTo(CONFIRMED);
        assertThat(cancels.cutoff(admin)).containsEntry("cutoff", CONFIRMED);
        assertThat(cancels.cutoffAudit()).isEqualTo(audit);

        notifications.runOnce(t0());
        notifications.runOnce(t0());
        for (var order : List.of(account, guest, staff)) {
            assertThat(cancels.storedStatus(order.id())).isEqualTo(CANCELLED);
            assertThat(cancels.cancelEvents(order.id())).isOne();
            var sms = notifications.delivery(order.tracking(), "ORDER_CANCELLED", "SMS");
            assertThat(sms.state()).isEqualTo("SENT");
            assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).as("sent once").hasSize(1);
        }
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
