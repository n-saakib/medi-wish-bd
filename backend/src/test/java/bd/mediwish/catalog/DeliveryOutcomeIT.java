package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationSignals;
import bd.mediwish.testsupport.ApiAssertions;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.function.Consumer;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.failedBody;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 delivery outcomes (AC1–AC4) on real PostgreSQL with Orders placed over HTTP: the assignee records Delivered
 * or a failed attempt with a stripped note of at most 500 UTF-16 units; staff retry to the same or another eligible
 * person, record Returned, or record a failed attempt for an ineligible assignee; wrong-status, terminal, stale and
 * replayed commands write nothing; an outcome implies no money or stock movement; customer, guest and staff search
 * views read the status with no note or assignee; refusals outside visibility share one {@code 404}; every outcome
 * sends one notice without the note; the logs hold no personal value.
 */
@Tag("integration")
@DisplayName("IT-41-01 delivery outcomes contract (@cross-34-41, @cross-37-41, @cross-40-41, @cross-33-41, "
        + "@cross-30-41, @cross-44-41, @cross-25-41, @cross-03-41, @cross-08-41, @cross-26-41, @cross-53-41)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeIT {
    private static final String SECOND_NOTE = "Second try: gate locked, no answer.";
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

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
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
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

    // IT-41-01a, IT-41-02a, IT-41-04a, IT-41-04c, IT-41-04d, IT-42-04a: Delivered
    @Test
    @Tag("contract")
    @Tag("regression")
    void theAssigneeRecordsDeliveredWithOneStatusRowAndNothingElseChanged() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var snapshot = outcomes.dispatchedSnapshot(id);
        var assignments = dispatch.assignmentRows(id);
        var money = review.moneyFingerprint(id);
        var total = collections.collectionTotal();
        var catalog = outcomes.catalogFingerprint();
        var outbox = new ArrayList<>(review.outboxEvents(id));

        var item = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), id, version));

        var last = outcomes.statusEvents(id).getLast();
        var shown = review.detail(moderator, id);
        var outboxAfter = review.outboxEvents(id);
        outbox.add("ORDER_DELIVERED");
        var assignee = dispatch.assignee(id);
        var snapshotAfter = outcomes.dispatchedSnapshot(id);
        var assignmentsAfter = dispatch.assignmentRows(id);
        var moneyAfter = review.moneyFingerprint(id);
        var rows = collections.collectionRows(id);
        var totalAfter = collections.collectionTotal();
        var catalogAfter = outcomes.catalogFingerprint();
        SoftAssertions.assertSoftly(softly -> {
            softly.assertThat(item).as("answer and status row").containsEntry("status", DELIVERED)
                    .containsEntry("version", (int) version + 1).containsEntry("pickupAllowed", false)
                    .containsEntry("previousAttempt", null);
            softly.assertThat(last.transition()).as("answer and status row").isEqualTo(OUT + ">" + DELIVERED);
            softly.assertThat(last.actor()).as("answer and status row").isEqualTo(d1.username());
            softly.assertThat(last.note()).as("answer and status row").isNull();
            softly.assertThat(last.hasRequestId()).as("answer and status row").isTrue();
            softly.assertThat(last.orderVersion()).as("answer and status row").isEqualTo(version + 1);
            softly.assertThat(outboxAfter).as("answer and status row: exactly one new outbox row")
                    .containsExactlyInAnyOrderElementsOf(outbox);
            softly.assertThat(shown).as("answer and status row: staff detail").containsEntry("status", DELIVERED);
            softly.assertThat(items(shown, "history")).as("answer and status row: staff history").last()
                    .satisfies(entry -> assertThat(entry).containsEntry("status", DELIVERED)
                            .containsEntry("actor", d1.username()).containsEntry("note", null));
            softly.assertThat(assignee).as("dispatch unchanged").isEqualTo(d1.username());
            softly.assertThat(assignmentsAfter).as("dispatch unchanged").isEqualTo(assignments);
            softly.assertThat(snapshotAfter).as("dispatch unchanged").isEqualTo(snapshot);
            softly.assertThat(moneyAfter).as("not payment").isEqualTo(money);
            softly.assertThat(rows).as("not payment").isEmpty();
            softly.assertThat(totalAfter).as("not payment").isEqualTo(total);
            softly.assertThat(object(shown.get("payment"))).as("not payment")
                    .containsEntry("state", "NOT_COLLECTED").containsEntry("collected", "0.00");
            softly.assertThat(outboxAfter).as("not payment").noneMatch(type -> type.contains("COLLECT")
                    || type.contains("PAY") || type.contains("REFUND"));
            softly.assertThat(catalogAfter).as("catalog and stock").isEqualTo(catalog);
        });
    }

    // IT-41-01b, IT-41-05 (note limits): Failed
    @Test
    @Tag("contract")
    @Tag("security")
    void theAssigneeRecordsAFailedAttemptWithTheStrippedNote() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var snapshot = outcomes.dispatchedSnapshot(id);
        var before = outcomes.written(id);
        // 500 UTF-16 units: an astral character counts as two.
        String longest = "\uD83D\uDCE6" + "n".repeat(498);

        assertError(outcomes.failed(d1.session(), id, failedBody(version, longest + "n")), 400, "INVALID_REQUEST");
        assertError(outcomes.staffFailed(moderator, id, failedBody(version, longest + "n")), 400, "INVALID_REQUEST");
        assertThat(outcomes.written(id)).as("nothing written").isEqualTo(before);

        int statusRows = outcomes.statusEvents(id).size();
        var item = DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), id, version,
                "  " + longest + "\n "));
        assertThat(item).containsEntry("status", FAILED).containsEntry("version", (int) version + 1);

        assertThat(outcomes.statusEvents(id)).hasSize(statusRows + 1);
        var last = outcomes.statusEvents(id).getLast();
        assertThat(last.transition()).isEqualTo(OUT + ">" + FAILED);
        assertThat(last.actor()).isEqualTo(d1.username());
        assertThat(last.note()).isEqualTo(longest);
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
        assertThat(items(review.detail(moderator, id), "history")).last().satisfies(entry -> assertThat(entry)
                .containsEntry("status", FAILED).containsEntry("actor", d1.username())
                .containsEntry("note", longest));
    }

    // IT-41-01c, IT-41-01i, IT-41-02b, IT-41-02d, IT-41-02e, IT-41-04c, IT-41-04d, IT-42-02b (@cross-37-41)
    @Test
    @Tag("contract")
    @Tag("regression")
    void staffRetryToTheSameOrAnotherEligiblePersonKeepsTheDispatchedSnapshot() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(APPROVED, null, moderator, d1);
        String id = order.id();
        int approved = review.reviewRows(id).getLast().contentsRevision();
        var reviews = review.reviewRows(id);
        var catalog = outcomes.catalogFingerprint();
        var path = new Path(order, d1);

        path.failed(d1, NOTE);
        var listed = review.queueItem(moderator, "?status=" + FAILED, id);
        assertThat(listed).as("in the Failed filter").isNotNull();
        assertThat(listed.keySet()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "cancellationRequested", "review", "paymentMethod", "total");
        assertThat(listed).containsEntry("status", FAILED);

        path.retry(moderator, d1);
        assertThat(review.findInQueue(moderator, "?status=" + FAILED, id)).as("gone after retry").isNull();
        // Staff History follows the Order version, not the clock: a retry stamped before the failure still ends it.
        api.database().update("UPDATE order_status_changes SET occurred_at = occurred_at - interval '1 hour' "
                + "WHERE order_id = ?::uuid AND order_version = ?", id, review.version(id));
        assertThat(items(review.detail(moderator, id), "history")).last()
                .satisfies(entry -> assertThat(entry).containsEntry("status", OUT));

        path.failed(d1, SECOND_NOTE);
        assertThat(outcomes.statusNotes(id)).containsExactly(NOTE, SECOND_NOTE);
        assertThat(outcomes.events(id, "ORDER_DELIVERY_FAILED")).isEqualTo(2);

        path.retry(admin, d2);
        var card = dispatch.item(d2.session(), OUT, id);
        assertThat(DeliveryOutcomeTestApi.expectOutcomeItem(card).get("previousAttempt")).isNotNull();
        assertThat(object(card.get("previousAttempt"))).containsEntry("note", SECOND_NOTE);
        var beforeOldAssignee = outcomes.written(id);
        assertError(outcomes.delivered(d1.session(), id, review.version(id)), 404, "NOT_FOUND");
        assertThat(outcomes.written(id)).as("nothing written").isEqualTo(beforeOldAssignee);

        path.delivered(d2);
        path.ends(DELIVERED);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(approved);
        assertThat(review.reviewRows(id)).isEqualTo(reviews);
        assertThat(outcomes.catalogFingerprint()).as("catalog and stock").isEqualTo(catalog);
    }

    // IT-41-01d, IT-41-02c, IT-41-02f, IT-41-04b, IT-41-04c, IT-42-04b: Returned
    @Test
    @Tag("contract")
    @Tag("regression")
    void staffRecordReturnedFromAFailedAttempt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(PLAIN, null, moderator, d1);
        String id = order.id();
        var money = review.moneyFingerprint(id);
        var catalog = outcomes.catalogFingerprint();
        // two failed attempts and the retry between them are part of what must change no money
        outcomes.markFailed(d1, id, NOTE);
        outcomes.retried(moderator, id, d1);
        outcomes.markFailed(d1, id, NOTE);
        long version = review.version(id);
        var snapshot = outcomes.dispatchedSnapshot(id);
        int statusRows = outcomes.statusEvents(id).size();
        var outbox = new ArrayList<>(review.outboxEvents(id));

        var shown = StaffOrderIT.detail(outcomes.returned(admin, id, version));

        assertThat(shown).containsEntry("status", RETURNED).containsEntry("version", (int) version + 1);
        assertThat(outcomes.statusEvents(id)).hasSize(statusRows + 1).last().satisfies(event -> {
            assertThat(event.transition()).isEqualTo(FAILED + ">" + RETURNED);
            assertThat(event.actor()).isEqualTo(admin.username());
            assertThat(event.note()).isNull();
        });
        outbox.add("ORDER_RETURNED");
        assertThat(review.outboxEvents(id)).containsExactlyInAnyOrderElementsOf(outbox)
                .noneMatch(type -> type.contains("REFUND"));
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
        assertThat(dispatch.assignee(id)).isEqualTo(d1.username());
        assertThat(review.moneyFingerprint(id)).isEqualTo(money);
        assertThat(outcomes.catalogFingerprint()).as("catalog and stock").isEqualTo(catalog);
        assertThat(collections.collectionRows(id)).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid", Long.class,
                id)).as("Returned writes no refund request").isZero();
        assertThat(object(review.detail(moderator, id).get("payment"))).containsEntry("state", "NOT_COLLECTED");
    }

    // IT-41-01e, IT-41-04f: every command on a wrong status
    @Test
    @Tag("contract")
    @Tag("regression")
    void everyCommandOnAWrongStatusIsStaleWithNothingWritten() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String out = outcomes.outOrder(APPROVED, null, moderator, d1).id();
        String failed = outcomes.failedOrder(APPROVED, null, moderator, d1).id();

        long cv = review.version(confirmed);
        refused(confirmed, () -> outcomes.retry(moderator, confirmed, cv, d2.id()),
                () -> outcomes.returned(moderator, confirmed, cv));
        long rv = review.version(ready);
        refused(ready, () -> outcomes.delivered(d1.session(), ready, rv),
                () -> outcomes.failed(d1.session(), ready, rv, NOTE),
                () -> outcomes.retry(moderator, ready, rv, d2.id()), () -> outcomes.returned(moderator, ready, rv));
        long ov = review.version(out);
        refused(out, () -> outcomes.retry(moderator, out, ov, d2.id()), () -> outcomes.returned(moderator, out, ov),
                () -> dispatch.ready(moderator, out, ov, d2.id()),
                () -> dispatch.assignment(moderator, out, ov, d2.id()), () -> review.approve(moderator, out, ov),
                () -> review.reject(moderator, out, ov, "Synthetic reason"));
        long fv = review.version(failed);
        refused(failed, () -> outcomes.delivered(d1.session(), failed, fv),
                () -> outcomes.failed(d1.session(), failed, fv, NOTE),
                () -> dispatch.ready(moderator, failed, fv, d2.id()),
                () -> dispatch.assignment(moderator, failed, fv, d2.id()), () -> review.approve(moderator, failed, fv),
                () -> review.reject(moderator, failed, fv, "Synthetic reason"));
        notFound(failed, () -> dispatch.pickup(d1.session(), failed, fv));

        // Staff failed with an ineligible assignee, so only the status refuses.
        var d3 = dispatch.deliveryPerson();
        String readyD3 = dispatch.readyOrder(PLAIN, null, moderator, d3).id();
        String failedD3 = outcomes.failedOrder(PLAIN, null, moderator, d3).id();
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        for (String id : List.of(readyD3, failedD3)) {
            long v = review.version(id);
            refused(id, () -> outcomes.staffFailed(moderator, id, v, NOTE));
        }
        assertThat(review.detail(moderator, out)).containsEntry("status", OUT);
        assertThat(review.detail(moderator, failed)).containsEntry("status", FAILED);
        // Positive controls on the right status.
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), out, review.version(out)));
        StaffOrderIT.detail(outcomes.returned(moderator, failed, review.version(failed)));
        StaffOrderIT.detail(outcomes.retry(moderator, failedD3, review.version(failedD3), d2.id()));
    }

    // IT-41-01f, IT-41-04e, IT-42-01j, IT-42-01j2, E2E-49-14c: terminal Orders
    @Test
    @Tag("contract")
    @Tag("regression")
    void nothingMovesADeliveredOrReturnedOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String delivered = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered, review.version(delivered)));
        String collected = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        StaffOrderIT.detail(outcomes.returned(moderator, returned, review.version(returned)));
        var orders = List.of(delivered, collected, returned);

        for (String id : orders) {
            long v = review.version(id);
            refused(id, () -> outcomes.delivered(d1.session(), id, v),
                    () -> outcomes.failed(d1.session(), id, v, NOTE), () -> outcomes.retry(moderator, id, v, d2.id()),
                    () -> outcomes.returned(moderator, id, v), () -> dispatch.ready(moderator, id, v, d2.id()),
                    () -> dispatch.assignment(moderator, id, v, d2.id()),
                    () -> checkout.staffConfirm(moderator, id, Map.of("version", v)),
                    () -> review.approve(moderator, id, v), () -> review.reject(moderator, id, v, "Synthetic"));
            notFound(id, () -> dispatch.pickup(d1.session(), id, v));
            notFound(id, () -> outcomes.delivered(d2.session(), id, v));
        }
        // At the version before the last step.
        long beforeDelivered = review.version(delivered) - 1;
        refused(delivered, () -> outcomes.failed(d1.session(), delivered, beforeDelivered, NOTE));
        long beforeReturned = review.version(returned) - 1;
        refused(returned, () -> outcomes.retry(moderator, returned, beforeReturned, d2.id()));

        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        for (String id : orders) {
            long v = review.version(id);
            refused(id, () -> outcomes.staffFailed(moderator, id, v, NOTE));
        }
        assertThat(collections.activeRows(collected)).hasSize(1);
        assertThat(review.detail(moderator, delivered)).containsEntry("status", DELIVERED);
        assertThat(review.detail(moderator, collected)).containsEntry("status", DELIVERED);
        assertThat(review.detail(moderator, returned)).containsEntry("status", RETURNED);
    }

    // IT-41-01g, IT-41-06j, IT-41-09 (replays write no notice)
    @Test
    @Tag("contract")
    void eachNewCommandOneVersionBelowIsStaleThenAcceptedAtTheCurrentVersion() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        acceptedOnce(out, "ORDER_DELIVERY_FAILED", v -> outcomes.failed(d1.session(), out, v, NOTE),
                DeliveryOutcomeTestApi::outcomeItem);
        acceptedOnce(out, "ORDER_OUT_FOR_DELIVERY", v -> outcomes.retry(moderator, out, v, d2.id()),
                StaffOrderIT::detail);
        long current = review.version(out);
        refused(out, () -> outcomes.delivered(d2.session(), out, current + 1));
        acceptedOnce(out, "ORDER_DELIVERED", v -> outcomes.delivered(d2.session(), out, v),
                DeliveryOutcomeTestApi::outcomeItem);

        var d3 = dispatch.deliveryPerson();
        String staffFailed = outcomes.outOrder(PLAIN, null, moderator, d3).id();
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        acceptedOnce(staffFailed, "ORDER_DELIVERY_FAILED", v -> outcomes.staffFailed(moderator, staffFailed, v, NOTE),
                StaffOrderIT::detail);
        acceptedOnce(staffFailed, "ORDER_RETURNED", v -> outcomes.returned(moderator, staffFailed, v),
                StaffOrderIT::detail);
    }

    // IT-41-01h, IT-41-02f, IT-41-05 (markup) (Tickets 33, 30, 44)
    @Test
    @Tag("contract")
    @Tag("security")
    void customerGuestAndSearchViewsReadTheOutcomeStatusesWithoutNoteOrAssignee() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false).actor();
        var secrets = List.of(d1.username(), d1.id().toString(), moderator.username(), MARKUP, "onerror");
        var delivered = outcomes.outOrder(PLAIN, customer, moderator, d1);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        var failed = outcomes.outOrder(PLAIN, customer, moderator, d1);
        outcomes.markFailed(d1, failed.id(), MARKUP);
        var returned = outcomes.outOrder(PLAIN, customer, moderator, d1);
        outcomes.markFailed(d1, returned.id(), MARKUP);
        StaffOrderIT.detail(outcomes.returned(moderator, returned.id(), review.version(returned.id())));

        var history = checkout.history(customer, "");
        absentForCustomers(history, secrets);
        for (var expected : Map.of(delivered.id(), DELIVERED, failed.id(), FAILED, returned.id(), RETURNED)
                .entrySet()) {
            assertThat(items(OrderHistoryIT.page(history), "items"))
                    .filteredOn(item -> expected.getKey().equals(item.get("id"))).singleElement()
                    .satisfies(item -> assertThat(item).containsEntry("status", expected.getValue()));
            var detail = checkout.detail(customer, expected.getKey());
            assertThat(OrderHistoryIT.detail(detail)).containsEntry("status", expected.getValue());
            absentForCustomers(detail, secrets);
        }

        var guest = outcomes.outOrder(PLAIN, null, moderator, d1);
        var sent = outcomes.outOrder(PLAIN, null, moderator, d1);
        for (var walk : Map.of(guest, List.of(FAILED, OUT, DELIVERED), sent, List.of(FAILED, RETURNED)).entrySet()) {
            var order = walk.getKey();
            for (String expected : walk.getValue()) {
                long v = review.version(order.id());
                switch (expected) {
                    case FAILED -> outcomes.markFailed(d1, order.id(), MARKUP);
                    case OUT -> outcomes.retried(moderator, order.id(), d1);
                    case RETURNED -> StaffOrderIT.detail(outcomes.returned(moderator, order.id(), v));
                    default -> DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), order.id(), v));
                }
                var tracked = review.customerView(order);
                assertThat(GuestOrderTrackingIT.tracked(tracked)).containsEntry("status", expected);
                absentForCustomers(tracked, secrets);
                var search = checkout.staffGuestSearch(moderator, Map.of("trackingNumber", order.tracking()));
                assertThat(search.statusCode()).isEqualTo(200);
                assertThat(items(json(search), "items")).singleElement().satisfies(item -> {
                    assertThat(item.keySet()).containsExactly("id", "trackingNumber", "placedAt", "recipientName",
                            "mobile", "status", "total");
                    assertThat(item).containsEntry("status", expected);
                });
                absentForCustomers(search, List.of(d1.username(), d1.id().toString(), MARKUP, "onerror"));
            }
        }

        assertThat(outcomes.statusNotes(failed.id())).as("literal for staff: stored").containsExactly(MARKUP);
        assertThat(items(review.detail(moderator, failed.id()), "history")).as("literal for staff: history").last()
                .satisfies(entry -> assertThat(entry).containsEntry("note", MARKUP));
        outcomes.retried(moderator, failed.id(), d1);
        assertThat(object(dispatch.item(d1.session(), OUT, failed.id()).get("previousAttempt")))
                .as("literal for staff: next previous attempt").containsEntry("note", MARKUP);
    }

    // IT-41-01j, IT-42-04b, IT-41-03 (OD3): staff failed
    @Test
    @Tag("contract")
    void staffRecordAFailedAttemptOnlyForAnIneligibleAssignee() throws Exception {
        var demoted = dispatch.deliveryPerson();
        var closing = dispatch.deliveryPerson();
        var d1 = dispatch.deliveryPerson();
        String p6 = outcomes.outOrder(PLAIN, null, moderator, demoted).id();
        String p9 = outcomes.outOrder(PLAIN, null, moderator, closing).id();
        String p7 = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        dispatch.accountState(closing.id(), "CLOSURE_REQUESTED");

        for (String id : List.of(p6, p9)) {
            long v = review.version(id);
            var shown = StaffOrderIT.detail(outcomes.staffFailed(moderator, id, v, " Assignee left; parcel back.\n"));
            assertThat(shown).containsEntry("status", FAILED).containsEntry("version", (int) v + 1);
            assertThat(outcomes.statusEvents(id).getLast()).satisfies(event -> {
                assertThat(event.transition()).isEqualTo(OUT + ">" + FAILED);
                assertThat(event.actor()).isEqualTo(moderator.username());
                assertThat(event.note()).isEqualTo("Assignee left; parcel back.");
            });
            assertThat(outcomes.events(id, "ORDER_DELIVERY_FAILED")).isOne();
            assertThat(collections.collectionRows(id)).isEmpty();
            assertThat(object(shown.get("payment"))).containsEntry("state", "NOT_COLLECTED");
        }
        long v7 = review.version(p7);
        refused(p7, () -> outcomes.staffFailed(moderator, p7, v7, NOTE));

        var next = dispatch.deliveryPerson();
        outcomes.retried(moderator, p9, next);
        var card = DeliveryOutcomeTestApi.expectOutcomeItem(dispatch.item(next.session(), OUT, p9));
        assertThat(object(card.get("previousAttempt"))).containsEntry("note", "Assignee left; parcel back.");
        assertThat(dispatch.listed(next.session(), OUT)).containsExactly(p9);
    }

    // IT-41-01k: retry target
    @Test
    @Tag("contract")
    void aRetryTargetMustBeAnEligibleDeliveryPerson() throws Exception {
        var d3 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var closing = dispatch.deliveryPerson();
        var demoted = dispatch.deliveryPerson();
        var customer = dispatch.person("CUSTOMER");
        String id = outcomes.failedOrder(PLAIN, null, moderator, d3).id();
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        dispatch.accountState(closing.id(), "CLOSURE_REQUESTED");
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        long v = review.version(id);
        for (UUID target : List.of(customer.id(), moderator.userId(), admin.userId(), demoted.id(), closing.id(),
                UUID.randomUUID(), d3.id())) {
            refused(id, () -> outcomes.retry(moderator, id, v, target));
        }
        outcomes.retried(moderator, id, d2);
    }

    // IT-41-05, IT-41-09 (refusals write no notice): identical 404s
    @Test
    @Tag("security")
    void outsideVisibilityUnknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(out);
        var before = outcomes.written(out);

        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(d2.session(), moderator, admin)) {
            answers.add(outcomes.delivered(caller, out, version));
            answers.add(outcomes.failed(caller, out, version, NOTE));
        }
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            answers.add(outcomes.delivered(d1.session(), path, version));
            answers.add(outcomes.failed(d1.session(), path, version, NOTE));
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(out));
        }
        assertThat(answers).extracting(DeliveryOutcomeIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));

        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        assertError(detail404, 404, "NOT_FOUND");
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            for (var answer : List.of(outcomes.retry(moderator, path, 1, d2.id()), outcomes.returned(moderator, path, 1),
                    outcomes.staffFailed(moderator, path, 1, NOTE))) {
                assertError(answer, 404, "NOT_FOUND");
                assertThat(withoutRequestId(answer)).as("as the Ticket 34 detail 404")
                        .isEqualTo(withoutRequestId(detail404));
            }
        }
        assertThat(outcomes.written(out)).isEqualTo(before);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), out, version, NOTE));  // positive control
    }

    // IT-41-05: logs
    @Test
    @Tag("security")
    void logsHoldNoNoteRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = outcomes.outOrder(PLAIN, customer.actor(), moderator, d1);
        var staff = review.detail(moderator, order.id());
        String note = "Synthetic log probe note 4471";
        var secrets = new ArrayList<String>(List.of(order.tracking(), customer.mobile(), customer.email(), note,
                d1.session().token(), d2.session().token(), moderator.token()));
        object(staff.get("delivery")).values().forEach(value -> secrets.add((String) value));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        assertError(outcomes.failed(d2.session(), order.id(), review.version(order.id()), note), 404, "NOT_FOUND");
        assertError(outcomes.failed(d1.session(), order.id(), failedBody(review.version(order.id()),
                note + "\u0007")), 400, "INVALID_REQUEST");
        assertError(outcomes.staffFailed(moderator, order.id(), review.version(order.id()), note), 409,
                "STALE_UPDATE");
        outcomes.markFailed(d1, order.id(), note);
        assertError(outcomes.failed(d1.session(), order.id(), review.version(order.id()), note), 409,
                "STALE_UPDATE");
        outcomes.retried(moderator, order.id(), d2);
        dispatch.deliveryItems(d2.session(), OUT);
        review.detail(moderator, order.id());
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d2.session(), order.id(), review.version(order.id())));
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    // IT-41-09 (worker off): exact texts per event, SMS and email for an account with email, SMS only otherwise
    @Test
    @Tag("contract")
    void everyOutcomeWritesOneIntentSentWithTheExactTexts() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = outcomes.outOrder(PLAIN, customer.actor(), moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        String tn = order.tracking();
        String total = total(order.id());

        outcomes.markFailed(d1, order.id(), NOTE);
        assertCreatedAtAudit(order.id(), "ORDER_DELIVERY_FAILED");
        outcomes.retried(moderator, order.id(), d2);
        outcomes.markFailed(d2, order.id(), "Second note: gate locked.");
        StaffOrderIT.detail(outcomes.returned(admin, order.id(), review.version(order.id())));
        assertThat(outcomes.events(order.id(), "ORDER_DELIVERY_FAILED")).isEqualTo(2);
        assertThat(outcomes.events(order.id(), "ORDER_OUT_FOR_DELIVERY")).isEqualTo(2);
        assertThat(outcomes.events(order.id(), "ORDER_RETURNED")).isOne();
        assertCreatedAtAudit(order.id(), "ORDER_RETURNED");
        notifications.runOnce(t0());

        String failedText = "Medi Wish: we could not deliver your order " + tn
                + ". Our team will contact you about the next step.";
        expect(tn, "ORDER_DELIVERY_FAILED", 2, failedText, "We could not deliver your Medi Wish order " + tn,
                failedText, customer);
        String returnedText = "Medi Wish: your order " + tn + " was not delivered and has come back to our store.";
        expect(tn, "ORDER_RETURNED", 1, returnedText, "Your Medi Wish order " + tn + " was not delivered", returnedText,
                customer);
        // The retry repeats Ticket 40's pickup notice unchanged, with the cash amount.
        var retryNotice = notifications.eventDeliveries(tn, "ORDER_OUT_FOR_DELIVERY").getLast();
        assertThat(retryNotice).extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS", "EMAIL");
        assertThat(ControlledNotificationProviders.calls(retryNotice.getFirst().dedupeKey())).singleElement()
                .satisfies(call -> assertThat(call.text()).isEqualTo("Medi Wish: your order " + tn
                        + " is out for delivery. Please keep Tk " + total + " ready in cash."));
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains("Nobody")
                || call.text().contains("gate locked") || call.text().toLowerCase().contains("refund"));
        for (var person : List.of(d1, d2)) {
            var contacts = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> Arrays.asList(row.getString(1), row.getString(2)), person.id()).getFirst();
            assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> contacts.contains(call.recipient())
                    || call.text().contains(person.username()));
        }

        var delivered = outcomes.outOrder(PLAIN, customer.actor(), moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        assertCreatedAtAudit(delivered.id(), "ORDER_DELIVERED");
        notifications.runOnce(t0());
        String deliveredText = "Medi Wish: your order " + delivered.tracking()
                + " has been delivered. Thank you for shopping with us.";
        expect(delivered.tracking(), "ORDER_DELIVERED", 1, deliveredText,
                "Your Medi Wish order " + delivered.tracking() + " has been delivered", deliveredText, customer);

        // SMS only: a guest Order, and a staff-recorded failure of a Customer without email.
        var d3 = dispatch.deliveryPerson();
        var guest = outcomes.outOrder(PLAIN, null, moderator, d1);
        var noEmail = outcomes.outOrder(PLAIN, notifications.customer(false).actor(), moderator, d3);
        notifications.drain();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), guest.id(), review.version(guest.id())));
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        StaffOrderIT.detail(outcomes.staffFailed(moderator, noEmail.id(), review.version(noEmail.id()), NOTE));
        assertThat(outcomes.events(noEmail.id(), "ORDER_DELIVERY_FAILED")).isOne();
        notifications.runOnce(t0());
        assertThat(NotificationTestApi.deliveries(api.database(), guest.tracking(), "ORDER_DELIVERED"))
                .as("SMS only: guest").extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS");
        assertThat(NotificationTestApi.deliveries(api.database(), noEmail.tracking(), "ORDER_DELIVERY_FAILED"))
                .as("SMS only: no email").extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS");

        // A rejected send keeps the outcome.
        var rejected = outcomes.outOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), rejected.id(),
                review.version(rejected.id())));
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(rejected.tracking(), "ORDER_DELIVERED", "SMS").state())
                .as("rejected send").isEqualTo("FAILED");
        assertThat(review.detail(moderator, rejected.id())).as("rejected send").containsEntry("status", DELIVERED);

        // A waiting notice counts in Ticket 53's backlog; the public probes stay minimal.
        var pending = outcomes.outOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        ControlledNotificationProviders.reset();
        outcomes.markFailed(d1, pending.id(), NOTE);
        Instant created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = 'ORDER_DELIVERY_FAILED'", OffsetDateTime.class, pending.id()).toInstant();
        Instant now = created.plus(Duration.ofMinutes(30));
        assertThat(api.application().bean(NotificationSignals.class).backlog(now, now).queued())
                .as("backlog").isEqualTo(Duration.between(created, now));
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
    }

    /** One command at a given Order version. */
    @FunctionalInterface
    private interface Versioned {
        HttpResponse<String> at(long version) throws Exception;
    }

    /**
     * {@code command} is stale one version below, accepted at the current version and stale when sent again; it adds
     * exactly one status row and one {@code eventType} outbox row.
     */
    private void acceptedOnce(String id, String eventType, Versioned command,
                              Consumer<HttpResponse<String>> accepted) throws Exception {
        long version = review.version(id);
        refused(id, () -> command.at(version - 1));
        int statusRows = outcomes.statusEvents(id).size();
        long events = outcomes.events(id, eventType);
        accepted.accept(command.at(version));
        refused(id, () -> command.at(version));
        assertThat(outcomes.statusEvents(id)).as("one status row").hasSize(statusRows + 1);
        assertThat(outcomes.events(id, eventType)).as("one " + eventType).isEqualTo(events + 1);
    }

    /** Each command answers {@code 409 STALE_UPDATE}; nothing is written. */
    @SafeVarargs
    private void refused(String id, Callable<HttpResponse<String>>... commands) throws Exception {
        long version = review.version(id);
        var before = collections.written(id);
        for (var command : commands) {
            assertError(command.call(), 409, "STALE_UPDATE");
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(version);
        }
    }

    private void notFound(String id, Callable<HttpResponse<String>> command) throws Exception {
        var before = collections.written(id);
        assertError(command.call(), 404, "NOT_FOUND");
        assertThat(collections.written(id)).as("nothing written").isEqualTo(before);
    }

    private static void absentForCustomers(HttpResponse<String> answer, List<String> secrets) {
        assertOmits("answer (absent for customers)", answer.body() + answer.headers().map(), secrets);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** Each {@code type} event was sent on SMS and email with exactly these texts to the customer. */
    private void expect(String tracking, String type, int events, String sms, String subject, String body,
                        NotificationTestApi.Customer customer) throws SQLException {
        String mobile = api.database().single("SELECT mobile FROM orders WHERE tracking_number = ?", String.class,
                tracking);
        var grouped = notifications.eventDeliveries(tracking, type);
        assertThat(grouped).as(type).hasSize(events);
        for (var deliveries : grouped) {
            assertThat(deliveries).extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS", "EMAIL");
            assertThat(deliveries).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
            assertThat(ControlledNotificationProviders.calls(deliveries.get(0).dedupeKey())).singleElement()
                    .satisfies(call -> {
                        assertThat(call.recipient()).isEqualTo(mobile);
                        assertThat(call.text()).isEqualTo(sms);
                    });
            assertThat(ControlledNotificationProviders.calls(deliveries.get(1).dedupeKey())).singleElement()
                    .satisfies(call -> {
                        assertThat(call.recipient()).isEqualTo(customer.email());
                        assertThat(call.subject()).isEqualTo(subject);
                        assertThat(call.text()).isEqualTo(body);
                    });
        }
    }

    /** The newest row of {@code type} was created at the Order's latest status change. */
    private void assertCreatedAtAudit(String orderId, String type) throws SQLException {
        var created = api.database().single("SELECT max(created_at) FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, orderId, type).toInstant();
        assertThat(created).isEqualTo(outcomes.statusEvents(orderId).getLast().at());
    }

    private String total(String orderId) throws SQLException {
        return api.database().single("SELECT original_total::text FROM orders WHERE id = ?::uuid", String.class,
                orderId);
    }

    /** One Order walked from pickup: the expected status rows, assignment rows and outbox rows, checked per step. */
    private final class Path {
        private final String id;
        private final List<String> snapshot;
        private final List<String> expected;
        private final long pickedUpVersion;
        private int assignments;
        private int steps;
        private DispatchTestApi.Person assignee;

        Path(ManualReviewTestApi.Placed order, DispatchTestApi.Person assignee) throws Exception {
            this.id = order.id();
            this.assignee = assignee;
            this.snapshot = outcomes.dispatchedSnapshot(id);
            this.pickedUpVersion = review.version(id);
            this.assignments = dispatch.assignmentRows(id).size();
            this.expected = new ArrayList<>(outcomes.statusEvents(id).stream()
                    .map(event -> event.transition() + "|" + event.actor() + "|" + event.note()).toList());
            assertThat(expected.getLast()).startsWith(READY + ">" + OUT + "|" + assignee.username());
        }

        void delivered(DispatchTestApi.Person by) throws Exception {
            step(OUT + ">" + DELIVERED, by.username(), null, "ORDER_DELIVERED",
                    () -> DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(by.session(), id,
                            review.version(id))));
        }

        void failed(DispatchTestApi.Person by, String note) throws Exception {
            step(OUT + ">" + FAILED, by.username(), note, "ORDER_DELIVERY_FAILED",
                    () -> outcomes.markFailed(by, id, note));
        }

        void retry(CatalogTestApi.Actor staff, DispatchTestApi.Person to) throws Exception {
            boolean moved = !to.username().equals(assignee.username());
            if (moved) assignments++;
            assignee = to;
            long version = review.version(id);
            step(FAILED + ">" + OUT, staff.username(), null, "ORDER_OUT_FOR_DELIVERY",
                    () -> outcomes.retried(staff, id, to));
            if (moved) {
                assertThat(dispatch.assignmentRows(id)).last().satisfies(row -> {
                    assertThat(row.deliveryPerson()).isEqualTo(to.username());
                    assertThat(row.actor()).isEqualTo(staff.username());
                    assertThat(row.orderVersion()).isEqualTo(version + 1);
                });
            }
        }

        /** The final status, version and history as staff see it. */
        void ends(String status) throws Exception {
            var shown = review.detail(moderator, id);
            assertThat(shown).containsEntry("status", status)
                    .containsEntry("version", (int) (pickedUpVersion + steps));
            assertThat(items(shown, "history")).last()
                    .satisfies(entry -> assertThat(entry).containsEntry("status", status));
        }

        private void step(String transition, String actor, String note, String eventType,
                          Callable<?> command) throws Exception {
            steps++;
            long version = review.version(id);
            long events = outcomes.events(id, eventType);
            int outbox = review.outboxEvents(id).size();
            command.call();
            expected.add(transition + "|" + actor + "|" + note);
            assertThat(outcomes.statusEvents(id)).extracting(event -> event.transition() + "|" + event.actor() + "|"
                    + event.note()).as("status rows in order").containsExactlyElementsOf(expected);
            assertThat(outcomes.statusEvents(id).getLast()).satisfies(event -> {
                assertThat(event.orderVersion()).isEqualTo(version + 1);
                assertThat(event.hasRequestId()).isTrue();
            });
            assertThat(review.version(id)).isEqualTo(version + 1);
            assertThat(outcomes.events(id, eventType)).as("one " + eventType).isEqualTo(events + 1);
            assertThat(review.outboxEvents(id)).as("one outbox row per transition").hasSize(outbox + 1);
            assertThat(outcomes.dispatchedSnapshot(id)).as("dispatched snapshot").isEqualTo(snapshot);
            assertThat(dispatch.assignmentRows(id)).hasSize(assignments);
            assertThat(dispatch.assignee(id)).isEqualTo(assignee.username());
        }
    }
}
