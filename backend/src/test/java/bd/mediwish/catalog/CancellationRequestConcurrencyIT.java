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
import java.util.concurrent.Callable;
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
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Ticket 43 IT-43-06 (K10, K11 API half; AC6) on real PostgreSQL, never sleeping: every race of the section 7 rows
 * (tag {@code concurrency}) is queued behind an Order-row blocker on its own JDBC connection with
 * {@link ConcurrentDiscountIT#awaitBlocked}, so both orderings are forced; the recovery rows (tag {@code recovery})
 * fail a command at commit and restart the application. Exactly one winner per race, the loser
 * {@code 409 STALE_UPDATE}; one record per accepted command, a request or note writes no status row or outbox row, a
 * Returned from Out writes one {@code ORDER_RETURNED}. The lost connection of the slice is
 * {@code OrderRevisionConcurrencyIT}'s.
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

    // ---- a, b: two staff request or add a note at one version ----

    // IT-43-06: a and b
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 a two staff request at one version: one 200, one 409, one row, one version bump")
    void twoStaffRequestsOrNotesAtOneVersionHaveOneWinner() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var moderator2 = api.actor("MODERATOR");

        String requested = out(d1).id();
        long rv = review.version(requested);
        var requestBase = base(requested);
        String first = syntheticRequestNote();
        var answers = queuedBehindOrderLock(requested,
                () -> requests.request(moderator, requested, rv, CUSTOMER_REQUEST, first),
                () -> requests.request(admin, requested, rv, STORE_CAUSED, syntheticRequestNote()));
        assertThat(answers.getFirst().statusCode()).as("request: first queued").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertOnlyTheRequest(requested, requestBase, moderator, CUSTOMER_REQUEST, first);

        String noted = requestedOut(d1);
        long nv = review.version(noted);
        var request = requests.cancelRequestRows(noted).request();
        var noteBase = base(noted);
        String note = syntheticCoordinationNote();
        answers = queuedBehindOrderLock(noted, () -> requests.note(moderator, noted, nv, note),
                () -> requests.note(moderator2, noted, nv, syntheticCoordinationNote()));
        assertThat(answers.getFirst().statusCode()).as("note: first queued").isEqualTo(200);
        assertError(answers.getLast(), 409, STALE);
        assertThat(requests.noteRows(noted)).singleElement().satisfies(row -> {
            assertThat(row.note()).isEqualTo(note);
            assertThat(row.actor()).isEqualTo(moderator.username());
            assertThat(row.orderVersion()).isEqualTo(nv + 1);
        });
        assertThat(review.version(noted)).isEqualTo(nv + 1);
        assertThat(requests.cancelRequestRows(noted).request()).as("the request is unchanged").isEqualTo(request);
        assertNothingElseWritten(noted, noteBase);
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

    }

    // ---- d: request x a failed attempt (assignee and staff) ----

    // IT-43-06: d
    @Test
    @Tag("concurrency")
    @DisplayName("IT-43-06 d request x failed attempt (assignee; staff for an ineligible assignee, 41 OD3): never "
            + "Returned")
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

        String returnedFirst = requestedOut(d1);
        long fv = review.version(returnedFirst);
        var answers = queuedBehindOrderLock(returnedFirst, () -> outcomes.returned(moderator, returnedFirst, fv),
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

    }

    // ---- i: injected failures roll the command back ----

    // IT-43-06: i. The trigger is deferred to the commit, so every statement has run; a status, outbox, request or
    // note row written in a transaction of its own would stay and written() would show it.
    @Test
    @Tag("recovery")
    @DisplayName("IT-43-06 i a failure at commit rolls the whole command back and the retry succeeds once")
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        Trigger orders = () -> notifications.withFailingUpdateTrigger("orders");
        var rows = new ArrayList<Executable>();
        for (var table : List.of("orders", "cancellation_requests")) {
            rows.add(() -> {
                String label = "request, failure on " + table;
                String id = out(d1).id();
                String note = syntheticRequestNote();
                Trigger trigger = table.equals("orders") ? orders : () -> notifications.withFailingTrigger(table);
                failThenRetry(id, label, note, trigger,
                        () -> requests.request(moderator, id, review.version(id), CUSTOMER_REQUEST, note));
                assertThat(requests.requestCount(id)).as(label).isOne();
                assertThat(requests.status(id)).as(label).isEqualTo(OUT);
            });
        }
        for (var table : List.of("orders", "cancellation_request_notes")) {
            rows.add(() -> {
                String label = "note, failure on " + table;
                // Built before the trigger: the request writes orders too.
                String id = requestedOut(d1);
                String note = syntheticCoordinationNote();
                Trigger trigger = table.equals("orders") ? orders : () -> notifications.withFailingTrigger(table);
                failThenRetry(id, label, note, trigger,
                        () -> requests.note(moderator, id, review.version(id), note));
                assertThat(requests.noteRows(id)).as(label).hasSize(1);
            });
        }
        for (var table : List.of("orders", "outbox_events")) {
            rows.add(() -> {
                String label = "Returned from Out, failure on " + table;
                // Built before the trigger: placement and dispatch write both tables.
                String id = requestedOut(d1);
                Trigger trigger = table.equals("orders") ? orders : () -> notifications.withFailingTrigger(table);
                failThenRetry(id, label, requests.cancelRequestRows(id).request().note(), trigger,
                        () -> outcomes.returned(moderator, id, review.version(id)));
                assertThat(requests.status(id)).as(label).isEqualTo(RETURNED);
                assertThat(outcomes.events(id, "ORDER_RETURNED")).as(label).isOne();
                assertThat(outcomes.statusEvents(id)).as(label).filteredOn(event -> RETURNED.equals(event.to()))
                        .singleElement()
                        .satisfies(event -> assertThat(event.transition()).isEqualTo(OUT + ">" + RETURNED));
                assertThat(cancellationRequest(requests.staffView(moderator, id)))
                        .containsEntry("outcome", RETURNED);
            });
        }
        assertAll(rows);
    }

    // ---- j: one restart ----

    // IT-43-06: j
    @Test
    @Tag("recovery")
    @DisplayName("IT-43-06 j a restart keeps the request, notes and pending notices; each notice is sent once")
    void requestsNotesAndPendingNoticesSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var toReturn = out(d1);
        var toDeliver = out(d1);
        var open = out(d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        for (var order : List.of(toReturn, toDeliver, open)) {
            requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
            requests.noted(moderator, order.id(), syntheticCoordinationNote());
        }
        StaffOrderIT.detail(outcomes.returned(moderator, toReturn.id(), review.version(toReturn.id())));
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), toDeliver.id(),
                review.version(toDeliver.id())));
        var saved = List.of(saved(toReturn.id()), saved(toDeliver.id()), saved(open.id()));
        assertThat(saved).allSatisfy(state -> assertThat(state.rows().notes()).hasSize(1));

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");

        assertThat(List.of(saved(toReturn.id()), saved(toDeliver.id()), saved(open.id())))
                .as("request and note rows, versions and outbox").isEqualTo(saved);
        assertThat(cancellationRequest(requests.staffView(staff, toReturn.id()))).containsEntry("outcome", RETURNED);
        assertThat(cancellationRequest(requests.staffView(staff, toDeliver.id()))).containsEntry("outcome", DELIVERED);
        assertThat(cancellationRequest(requests.staffView(staff, open.id()))).containsEntry("outcome", null);
        assertThat(requests.optionShown(open)).as("its customer still sees the open request")
                .isEqualTo(CancellationRequestTestApi.REQUESTED);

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

    /** What a restart must keep for one Order. */
    private record Saved(CancellationRequestTestApi.CancelRows rows, long version, List<String> outbox,
                         List<String> written) {}

    private Saved saved(String orderId) throws Exception {
        return new Saved(requests.cancelRequestRows(orderId), review.version(orderId), requests.outbox(orderId),
                requests.written(orderId));
    }

    // ---- Concurrency helpers ----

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

    /**
     * The command fails at commit with {@code trigger} installed, naming no note, contact or Tracking Number, writes
     * nothing, then succeeds once.
     */
    private void failThenRetry(String orderId, String label, String note, Trigger trigger,
                               Callable<HttpResponse<String>> command) throws Exception {
        long version = review.version(orderId);
        var before = requests.written(orderId);
        var outbox = requests.outbox(orderId);
        var secrets = new ArrayList<>(List.of(orderId, placed(orderId).tracking(), note));
        object(requests.staffView(moderator, orderId).get("delivery")).values()
                .forEach(value -> secrets.add(String.valueOf(value)));
        try (var ignored = trigger.open()) {
            var failed = command.call();
            assertThat(failed.statusCode()).as(label).isEqualTo(500);
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, secrets);
        }
        assertThat(requests.written(orderId)).as(label + ": nothing written").isEqualTo(before);
        assertThat(requests.outbox(orderId)).as(label + ": no outbox row").isEqualTo(outbox);
        assertThat(review.version(orderId)).as(label).isEqualTo(version);
        assertThat(command.call().statusCode()).as(label + ": the retry succeeds").isEqualTo(200);
        assertThat(review.version(orderId)).as(label).isEqualTo(version + 1);
    }
}
