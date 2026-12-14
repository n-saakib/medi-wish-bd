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
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.CancellationTestApi.pid;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.OrderRevisionTestApi.body;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.route;
import static bd.mediwish.catalog.OrderRevisionTestApi.syntheticAgreementNote;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 IT-39-06 (AC5, invariant 6) on real PostgreSQL. Races never sleep: they are released by a
 * {@link CyclicBarrier} or pinned with a blocker on a separate JDBC connection and the package-private
 * {@code ConcurrentDiscountIT.awaitBlocked(db, gatePid, n)} (hold the Order row, start X, wait for one blocked
 * session, start Y, wait for two, release; X wins). Conflicting commands at one version have one winner; the loser
 * answers {@code 409}, never {@code 403} or {@code 500}; one record per accepted command; the accepted fingerprint is
 * unchanged. A customer self-cancel carries no version, so both succeed when the revision goes first. Recovery rows
 * lose the connection, fail at commit and restart the application.
 */
@Tag("integration")
@Tag("concurrency")
@DisplayName("IT-39-06 order revision races and recovery (@cross-34-39, @cross-37-39, @cross-38-39, @cross-40-39)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderRevisionConcurrencyIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CancellationTestApi cancels;
    private OrderRevisionTestApi revisions;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private OrderRevisionTestApi.Products products;

    /** An Order and the version a conflicting pair both carry. */
    private record Target(ManualReviewTestApi.Placed order, long version) {
        String id() { return order.id(); }
    }

    @FunctionalInterface
    private interface Maker { Target make() throws Exception; }

    @FunctionalInterface
    private interface Command { Callable<HttpResponse<String>> on(Target target); }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        cancels = new CancellationTestApi(new DeliveryOutcomeTestApi(dispatch));
        revisions = new OrderRevisionTestApi(cancels);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
        products = revisions.revisionProducts();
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

    // ---- Targets and commands ----

    private Target placed(CatalogTestApi.Actor customer) throws Exception {
        var order = revisions.threePackOrder(products, customer);
        return new Target(order, review.version(order.id()));
    }

    private Target confirmed() throws Exception {
        var order = revisions.threePackOrder(products, api.actor("CUSTOMER"));
        revisions.confirm(moderator, order);
        return new Target(order, review.version(order.id()));
    }

    private Target ready(DispatchTestApi.Person assignee) throws Exception {
        var order = revisions.threePackOrder(products, api.actor("CUSTOMER"));
        revisions.ready(moderator, order, assignee, false);
        return new Target(order, review.version(order.id()));
    }

    /** A flagged, still pending Order (flagged x2, pack x2). */
    private Target pending() throws Exception {
        var order = revisions.flaggedMixedOrder(products, api.actor("CUSTOMER"));
        return new Target(order, review.version(order.id()));
    }

    /** A flagged Order approved and Ready for {@code assignee}. */
    private Target readyApproved(DispatchTestApi.Person assignee) throws Exception {
        var order = revisions.flaggedMixedOrder(products, api.actor("CUSTOMER"));
        revisions.ready(moderator, order, assignee, true);
        return new Target(order, review.version(order.id()));
    }

    /** A reduction of the pack line by one, or of the flagged line when {@code flagged}. */
    private Command reduce(CatalogTestApi.Actor staff, boolean flagged) {
        return target -> () -> {
            int line = revisions.lineOf(target.id(), flagged ? products.flagged() : products.pack());
            int quantity = flagged ? 1 : 2;
            return revisions.revise(staff, target.id(), target.version(), List.of(change(line, quantity)),
                    syntheticAgreementNote());
        };
    }

    private Command confirm(CatalogTestApi.Actor staff) {
        return target -> () -> checkout.staffConfirm(staff, target.id(), Map.of("version", target.version()));
    }

    private Command approve(CatalogTestApi.Actor staff) {
        return target -> () -> review.approve(staff, target.id(), target.version());
    }

    private Command reject(CatalogTestApi.Actor staff) {
        return target -> () -> review.reject(staff, target.id(), target.version(), "Synthetic rejection reason.");
    }

    private Command markReady(CatalogTestApi.Actor staff, DispatchTestApi.Person assignee) {
        return target -> () -> dispatch.ready(staff, target.id(), target.version(), assignee.id());
    }

    private Command reassign(CatalogTestApi.Actor staff, DispatchTestApi.Person assignee) {
        return target -> () -> dispatch.assignment(staff, target.id(), target.version(), assignee.id());
    }

    private Command pickup(DispatchTestApi.Person assignee) {
        return target -> () -> dispatch.pickup(assignee.session(), target.id(), target.version());
    }

    private Command staffCancel(CatalogTestApi.Actor staff) {
        return target -> () -> cancels.staffCancel(staff, target.id(), target.version(), REASON);
    }

    /**
     * Both orderings of {@code revise} against {@code other}, each on a fresh Order from {@code maker}: the first
     * queued command wins {@code 200} and the other answers {@code 409}. Returns the answers of each ordering
     * ({@code [revise first, other first]}), each as {@code [revise answer, other answer]}.
     */
    private List<List<HttpResponse<String>>> bothOrders(Maker maker, Command revise, Command other) throws Exception {
        var reviseFirst = maker.make();
        var first = forced(reviseFirst.id(), revise.on(reviseFirst), other.on(reviseFirst));
        assertThat(first.get(0).statusCode()).as("revision queued first").isEqualTo(200);
        assertError(first.get(1), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(reviseFirst.id())).hasSize(1);
        assertThat(review.version(reviseFirst.id())).as("one command won").isGreaterThanOrEqualTo(
                reviseFirst.version() + 1);

        var otherFirst = maker.make();
        var second = forced(otherFirst.id(), other.on(otherFirst), revise.on(otherFirst));
        assertThat(second.get(0).statusCode()).as("other command queued first").isEqualTo(200);
        assertError(second.get(1), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(otherFirst.id())).as("the loser wrote no record").isEmpty();
        assertThat(revisions.revisionEvents(otherFirst.id())).isZero();
        return List.of(first, List.of(second.get(1), second.get(0)));
    }

    // ---- IT-39-06 a: two staff revise at one version ----

    @Test
    @DisplayName("IT-39-06a two staff revise at one version: one 200, one 409, one record")
    void twoStaffReviseAtOneVersionHaveOneWinner() throws Exception {
        for (var second : List.of(api.actor("MODERATOR"), admin)) {
            var target = placed(api.actor("CUSTOMER"));
            var fingerprint = review.moneyFingerprint(target.id());
            var answers = forced(target.id(), reduce(moderator, false).on(target), reduce(second, false).on(target));
            assertOneRevision(target, answers);
            assertThat(review.moneyFingerprint(target.id())).isEqualTo(fingerprint);
        }
        var free = placed(null);
        assertOneRevision(free, race(reduce(moderator, false).on(free), reduce(admin, false).on(free)));
    }

    // ---- IT-39-06 b: revision x approve, revision x reject ----

    @Test
    @DisplayName("IT-39-06b revision x approve and x reject: an approval never covers contents it did not see")
    void aRevisionAndAnApproveOrRejectHaveOneWinnerAndAnApprovalNeverCoversUnseenContents() throws Exception {
        // Revision first: the approve (old version) is stale and the Order stays pending.
        var revisionFirst = pending();
        int contents = review.contentsRevision(revisionFirst.id());
        var a = forced(revisionFirst.id(), reduce(moderator, true).on(revisionFirst),
                approve(moderator).on(revisionFirst));
        assertThat(a.get(0).statusCode()).isEqualTo(200);
        assertError(a.get(1), 409, "STALE_UPDATE");
        assertThat(revisions.staffView(moderator, revisionFirst.id())).containsEntry("review", "PENDING");
        assertThat(review.reviewRows(revisionFirst.id())).isEmpty();
        assertThat(review.contentsRevision(revisionFirst.id())).isEqualTo(contents + 1);

        // Approve first: the revision (old version) is stale; retried at the new version it is accepted and the
        // Order is pending again; the approval stays on the contents it saw.
        var approveFirst = pending();
        int seen = review.contentsRevision(approveFirst.id());
        var b = forced(approveFirst.id(), approve(moderator).on(approveFirst), reduce(moderator, true).on(approveFirst));
        assertThat(b.get(0).statusCode()).isEqualTo(200);
        assertError(b.get(1), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(approveFirst.id())).isEmpty();
        var retried = new Target(approveFirst.order(), review.version(approveFirst.id()));
        assertThat(reduce(moderator, true).on(retried).call().statusCode()).isEqualTo(200);
        assertThat(revisions.staffView(moderator, approveFirst.id())).containsEntry("review", "PENDING");
        var rows = review.reviewRows(approveFirst.id());
        assertThat(rows).singleElement().satisfies(row -> assertThat(row.contentsRevision()).isEqualTo(seen));
        assertThat(review.contentsRevision(approveFirst.id())).isEqualTo(seen + 1);
        for (var row : review.reviewRows(approveFirst.id())) {
            assertThat(row.contentsRevision()).as("an approval covers only contents it saw")
                    .isLessThanOrEqualTo(review.contentsRevision(approveFirst.id()) - 1);
        }

        // Reject: reject first cancels the Order, so the revision is stale; revision first, the old-version reject is.
        var rejectFirst = pending();
        var c = forced(rejectFirst.id(), reject(moderator).on(rejectFirst), reduce(moderator, true).on(rejectFirst));
        assertThat(c.get(0).statusCode()).isEqualTo(200);
        assertError(c.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(rejectFirst.id())).isEqualTo(CANCELLED);
        assertThat(revisions.revisionRows(rejectFirst.id())).isEmpty();
        var reviseFirstReject = pending();
        var d = forced(reviseFirstReject.id(), reduce(moderator, true).on(reviseFirstReject),
                reject(moderator).on(reviseFirstReject));
        assertThat(d.get(0).statusCode()).isEqualTo(200);
        assertError(d.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(reviseFirstReject.id())).isEqualTo(PLACED);
        assertThat(revisions.revisionRows(reviseFirstReject.id())).hasSize(1);
    }

    // ---- IT-39-06 c: revision x pickup ----

    @Test
    @DisplayName("IT-39-06c revision x pickup on a Ready approved Order: one wins; an Out Order keeps its old contents")
    void aRevisionAndAPickupHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var revisionFirst = readyApproved(d1);
        var answers = forced(revisionFirst.id(), reduce(moderator, true).on(revisionFirst),
                pickup(d1).on(revisionFirst));
        assertThat(answers.get(0).statusCode()).isEqualTo(200);
        assertError(answers.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(revisionFirst.id())).isEqualTo(READY);
        assertThat(dispatch.dispatchedRevision(revisionFirst.id())).isNull();
        revisions.pickupGateClosed(d1, revisionFirst.id());

        var pickupFirst = readyApproved(d1);
        int contents = review.contentsRevision(pickupFirst.id());
        var second = forced(pickupFirst.id(), pickup(d1).on(pickupFirst), reduce(moderator, true).on(pickupFirst));
        assertThat(second.get(0).statusCode()).isEqualTo(200);
        assertError(second.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(pickupFirst.id())).isEqualTo(OUT);
        assertThat(dispatch.dispatchedRevision(pickupFirst.id())).as("the pre-revision contents went out")
                .isEqualTo(contents);
        assertThat(review.contentsRevision(pickupFirst.id())).isEqualTo(contents);
        assertThat(revisions.revisionRows(pickupFirst.id())).isEmpty();
    }

    // ---- IT-39-06 d: revision x staff cancel ----

    @Test
    @DisplayName("IT-39-06d revision x staff cancel at one version: one wins; a cancel at the new version keeps the revision")
    void aRevisionAndAStaffCancelHaveOneWinner() throws Exception {
        var cancelFirst = confirmed();
        var second = forced(cancelFirst.id(), staffCancel(admin).on(cancelFirst),
                reduce(moderator, false).on(cancelFirst));
        assertThat(second.get(0).statusCode()).as("cancel queued first").isEqualTo(200);
        assertError(second.get(1), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(cancelFirst.id())).isEqualTo(CANCELLED);
        assertThat(revisions.revisionRows(cancelFirst.id())).as("the loser wrote no record").isEmpty();
        assertThat(revisions.revisionEvents(cancelFirst.id())).isZero();

        var revisionFirst = confirmed();
        var first = forced(revisionFirst.id(), reduce(moderator, false).on(revisionFirst),
                staffCancel(moderator).on(revisionFirst));
        assertThat(first.get(0).statusCode()).isEqualTo(200);
        assertError(first.get(1), 409, "STALE_UPDATE");
        var later = new Target(revisionFirst.order(), review.version(revisionFirst.id()));
        assertThat(staffCancel(moderator).on(later).call().statusCode()).isEqualTo(200);
        assertThat(cancels.storedStatus(revisionFirst.id())).isEqualTo(CANCELLED);
        assertThat(revisions.revisionRows(revisionFirst.id())).as("the revision is kept").hasSize(1);
        assertThat(cancels.cancelEvents(revisionFirst.id())).isOne();
    }

    // ---- IT-39-06 e: revision x customer and guest self-cancel ----

    @Test
    @DisplayName("IT-39-06e revision x customer or guest self-cancel: revision first, both succeed; cancel first, 409")
    void aRevisionAndASelfCancelOrderThemselves() throws Exception {
        assertThat(cancels.storedCutoff()).as("the default cutoff is read first").isEqualTo(DEFAULT_CUTOFF);
        var k = api.actor("CUSTOMER");

        var revisionFirst = placed(k);
        var both = forced(revisionFirst.id(), reduce(moderator, false).on(revisionFirst),
                () -> cancels.customerCancel(k, revisionFirst.id()));
        assertThat(both.get(0).statusCode()).isEqualTo(200);
        assertThat(both.get(1).statusCode()).as("the self-cancel carries no version").isEqualTo(200);
        assertThat(cancels.storedStatus(revisionFirst.id())).isEqualTo(CANCELLED);
        assertThat(revisions.revisionRows(revisionFirst.id())).as("the revision is kept").hasSize(1);
        assertThat(cancels.cancelEvents(revisionFirst.id())).isOne();

        var cancelFirst = placed(k);
        var second = forced(cancelFirst.id(), () -> cancels.customerCancel(k, cancelFirst.id()),
                reduce(moderator, false).on(cancelFirst));
        assertThat(second.get(0).statusCode()).isEqualTo(200);
        assertError(second.get(1), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(cancelFirst.id())).isEmpty();
        assertThat(revisions.revisionEvents(cancelFirst.id())).isZero();

        var guest = placed(null);
        String cookie = cancels.open(guest.order());
        var guestAnswers = forced(guest.id(), reduce(moderator, false).on(guest), () -> cancels.guestCancel(cookie));
        assertThat(guestAnswers.get(0).statusCode()).isEqualTo(200);
        assertThat(guestAnswers.get(1).statusCode()).isEqualTo(200);
        assertThat(cancels.storedStatus(guest.id())).isEqualTo(CANCELLED);
        assertThat(revisions.revisionRows(guest.id())).hasSize(1);
    }

    // ---- IT-39-06 f: revision x ready / reassignment / confirm ----

    @Test
    @DisplayName("IT-39-06f revision x confirm, ready and reassignment, each forced both ways: the loser is a 409")
    void aRevisionAndConfirmReadyOrReassignmentHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        bothOrders(() -> placed(api.actor("CUSTOMER")), reduce(moderator, false), confirm(admin));
        bothOrders(this::confirmed, reduce(moderator, false), markReady(admin, d1));
        bothOrders(() -> ready(d1), reduce(moderator, false), reassign(admin, d2));
    }

    // ---- IT-39-06 g: lost connection ----

    @Test
    @Tag("recovery")
    @DisplayName("IT-39-06g a connection lost during the lock wait writes nothing; the retry succeeds once")
    void aConnectionLostDuringTheLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var target = pending();
        String id = target.id();
        int flagged = revisions.lineOf(id, products.flagged());
        var before = revisions.written(id);
        int contents = review.contentsRevision(id);
        String note = syntheticAgreementNote();
        String payload = CancellationTestApi.text(body(target.version(), List.of(change(flagged, 1)), note));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json");
            HttpResponse<String> lost;
            try (Connection holder = cancels.holdOrder(id); var executor = Executors.newSingleThreadExecutor()) {
                var pending = executor.submit(() -> proxied.send("POST", route(id), headers, payload));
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
            assertOmits(lost, List.of(id, target.order().tracking(), note));
            assertThat(revisions.written(id)).as("nothing written").isEqualTo(before);
            assertThat(review.contentsRevision(id)).isEqualTo(contents);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", route(id), headers, payload);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(recovered.statusCode()).isEqualTo(200);
        }
        assertThat(revisions.revisionRows(id)).hasSize(1);
        assertThat(revisions.revisionEvents(id)).isOne();
        assertThat(review.version(id)).isEqualTo(target.version() + 1);
    }

    // ---- IT-39-06 h: failure at commit ----

    @Test
    @Tag("recovery")
    @DisplayName("IT-39-06h a failure at commit rolls the whole revision back; the retry succeeds once")
    void aFailureAtCommitRollsTheRevisionBackAndTheRetrySucceedsOnce() throws Exception {
        for (String table : List.of("order_revisions", "order_revision_lines", "outbox_events", "orders")) {
            var target = pending();
            String id = target.id();
            int flagged = revisions.lineOf(id, products.flagged());
            var before = revisions.written(id);
            var fingerprint = review.moneyFingerprint(id);
            int contents = review.contentsRevision(id);
            try (var ignored = table.equals("orders") ? notifications.withFailingUpdateTrigger(table)
                    : notifications.withFailingTrigger(table)) {
                var failed = revisions.revise(moderator, id, target.version(), List.of(change(flagged, 1)),
                        syntheticAgreementNote());
                assertError(failed, 500, "INTERNAL_ERROR");
                assertOmits(failed, List.of(id, target.order().tracking()));
            }
            assertThat(revisions.written(id)).as("%s: nothing written", table).isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(target.version());
            assertThat(review.contentsRevision(id)).isEqualTo(contents);
            assertThat(review.moneyFingerprint(id)).isEqualTo(fingerprint);
            assertThat(revisions.revisionNumber(id)).isOne();
            assertThat(revisions.revisionEvents(id)).isZero();
            assertThat(reduce(moderator, true).on(target).call().statusCode()).isEqualTo(200);
            assertThat(revisions.revisionRows(id)).hasSize(1);
            assertThat(revisions.revisionEvents(id)).isOne();
        }
    }

    // ---- IT-39-06 i: replay and restart ----

    @Test
    @Tag("recovery")
    @DisplayName("IT-39-06i a replayed committed revision is refused; revisions and the pending notice survive a restart")
    void aReplayIsRefusedAndRevisionsAndPendingNoticesSurviveARestart() throws Exception {
        var customer = notifications.customer(true);
        var order = revisions.flaggedMixedOrder(products, customer.actor());                // review PENDING
        var target = new Target(order, review.version(order.id()));
        String id = target.id();
        int pack = revisions.lineOf(id, products.pack());
        notifications.drain();
        ControlledNotificationProviders.reset();

        var shown = revisions.revised(moderator, id, to(pack, 1));
        var after = revisions.written(id);
        assertError(reduce(moderator, false).on(target).call(), 409, "STALE_UPDATE");
        assertThat(revisions.written(id)).as("the replay writes nothing").isEqualTo(after);
        restartKeeps(id, shown, 1);                                                     // after the first command

        var second = revisions.revised(admin, id, to(revisions.lineOf(id, products.flagged()), 1));
        restartKeeps(id, second, 2);                                                    // after the second command
        assertThat(shown.get("revisions")).asList().hasSize(1);
        notifications.runOnce(t0());
        notifications.runOnce(t0());
        var deliveries = notifications.eventDeliveries(target.order().tracking(), "ORDER_REVISED");
        assertThat(deliveries).hasSize(2);
        for (var delivery : deliveries) {
            for (var message : delivery) {
                assertThat(message.state()).isEqualTo("SENT");
                assertThat(ControlledNotificationProviders.calls(message.dedupeKey())).as("sent once").hasSize(1);
            }
        }
    }

    // ---- Helpers ----

    /**
     * IT-39-06i: a restart keeps the revisions (rows and staff entries, notes included), the review state, the contents
     * revision and the {@code notices} pending {@code ORDER_REVISED} outbox rows.
     */
    private void restartKeeps(String id, Map<String, Object> shown, long notices) throws Exception {
        var rows = revisions.revisionRows(id);
        int contents = review.contentsRevision(id);
        api.restart(TODAY);
        var view = revisions.staffView(moderator, id);
        assertThat(revisions.revisionRows(id)).isEqualTo(rows);
        assertThat(view.get("revisions")).isEqualTo(shown.get("revisions"));
        assertThat(view).containsEntry("review", "PENDING");
        assertThat(review.contentsRevision(id)).isEqualTo(contents);
        assertThat(revisions.revisionEvents(id)).isEqualTo(notices);
    }

    /** One revision winner: the other answers {@code 409}; one record, one version bump, one notice. */
    private void assertOneRevision(Target target, List<HttpResponse<String>> answers) throws Exception {
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        assertError(answers.stream().filter(answer -> answer.statusCode() == 409).findFirst().orElseThrow(), 409,
                "STALE_UPDATE");
        assertThat(revisions.revisionRows(target.id())).hasSize(1);
        assertThat(review.version(target.id())).isEqualTo(target.version() + 1);
        assertThat(revisions.revisionEvents(target.id())).isOne();
        assertThat(revisions.revisionNumber(target.id())).isEqualTo(2);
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
