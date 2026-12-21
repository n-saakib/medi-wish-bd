package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.TestApplication;
import com.zaxxer.hikari.HikariDataSource;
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

import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.CancellationRequestTestApi.STORE_CAUSED;
import static bd.mediwish.catalog.CancellationRequestTestApi.cancellationRequest;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticCoordinationNote;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticRequestNote;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 43 IT-43-06 (K10, K11 API half; AC6) on real PostgreSQL, never sleeping: the section 7 races (rows a-g with
 * the tag {@code concurrency}) and the recovery rows (h-j with {@code recovery}). Symmetric races start behind a
 * {@link CyclicBarrier}; ordered races are pinned with an Order-row blocker on its own JDBC connection and
 * {@link ConcurrentDiscountIT#awaitBlocked}, so each row forces both orderings. Exactly one winner per race, the loser
 * {@code 409 STALE_UPDATE}, never {@code 403} or {@code 500} except for the injected failures; one record per accepted
 * command, a request or note writes no status row or outbox row, a Returned from Out writes one {@code ORDER_RETURNED}.
 * Written test-first.
 */
@Tag("integration")
@DisplayName("IT-43-06 cancellation request races and recovery (@cross-26-43, @cross-41-43)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRequestConcurrencyIT {
    private static final String STALE = "STALE_UPDATE";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationTestApi cancels;
    private CancellationRequestTestApi requests;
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
        cancels = new CancellationTestApi(outcomes);
        requests = new CancellationRequestTestApi(cancels);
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

    // ---- a: two staff request at one version ----

    // IT-43-06: a
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 a two staff request at one version: one 200, one 409, one row, one version bump")
    void twoStaffRequestsAtOneVersionHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var moderator2 = api.actor("MODERATOR");

        // Barrier race: Moderator and Admin with different reasons and notes.
        String raced = out(d1).id();
        long rv = review.version(raced);
        var base = base(raced);
        String first = syntheticRequestNote();
        String second = syntheticRequestNote();
        var answers = race(() -> requests.request(moderator, raced, rv, CUSTOMER_REQUEST, first),
                () -> requests.request(admin, raced, rv, STORE_CAUSED, second));
        assertOneWinner(answers);
        boolean firstWon = answers.getFirst().statusCode() == 200;
        assertOnlyTheRequest(raced, base, firstWon ? moderator : admin, firstWon ? CUSTOMER_REQUEST : STORE_CAUSED,
                firstWon ? first : second);

        // Barrier race: two Moderators with the same reason.
        String twins = out(d1).id();
        long tv = review.version(twins);
        var twinBase = base(twins);
        answers = race(() -> requests.request(moderator, twins, tv, CUSTOMER_REQUEST, first),
                () -> requests.request(moderator2, twins, tv, CUSTOMER_REQUEST, second));
        assertOneWinner(answers);
        assertThat(requests.cancelRequestRows(twins).request()).isNotNull();
        assertThat(review.version(twins)).isEqualTo(tv + 1);
        assertNothingElseWritten(twins, twinBase);

        // Ordered: the first queued request wins, the second is stale.
        String queued = out(d1).id();
        long qv = review.version(queued);
        var queuedBase = base(queued);
        answers = queuedBehindOrderLock(queued, () -> requests.request(moderator, queued, qv, CUSTOMER_REQUEST, first),
                () -> requests.request(moderator2, queued, qv, STORE_CAUSED, second));
        assertThat(answers.getFirst().statusCode()).as("first queued").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertOnlyTheRequest(queued, queuedBase, moderator, CUSTOMER_REQUEST, first);
    }

    // ---- b: two staff add a note at one version ----

    // IT-43-06: b
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 b two staff add a note at one version: one 200, one 409, one note")
    void twoStaffNotesAtOneVersionHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var moderator2 = api.actor("MODERATOR");

        String raced = requestedOut(d1);
        long rv = review.version(raced);
        var request = requests.cancelRequestRows(raced).request();
        var base = base(raced);
        String first = syntheticCoordinationNote();
        String second = syntheticCoordinationNote();
        var answers = race(() -> requests.note(moderator, raced, rv, first),
                () -> requests.note(admin, raced, rv, second));
        assertOneWinner(answers);
        boolean firstWon = answers.getFirst().statusCode() == 200;
        var notes = requests.noteRows(raced);
        assertThat(notes).singleElement().satisfies(row -> {
            assertThat(row.note()).isEqualTo(firstWon ? first : second);
            assertThat(row.actor()).isEqualTo((firstWon ? moderator : admin).username());
            assertThat(row.orderVersion()).isEqualTo(rv + 1);
        });
        assertThat(review.version(raced)).isEqualTo(rv + 1);
        assertThat(requests.cancelRequestRows(raced).request()).as("the request is unchanged").isEqualTo(request);
        assertNothingElseWritten(raced, base);

        String queued = requestedOut(d1);
        long qv = review.version(queued);
        answers = queuedBehindOrderLock(queued, () -> requests.note(moderator, queued, qv, first),
                () -> requests.note(moderator2, queued, qv, second));
        assertThat(answers.getFirst().statusCode()).as("first queued").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.noteRows(queued)).singleElement().satisfies(row -> assertThat(row.note()).isEqualTo(first));
    }

    // ---- c: request x the assignee's Delivered ----

    // IT-43-06: c
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 c request x assignee Delivered, both orderings (@cross-41-43)")
    void aRequestRacedWithTheAssigneesDeliveredHasOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();

        // Request first: Delivered at the old version is stale; D1's list shows the flag at the new version; retry 200.
        String a = out(d1).id();
        long av = review.version(a);
        var answers = queuedBehindOrderLock(a, () -> requests.request(moderator, a, av, CUSTOMER_REQUEST, syntheticRequestNote()),
                () -> outcomes.delivered(d1.session(), a, av));
        assertThat(answers.getFirst().statusCode()).as("request first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.status(a)).isEqualTo(OUT);
        var item = dispatch.item(d1.session(), OUT, a);
        assertThat(item).as("D1 reloads the card with the flag").containsEntry("cancellationRequested", true)
                .containsEntry("version", (int) av + 1);
        var done = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), a, av + 1));
        assertThat(done).containsEntry("status", DELIVERED).containsEntry("cancellationRequested", false);
        assertThat(cancellationRequest(requests.staffView(moderator, a))).containsEntry("outcome", DELIVERED);
        assertThat(outcomes.events(a, "ORDER_DELIVERED")).isOne();
        assertThat(outcomes.events(a, "ORDER_RETURNED")).isZero();

        // Delivered first: the request at the old version is stale and nothing is recorded.
        String b = out(d1).id();
        long bv = review.version(b);
        answers = queuedBehindOrderLock(b, () -> outcomes.delivered(d1.session(), b, bv),
                () -> requests.request(moderator, b, bv, CUSTOMER_REQUEST, syntheticRequestNote()));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(answers.getFirst())).containsEntry("status", DELIVERED);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.cancelRequestRows(b).request()).isNull();
        assertThat(requests.staffView(moderator, b).get("cancellationRequest")).isNull();
        assertThat(review.version(b)).isEqualTo(bv + 1);
        assertThat(outcomes.events(b, "ORDER_DELIVERED")).isOne();

        // A barrier race: one winner whichever side takes the lock first.
        String c = out(d1).id();
        long cv = review.version(c);
        var raced = race(() -> requests.request(moderator, c, cv, CUSTOMER_REQUEST, syntheticRequestNote()),
                () -> outcomes.delivered(d1.session(), c, cv));
        assertOneWinner(raced);
        assertThat(review.version(c)).isEqualTo(cv + 1);
        assertThat(requests.requestCount(c)).isEqualTo(raced.getFirst().statusCode() == 200 ? 1 : 0);
    }

    // ---- d: request x a failed attempt (assignee and staff) ----

    // IT-43-06: d
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 d request x failed attempt (assignee; staff for an ineligible assignee, 41 OD3): never Returned")
    void aRequestRacedWithAFailedAttemptHasOneWinnerAndNeverReturns() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d3 = dispatch.deliveryPerson();

        // Assignee failed attempt, request first.
        String a = out(d1).id();
        long av = review.version(a);
        var answers = queuedBehindOrderLock(a, () -> requests.request(moderator, a, av, CUSTOMER_REQUEST, syntheticRequestNote()),
                () -> outcomes.failed(d1.session(), a, av, NOTE));
        assertThat(answers.getFirst().statusCode()).as("request first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        var item = dispatch.item(d1.session(), OUT, a);
        assertThat(item).containsEntry("cancellationRequested", true).containsEntry("version", (int) av + 1);
        var failed = DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), a, av + 1, NOTE));
        assertThat(failed).containsEntry("status", FAILED).containsEntry("cancellationRequested", false);
        assertThat(cancellationRequest(requests.staffView(moderator, a))).containsEntry("outcome", null);
        assertNeverReturned(a);

        // Assignee failed attempt first: the request at the old version is stale, then accepted on Failed.
        String b = out(d1).id();
        long bv = review.version(b);
        answers = queuedBehindOrderLock(b, () -> outcomes.failed(d1.session(), b, bv, NOTE),
                () -> requests.request(moderator, b, bv, CUSTOMER_REQUEST, syntheticRequestNote()));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(answers.getFirst())).containsEntry("status", FAILED);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.requestCount(b)).isZero();
        requests.requestedOrder(moderator, placed(b), STORE_CAUSED);
        assertThat(requests.status(b)).isEqualTo(FAILED);
        assertNeverReturned(b);

        // Barrier race with the assignee.
        String c = out(d1).id();
        long cv = review.version(c);
        var raced = race(() -> requests.request(admin, c, cv, STORE_CAUSED, syntheticRequestNote()),
                () -> outcomes.failed(d1.session(), c, cv, NOTE));
        assertOneWinner(raced);
        assertNeverReturned(c);

        // Staff failed attempt for an ineligible assignee (41 OD3): both orderings on two Orders of the same person.
        String e = out(d3).id();
        String f = out(d3).id();
        dispatch.changeRole(admin, d3.id(), "CUSTOMER");
        long ev = review.version(e);
        answers = queuedBehindOrderLock(e, () -> requests.request(moderator, e, ev, CUSTOMER_REQUEST, syntheticRequestNote()),
                () -> outcomes.staffFailed(admin, e, ev, NOTE));
        assertThat(answers.getFirst().statusCode()).as("request first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(StaffOrderIT.detail(outcomes.staffFailed(admin, e, ev + 1, NOTE))).containsEntry("status", FAILED);
        assertThat(cancellationRequest(requests.staffView(moderator, e))).containsEntry("outcome", null);
        assertNeverReturned(e);

        long fv = review.version(f);
        answers = queuedBehindOrderLock(f, () -> outcomes.staffFailed(moderator, f, fv, NOTE),
                () -> requests.request(admin, f, fv, STORE_CAUSED, syntheticRequestNote()));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", FAILED);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.requestCount(f)).isZero();
        assertNeverReturned(f);
    }

    // ---- e: staff Returned x the assignee's Delivered on a requested Out Order ----

    // IT-43-06: e
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 e staff Returned x assignee Delivered on a requested Out Order: one terminal outcome")
    void staffReturnedRacedWithDeliveredHasOneTerminalOutcome() throws Exception {
        var d1 = dispatch.deliveryPerson();

        String raced = requestedOut(d1);
        long rv = review.version(raced);
        var answers = race(() -> outcomes.returned(admin, raced, rv), () -> outcomes.delivered(d1.session(), raced, rv));
        assertOneWinner(answers);
        boolean returned = answers.getFirst().statusCode() == 200;
        assertOneTerminal(raced, rv, returned ? RETURNED : DELIVERED);

        String returnedFirst = requestedOut(d1);
        long fv = review.version(returnedFirst);
        answers = queuedBehindOrderLock(returnedFirst, () -> outcomes.returned(moderator, returnedFirst, fv),
                () -> outcomes.delivered(d1.session(), returnedFirst, fv));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", RETURNED);
        assertError(answers.getLast(), 409, STALE);
        assertOneTerminal(returnedFirst, fv, RETURNED);

        String deliveredFirst = requestedOut(d1);
        long dv = review.version(deliveredFirst);
        answers = queuedBehindOrderLock(deliveredFirst, () -> outcomes.delivered(d1.session(), deliveredFirst, dv),
                () -> outcomes.returned(moderator, deliveredFirst, dv));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(answers.getFirst())).containsEntry("status", DELIVERED);
        assertError(answers.getLast(), 409, STALE);
        assertOneTerminal(deliveredFirst, dv, DELIVERED);
    }

    // ---- f: request x staff retry and Returned on a Failed Order ----

    // IT-43-06: f
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 f request x staff retry and x staff Returned on a Failed Order")
    void aRequestRacedWithRetryOrReturnedOnAFailedOrderHasOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();

        // Request first, then retry: the old-version retry is stale and a request on Failed survives the retry.
        String a = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1).id();
        long av = review.version(a);
        var answers = queuedBehindOrderLock(a, () -> requests.request(moderator, a, av, CUSTOMER_REQUEST, syntheticRequestNote()),
                () -> outcomes.retry(admin, a, av, d2.id()));
        assertThat(answers.getFirst().statusCode()).as("request first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.status(a)).isEqualTo(FAILED);
        assertThat(StaffOrderIT.detail(outcomes.retry(admin, a, av + 1, d2.id()))).containsEntry("status", OUT);
        assertThat(cancellationRequest(requests.staffView(moderator, a))).containsEntry("outcome", null);
        assertThat(dispatch.item(d2.session(), OUT, a)).as("the new assignee's card carries the flag")
                .containsEntry("cancellationRequested", true);
        assertThat(requests.requestCount(a)).isOne();

        // Retry first: the request at the old version is stale; accepted at the new version on the Out Order.
        String b = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1).id();
        long bv = review.version(b);
        answers = queuedBehindOrderLock(b, () -> outcomes.retry(admin, b, bv, d2.id()),
                () -> requests.request(moderator, b, bv, CUSTOMER_REQUEST, syntheticRequestNote()));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", OUT);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.requestCount(b)).isZero();
        requests.requestedOrder(moderator, placed(b), CUSTOMER_REQUEST);
        assertThat(requests.status(b)).isEqualTo(OUT);

        // Request first, then Returned: the old-version Returned is stale; Returned at the new version closes it.
        String c = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1).id();
        long cv = review.version(c);
        answers = queuedBehindOrderLock(c, () -> requests.request(moderator, c, cv, STORE_CAUSED, syntheticRequestNote()),
                () -> outcomes.returned(admin, c, cv));
        assertThat(answers.getFirst().statusCode()).as("request first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(StaffOrderIT.detail(outcomes.returned(admin, c, cv + 1))).containsEntry("status", RETURNED);
        assertThat(cancellationRequest(requests.staffView(moderator, c))).containsEntry("outcome", RETURNED);
        assertThat(outcomes.events(c, "ORDER_RETURNED")).isOne();

        // Returned first: the request at the old version is stale and nothing is recorded.
        String d = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1).id();
        long dv = review.version(d);
        answers = queuedBehindOrderLock(d, () -> outcomes.returned(admin, d, dv),
                () -> requests.request(moderator, d, dv, CUSTOMER_REQUEST, syntheticRequestNote()));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", RETURNED);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.requestCount(d)).isZero();
        assertThat(outcomes.events(d, "ORDER_RETURNED")).isOne();

        // Barrier race with retry.
        String e = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1).id();
        long ev = review.version(e);
        var raced = race(() -> requests.request(moderator, e, ev, CUSTOMER_REQUEST, syntheticRequestNote()),
                () -> outcomes.retry(admin, e, ev, d2.id()));
        assertOneWinner(raced);
        assertThat(review.version(e)).isEqualTo(ev + 1);
    }

    // ---- g: note x outcome ----

    // IT-43-06: g
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 g coordination note x outcome, both orderings: a note after the outcome is 409")
    void aNoteRacedWithAnOutcomeHasOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();

        // Note first, then Delivered at the old version (stale), retried at the new version.
        String a = requestedOut(d1);
        long av = review.version(a);
        var answers = queuedBehindOrderLock(a, () -> requests.note(moderator, a, av, syntheticCoordinationNote()),
                () -> outcomes.delivered(d1.session(), a, av));
        assertThat(answers.getFirst().statusCode()).as("note first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), a, av + 1)))
                .containsEntry("status", DELIVERED);
        var request = cancellationRequest(requests.staffView(moderator, a));
        assertThat(items(request, "notes")).hasSize(1);
        assertThat(request).containsEntry("outcome", DELIVERED);

        // Delivered first: the note is stale and nothing is recorded.
        String b = requestedOut(d1);
        long bv = review.version(b);
        answers = queuedBehindOrderLock(b, () -> outcomes.delivered(d1.session(), b, bv),
                () -> requests.note(moderator, b, bv, syntheticCoordinationNote()));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(answers.getFirst())).containsEntry("status", DELIVERED);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.noteRows(b)).isEmpty();
        assertThat(review.version(b)).isEqualTo(bv + 1);

        // Returned first: a note at the old version is stale, and a note at the new version is refused (closed).
        String c = requestedOut(d1);
        long cv = review.version(c);
        answers = queuedBehindOrderLock(c, () -> outcomes.returned(moderator, c, cv),
                () -> requests.note(admin, c, cv, syntheticCoordinationNote()));
        assertThat(StaffOrderIT.detail(answers.getFirst())).containsEntry("status", RETURNED);
        assertError(answers.getLast(), 409, STALE);
        assertError(requests.note(admin, c, cv + 1, syntheticCoordinationNote()), 409, STALE);
        assertThat(requests.noteRows(c)).isEmpty();

        // Note first, then Returned at the old version (stale), retried at the new version.
        String d = requestedOut(d1);
        long dv = review.version(d);
        answers = queuedBehindOrderLock(d, () -> requests.note(admin, d, dv, syntheticCoordinationNote()),
                () -> outcomes.returned(moderator, d, dv));
        assertThat(answers.getFirst().statusCode()).as("note first").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(StaffOrderIT.detail(outcomes.returned(moderator, d, dv + 1))).containsEntry("status", RETURNED);
        assertThat(requests.noteRows(d)).hasSize(1);

        // Barrier race: one winner, one version bump.
        String e = requestedOut(d1);
        long ev = review.version(e);
        var raced = race(() -> requests.note(moderator, e, ev, syntheticCoordinationNote()),
                () -> outcomes.delivered(d1.session(), e, ev));
        assertOneWinner(raced);
        assertThat(review.version(e)).isEqualTo(ev + 1);
        assertThat(requests.noteRows(e)).hasSize(raced.getFirst().statusCode() == 200 ? 1 : 0);
    }

    // ---- h: a lost database connection during the lock wait ----

    // IT-43-06: h
    @Test
    @Tag("recovery")
    @DisplayName("IT-43-06 h a connection lost during the lock wait writes nothing and the retry succeeds once")
    void aConnectionLostDuringTheLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json");

            var order = out(d1);
            String requestNote = syntheticRequestNote();
            lostThenRetried(proxy, proxied, headers, order, CancellationRequestTestApi.requestPath(order.id()),
                    version -> encode(CancellationRequestTestApi.requestBody(version, CUSTOMER_REQUEST, requestNote)),
                    requestNote);
            assertThat(requests.cancelRequestRows(order.id()).request()).isNotNull();
            assertThat(requests.requestCount(order.id())).isOne();

            String coordination = syntheticCoordinationNote();
            lostThenRetried(proxy, proxied, headers, order, CancellationRequestTestApi.notePath(order.id()),
                    version -> encode(CancellationRequestTestApi.noteBody(version, coordination)), coordination);
            assertThat(requests.noteRows(order.id())).singleElement()
                    .satisfies(row -> assertThat(row.note()).isEqualTo(coordination));
        }
    }

    // ---- i: injected failures roll the command back ----

    // IT-43-06: i
    @Test
    @Tag("recovery")
    @DisplayName("IT-43-06 i a failure at commit rolls the whole command back and the retry succeeds once")
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();

        // Request: a trigger on cancellation_requests, and on the version bump of orders.
        for (var trigger : List.<Trigger>of(() -> notifications.withFailingTrigger("cancellation_requests"),
                () -> notifications.withFailingUpdateTrigger("orders"))) {
            String id = out(d1).id();
            failThenRetry(id, trigger, () -> requests.request(moderator, id, review.version(id), CUSTOMER_REQUEST,
                    syntheticRequestNote()));
            assertThat(requests.requestCount(id)).isOne();
            assertThat(requests.status(id)).isEqualTo(OUT);
            assertThat(requests.outbox(id)).as("a request writes no outbox row").doesNotContain("ORDER_RETURNED");
        }

        // Note: a trigger on cancellation_request_notes, and on orders; one note per accepted retry.
        String noted = requestedOut(d1);
        int expectedNotes = 0;
        for (var trigger : List.<Trigger>of(() -> notifications.withFailingTrigger("cancellation_request_notes"),
                () -> notifications.withFailingUpdateTrigger("orders"))) {
            failThenRetry(noted, trigger, () -> requests.note(moderator, noted, review.version(noted),
                    syntheticCoordinationNote()));
            assertThat(requests.noteRows(noted)).hasSize(++expectedNotes);
        }

        // Returned from Out: status row, outbox row, and the version bump each roll everything back.
        for (var trigger : List.<Trigger>of(() -> notifications.withFailingTrigger("order_status_changes"),
                () -> notifications.withFailingTrigger("outbox_events"),
                () -> notifications.withFailingUpdateTrigger("orders"))) {
            String id = requestedOut(d1);
            failThenRetry(id, trigger, () -> outcomes.returned(moderator, id, review.version(id)));
            assertThat(requests.status(id)).isEqualTo(RETURNED);
            assertThat(outcomes.events(id, "ORDER_RETURNED")).isOne();
            assertThat(outcomes.statusEvents(id)).filteredOn(event -> RETURNED.equals(event.to())).singleElement()
                    .satisfies(event -> assertThat(event.transition()).isEqualTo(OUT + ">" + RETURNED));
            assertThat(cancellationRequest(requests.staffView(moderator, id))).containsEntry("outcome", RETURNED);
        }
    }

    // ---- j: restart after each command ----

    // IT-43-06: j
    @Test
    @Tag("recovery")
    @DisplayName("IT-43-06 j a restart after each command keeps the request, notes and pending notices; each notice is sent once")
    void requestsNotesAndPendingNoticesSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var toReturn = out(d1);
        var toDeliver = out(d1);
        notifications.drain();
        requests.requestedOrder(moderator, toReturn, CUSTOMER_REQUEST);
        requests.requestedOrder(moderator, toDeliver, STORE_CAUSED);
        var saved = List.of(saved(moderator, toReturn.id()), saved(moderator, toDeliver.id()));
        assertThat(saved).allSatisfy(state -> assertThat(state.outbox()).as("a request writes no outbox row")
                .doesNotContain("ORDER_RETURNED", "ORDER_DELIVERED"));

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");
        assertThat(List.of(saved(staff, toReturn.id()), saved(staff, toDeliver.id()))).isEqualTo(saved);

        requests.noted(staff, toReturn.id(), syntheticCoordinationNote());
        requests.noted(staff, toDeliver.id(), syntheticCoordinationNote());
        var withNotes = List.of(saved(staff, toReturn.id()), saved(staff, toDeliver.id()));
        assertThat(withNotes).allSatisfy(state -> assertThat(state.rows().notes()).hasSize(1));

        api.restart(TODAY);
        staff = api.actor("MODERATOR");
        assertThat(List.of(saved(staff, toReturn.id()), saved(staff, toDeliver.id()))).isEqualTo(withNotes);

        StaffOrderIT.detail(outcomes.returned(staff, toReturn.id(), review.version(toReturn.id())));
        var signedIn = dispatch.signIn(d1);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(signedIn, toDeliver.id(), review.version(toDeliver.id())));
        assertThat(outcomes.events(toReturn.id(), "ORDER_RETURNED")).isOne();
        assertThat(outcomes.events(toDeliver.id(), "ORDER_DELIVERED")).isOne();
        var finished = List.of(saved(staff, toReturn.id()), saved(staff, toDeliver.id()));
        assertThat(cancellationRequest(finished.getFirst().detail())).containsEntry("outcome", RETURNED);
        assertThat(cancellationRequest(finished.getLast().detail())).containsEntry("outcome", DELIVERED);

        api.restart(TODAY);
        staff = api.actor("MODERATOR");
        assertThat(List.of(saved(staff, toReturn.id()), saved(staff, toDeliver.id()))).isEqualTo(finished);
        notifications.runOnce(t0());
        var sent = List.of(notifications.delivery(toReturn.tracking(), "ORDER_RETURNED", "SMS"),
                notifications.delivery(toDeliver.tracking(), "ORDER_DELIVERED", "SMS"));
        assertThat(sent).allSatisfy(delivery -> assertThat(delivery.state()).isEqualTo("SENT"));
        notifications.runOnce(t0());
        for (var delivery : sent) {
            assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("sent once").hasSize(1);
        }
    }

    // ---- Builders and assertions ----

    /** A guest Out Order for {@code assignee}. */
    private ManualReviewTestApi.Placed out(DispatchTestApi.Person assignee) throws Exception {
        return requests.outOrder(null, moderator, assignee);
    }

    /** A guest Out Order with an open {@code CUSTOMER_REQUEST} (the builder asserts the stored row); its id. */
    private String requestedOut(DispatchTestApi.Person assignee) throws Exception {
        var order = out(assignee);
        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
        return order.id();
    }

    /** The placed Order for an id built earlier (Tracking Number read back; guest Orders only). */
    private ManualReviewTestApi.Placed placed(String orderId) throws Exception {
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid", String.class,
                orderId);
        return new ManualReviewTestApi.Placed(orderId, tracking, null, null);
    }

    /** What a request or note must leave alone: the version, the status rows and the outbox rows. */
    private record Base(long version, List<DeliveryOutcomeTestApi.StatusEvent> events, List<String> outbox) {}

    private Base base(String orderId) throws Exception {
        return new Base(review.version(orderId), outcomes.statusEvents(orderId), requests.outbox(orderId));
    }

    private void assertNothingElseWritten(String orderId, Base base) throws Exception {
        assertThat(outcomes.statusEvents(orderId)).as("no status row").isEqualTo(base.events());
        assertThat(requests.outbox(orderId)).as("no outbox row").isEqualTo(base.outbox());
        assertThat(requests.status(orderId)).as("status unchanged").isEqualTo(OUT);
    }

    /** The one winning request: its row, the version bump and nothing else written. */
    private void assertOnlyTheRequest(String orderId, Base base, CatalogTestApi.Actor actor, String reason, String note)
            throws Exception {
        assertThat(review.version(orderId)).isEqualTo(base.version() + 1);
        var rows = requests.cancelRequestRows(orderId);
        assertThat(rows.request()).isNotNull();
        assertThat(rows.request().reason()).isEqualTo(reason);
        assertThat(rows.request().note()).isEqualTo(note);
        assertThat(rows.request().actor()).isEqualTo(actor.username());
        assertThat(rows.request().orderVersion()).isEqualTo(base.version() + 1);
        assertThat(rows.notes()).isEmpty();
        assertNothingElseWritten(orderId, base);
    }

    /** One terminal outcome from {@code version}: one status row, one notice of its type, none of the other. */
    private void assertOneTerminal(String orderId, long version, String to) throws Exception {
        assertThat(review.version(orderId)).isEqualTo(version + 1);
        assertThat(outcomes.statusEvents(orderId)).filteredOn(event -> event.orderVersion() > version)
                .singleElement().satisfies(event -> assertThat(event.transition()).isEqualTo(OUT + ">" + to));
        String type = RETURNED.equals(to) ? "ORDER_RETURNED" : "ORDER_DELIVERED";
        String other = RETURNED.equals(to) ? "ORDER_DELIVERED" : "ORDER_RETURNED";
        assertThat(outcomes.events(orderId, type)).as(type).isOne();
        assertThat(outcomes.events(orderId, other)).as(other).isZero();
        assertThat(cancellationRequest(requests.staffView(moderator, orderId))).containsEntry("outcome", to);
    }

    /** A request never returns the parcel by itself: no Returned row and no {@code ORDER_RETURNED} notice. */
    private void assertNeverReturned(String orderId) throws Exception {
        assertThat(outcomes.statusEvents(orderId)).extracting(DeliveryOutcomeTestApi.StatusEvent::to)
                .doesNotContain(RETURNED);
        assertThat(outcomes.events(orderId, "ORDER_RETURNED")).isZero();
    }

    private static void assertOneWinner(List<HttpResponse<String>> answers) {
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        assertError(answers.stream().filter(answer -> answer.statusCode() == 409).findFirst().orElseThrow(), 409, STALE);
    }

    /** What a restart must keep for one Order. */
    private record Saved(Map<String, Object> detail, CancellationRequestTestApi.CancelRows rows, List<String> outbox,
                         List<String> written) {}

    private Saved saved(CatalogTestApi.Actor staff, String orderId) throws Exception {
        return new Saved(requests.staffView(staff, orderId), requests.cancelRequestRows(orderId),
                requests.outbox(orderId), requests.written(orderId));
    }

    // ---- Concurrency helpers ----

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
        try (Connection blocker = requests.holdOrder(orderId); var executor = Executors.newFixedThreadPool(2)) {
            int blockerPid = CancellationRequestTestApi.pid(blocker);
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

    // ---- Recovery helpers ----

    /** Opens a failing trigger; closing it removes it. */
    @FunctionalInterface
    private interface Trigger {
        AutoCloseable open() throws Exception;
    }

    /** The command fails at commit with {@code trigger} installed, writes nothing, then succeeds once. */
    private void failThenRetry(String orderId, Trigger trigger, Callable<HttpResponse<String>> command)
            throws Exception {
        long version = review.version(orderId);
        var before = requests.written(orderId);
        var outbox = requests.outbox(orderId);
        String tracking = placed(orderId).tracking();
        try (var ignored = trigger.open()) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking));
        }
        assertThat(requests.written(orderId)).as("nothing written").isEqualTo(before);
        assertThat(requests.outbox(orderId)).as("no outbox row").isEqualTo(outbox);
        assertThat(review.version(orderId)).isEqualTo(version);
        assertThat(command.call().statusCode()).as("the retry succeeds").isEqualTo(200);
        assertThat(review.version(orderId)).isEqualTo(version + 1);
    }

    /**
     * {@code path} through an application whose database traffic runs through {@code proxy}: the command waits for the
     * Order row behind a blocker, the connection is cut, the answer is a bounded {@code 500} that leaks nothing and
     * writes nothing, and the retry then succeeds once (the version moves by one and only the command's row appears).
     */
    private void lostThenRetried(DisconnectableTcpProxy proxy, TestApplication proxied, Map<String, String> headers,
                                 ManualReviewTestApi.Placed order, String path,
                                 java.util.function.LongFunction<String> body, String secret) throws Exception {
        String id = order.id();
        long version = review.version(id);
        var before = requests.written(id);
        HttpResponse<String> lost;
        try (Connection blocker = requests.holdOrder(id); var executor = Executors.newSingleThreadExecutor()) {
            int blockerPid = CancellationRequestTestApi.pid(blocker);
            var pending = executor.submit(() -> proxied.send("POST", path, headers, body.apply(version)));
            try {
                ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                proxy.disconnect();
            } finally {
                blocker.rollback();
            }
            lost = pending.get(30, TimeUnit.SECONDS);
        } finally {
            proxy.reconnect();
            // The cut also killed idle pool connections; Hikari hands those out unchecked for 500 ms, so the next
            // command on this application could fail before it reached its lock.
            proxied.bean(HikariDataSource.class).getHikariPoolMXBean().softEvictConnections();
        }
        assertError(lost, 500, "INTERNAL_ERROR");
        assertOmits(lost, List.of(id, order.tracking(), secret));
        assertThat(requests.written(id)).as("nothing written").isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);

        // Bounded retry while the pool reconnects through the proxy (the same loop as CancellationConcurrencyIT's
        // recovery row): the only wait on a condition outside this test's control, so no latch can drive it.
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        HttpResponse<String> recovered;
        do {
            recovered = proxied.send("POST", path, headers, body.apply(version));
            if (recovered.statusCode() == 200) break;
            Thread.sleep(100);
        } while (System.nanoTime() < deadline);
        assertThat(recovered.statusCode()).as("the retry succeeds").isEqualTo(200);
        assertThat(review.version(id)).isEqualTo(version + 1);
        assertError(proxied.send("POST", path, headers, body.apply(version)), 409, STALE);
    }
}
