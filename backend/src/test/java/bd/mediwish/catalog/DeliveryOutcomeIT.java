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
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-01 (AC1–AC3) on real PostgreSQL with Orders placed over HTTP: the assignee records Delivered (a) or a
 * failed attempt with a stripped note (b); staff retry to the same or another eligible person (c) and record Returned
 * (d); every other status (e), a terminal Order (f) and a stale version (g) are refused with nothing written; customer,
 * guest and staff guest-search views read the new statuses with no note or assignee (h); the staff Failed filter (i);
 * staff record a failed attempt only for an ineligible assignee (j); a retry target must be eligible (k).
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-41-01 delivery outcomes contract (@cross-34-41, @cross-37-41, @cross-40-41, @cross-33-41, "
        + "@cross-30-41, @cross-44-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeIT {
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
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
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

    // IT-41-01: a Delivered
    @Test
    void theAssigneeRecordsDeliveredWithOneStatusRowAndNothingElseChanged() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var snapshot = outcomes.dispatchedSnapshot(id);
        var assignments = dispatch.assignmentRows(id);
        var money = review.moneyFingerprint(id);

        var item = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), id, version));
        assertThat(item).containsEntry("status", DELIVERED).containsEntry("version", (int) version + 1)
                .containsEntry("pickupAllowed", false).containsEntry("previousAttempt", null);

        var last = outcomes.statusEvents(id).getLast();
        assertThat(last.transition()).isEqualTo(OUT + ">" + DELIVERED);
        assertThat(last.actor()).isEqualTo(d1.username());
        assertThat(last.note()).isNull();
        assertThat(last.hasRequestId()).isTrue();
        assertThat(last.orderVersion()).isEqualTo(version + 1);
        assertThat(dispatch.assignee(id)).isEqualTo(d1.username());
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
        assertThat(dispatch.assignmentRows(id)).isEqualTo(assignments);
        assertThat(review.moneyFingerprint(id)).isEqualTo(money);
        var shown = review.detail(moderator, id);
        assertThat(shown).containsEntry("status", DELIVERED);
        assertThat(object(shown.get("payment"))).containsEntry("state", "NOT_COLLECTED").containsEntry("collected", "0.00");
        assertThat(items(shown, "history")).last().satisfies(entry -> assertThat(entry)
                .containsEntry("status", DELIVERED).containsEntry("actor", d1.username()).containsEntry("note", null));
    }

    // IT-41-01: b Failed
    @Test
    void theAssigneeRecordsAFailedAttemptWithTheStrippedNote() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var snapshot = outcomes.dispatchedSnapshot(id);

        var item = DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), id, version, "  " + NOTE + "\n "));
        assertThat(item).containsEntry("status", FAILED).containsEntry("version", (int) version + 1);

        var last = outcomes.statusEvents(id).getLast();
        assertThat(last.transition()).isEqualTo(OUT + ">" + FAILED);
        assertThat(last.actor()).isEqualTo(d1.username());
        assertThat(last.note()).isEqualTo(NOTE);
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
        assertThat(items(review.detail(moderator, id), "history")).last().satisfies(entry -> assertThat(entry)
                .containsEntry("status", FAILED).containsEntry("actor", d1.username()).containsEntry("note", NOTE));
    }

    // IT-41-01: c Retry
    @Test
    void staffRetryToTheSameOrAnotherEligiblePersonKeepsTheDispatchedSnapshot() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String p2 = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        String p4 = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        var snapshot2 = outcomes.dispatchedSnapshot(p2);
        var snapshot4 = outcomes.dispatchedSnapshot(p4);
        var assignments2 = dispatch.assignmentRows(p2);
        int assignments4 = dispatch.assignmentRows(p4).size();

        outcomes.retried(moderator, p2, d1);
        assertThat(dispatch.assignmentRows(p2)).as("same person: no assignment row").isEqualTo(assignments2);
        assertThat(outcomes.statusEvents(p2).getLast()).satisfies(event -> {
            assertThat(event.transition()).isEqualTo(FAILED + ">" + OUT);
            assertThat(event.actor()).isEqualTo(moderator.username());
            assertThat(event.note()).isNull();
        });
        assertThat(outcomes.dispatchedSnapshot(p2)).isEqualTo(snapshot2);
        // Staff History follows the Order version, not the clock: a retry stamped before the failure still ends it.
        api.database().update("UPDATE order_status_changes SET occurred_at = occurred_at - interval '1 hour' "
                + "WHERE order_id = ?::uuid AND order_version = ?", p2, review.version(p2));
        assertThat(items(review.detail(moderator, p2), "history")).last()
                .satisfies(entry -> assertThat(entry).containsEntry("status", OUT));

        long v4 = review.version(p4);
        outcomes.retried(admin, p4, d2);
        assertThat(dispatch.assignee(p4)).isEqualTo(d2.username());
        assertThat(dispatch.assignmentRows(p4)).hasSize(assignments4 + 1).last().satisfies(row -> {
            assertThat(row.deliveryPerson()).isEqualTo(d2.username());
            assertThat(row.actor()).isEqualTo(admin.username());
            assertThat(row.orderVersion()).isEqualTo(v4 + 1);
        });
        assertThat(outcomes.dispatchedSnapshot(p4)).isEqualTo(snapshot4);
        assertError(outcomes.delivered(d1.session(), p4, v4 + 1), 404, "NOT_FOUND");
        var listed = dispatch.item(d2.session(), OUT, p4);
        assertThat(DeliveryOutcomeTestApi.expectOutcomeItem(listed).get("previousAttempt")).isNotNull();
        assertThat(object(listed.get("previousAttempt"))).containsEntry("note", NOTE);

        var delivered = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), p2, review.version(p2)));
        assertThat(delivered).containsEntry("status", DELIVERED);
    }

    // IT-41-01: d Returned
    @Test
    void staffRecordReturnedFromAFailedAttempt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (var staff : List.of(admin, moderator)) {
            String id = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
            long version = review.version(id);
            var snapshot = outcomes.dispatchedSnapshot(id);
            var shown = StaffOrderIT.detail(outcomes.returned(staff, id, version));
            assertThat(shown).containsEntry("status", RETURNED).containsEntry("version", (int) version + 1);
            assertThat(outcomes.statusEvents(id).getLast()).satisfies(event -> {
                assertThat(event.transition()).isEqualTo(FAILED + ">" + RETURNED);
                assertThat(event.actor()).isEqualTo(staff.username());
                assertThat(event.note()).isNull();
            });
            assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
            assertThat(dispatch.assignee(id)).isEqualTo(d1.username());
        }
    }

    // IT-41-01: e Wrong status
    @Test
    void everyCommandOnAWrongStatusIsStaleWithNothingWritten() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String failed = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();

        for (String id : List.of(ready, failed)) {
            long v = review.version(id);
            refused(id, () -> outcomes.delivered(d1.session(), id, v), () -> outcomes.failed(d1.session(), id, v,
                    NOTE));
        }
        for (String id : List.of(confirmed, ready, out)) {
            long v = review.version(id);
            refused(id, () -> outcomes.retry(moderator, id, v, d2.id()), () -> outcomes.returned(moderator, id, v));
        }
        // Staff failed with an ineligible assignee, so only the status refuses.
        var d3 = dispatch.deliveryPerson();
        String readyD3 = dispatch.readyOrder(PLAIN, null, moderator, d3).id();
        String failedD3 = outcomes.failedOrder(PLAIN, null, moderator, d3).id();
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        for (String id : List.of(readyD3, failedD3)) {
            long v = review.version(id);
            refused(id, () -> outcomes.staffFailed(moderator, id, v, NOTE));
        }
        // Positive controls on the right status.
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), out, review.version(out)));
        StaffOrderIT.detail(outcomes.returned(moderator, failed, review.version(failed)));
        StaffOrderIT.detail(outcomes.retry(moderator, failedD3, review.version(failedD3), d2.id()));
    }

    // IT-41-01: f Terminal
    @Test
    void nothingMovesADeliveredOrReturnedOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String delivered = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered, review.version(delivered)));
        String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        StaffOrderIT.detail(outcomes.returned(moderator, returned, review.version(returned)));

        for (String id : List.of(delivered, returned)) {
            long v = review.version(id);
            refused(id, () -> outcomes.delivered(d1.session(), id, v),
                    () -> outcomes.failed(d1.session(), id, v, NOTE), () -> outcomes.retry(moderator, id, v, d2.id()),
                    () -> outcomes.returned(moderator, id, v), () -> dispatch.ready(moderator, id, v, d2.id()),
                    () -> dispatch.assignment(moderator, id, v, d2.id()),
                    () -> checkout.staffConfirm(moderator, id, Map.of("version", v)),
                    () -> review.approve(moderator, id, v), () -> review.reject(moderator, id, v, "Synthetic"));
            var before = outcomes.written(id);
            assertError(dispatch.pickup(d1.session(), id, v), 404, "NOT_FOUND");
            assertThat(outcomes.written(id)).isEqualTo(before);
        }
        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        for (String id : List.of(delivered, returned)) {
            long v = review.version(id);
            refused(id, () -> outcomes.staffFailed(moderator, id, v, NOTE));
        }
    }

    // IT-41-01: g Stale version
    @Test
    void eachNewCommandOneVersionBelowIsStaleThenAcceptedAtTheCurrentVersion() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long ov = review.version(out);
        refused(out, () -> outcomes.delivered(d1.session(), out, ov - 1),
                () -> outcomes.failed(d1.session(), out, ov - 1, NOTE));
        DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), out, ov, NOTE));
        long fv = review.version(out);
        refused(out, () -> outcomes.retry(moderator, out, fv - 1, d2.id()),
                () -> outcomes.returned(moderator, out, fv - 1));
        StaffOrderIT.detail(outcomes.retry(moderator, out, fv, d2.id()));
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d2.session(), out, fv + 1));

        var d3 = dispatch.deliveryPerson();
        String staffFailed = outcomes.outOrder(PLAIN, null, moderator, d3).id();
        dispatch.accountState(d3.id(), "CLOSURE_REQUESTED");
        long sv = review.version(staffFailed);
        refused(staffFailed, () -> outcomes.staffFailed(moderator, staffFailed, sv - 1, NOTE));
        StaffOrderIT.detail(outcomes.staffFailed(moderator, staffFailed, sv, NOTE));
        StaffOrderIT.detail(outcomes.returned(moderator, staffFailed, sv + 1));
    }

    // IT-41-01: h Customer views (Tickets 33, 30, 44)
    @Test
    void customerGuestAndSearchViewsReadTheOutcomeStatusesWithoutNoteOrAssignee() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false).actor();
        String secretNote = "Synthetic secret note for customer view";
        var secrets = List.of(d1.username(), d1.id().toString(), moderator.username(), secretNote);
        var delivered = outcomes.outOrder(PLAIN, customer, moderator, d1);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        var failed = outcomes.outOrder(PLAIN, customer, moderator, d1);
        outcomes.markFailed(d1, failed.id(), secretNote);
        var returned = outcomes.outOrder(PLAIN, customer, moderator, d1);
        outcomes.markFailed(d1, returned.id(), secretNote);
        StaffOrderIT.detail(outcomes.returned(moderator, returned.id(), review.version(returned.id())));

        var history = checkout.history(customer, "");
        assertOmits(history, secrets);
        for (var expected : Map.of(delivered.id(), DELIVERED, failed.id(), FAILED, returned.id(), RETURNED)
                .entrySet()) {
            assertThat(items(OrderHistoryIT.page(history), "items"))
                    .filteredOn(item -> expected.getKey().equals(item.get("id"))).singleElement()
                    .satisfies(item -> assertThat(item).containsEntry("status", expected.getValue()));
            var detail = checkout.detail(customer, expected.getKey());
            assertThat(OrderHistoryIT.detail(detail)).containsEntry("status", expected.getValue());
            assertOmits(detail, secrets);
        }

        var guest = outcomes.outOrder(PLAIN, null, moderator, d1);
        for (String expected : List.of(FAILED, OUT, DELIVERED)) {
            long v = review.version(guest.id());
            switch (expected) {
                case FAILED -> outcomes.markFailed(d1, guest.id(), secretNote);
                case OUT -> outcomes.retried(moderator, guest.id(), d1);
                default -> DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), guest.id(), v));
            }
            var tracked = review.customerView(guest);
            assertThat(GuestOrderTrackingIT.tracked(tracked)).containsEntry("status", expected);
            assertOmits(tracked, secrets);
            var search = checkout.staffGuestSearch(moderator, Map.of("trackingNumber", guest.tracking()));
            assertThat(search.statusCode()).isEqualTo(200);
            assertThat(items(bd.mediwish.testsupport.ApiAssertions.json(search), "items")).singleElement()
                    .satisfies(item -> {
                        assertThat(item.keySet()).containsExactly("id", "trackingNumber", "placedAt", "recipientName",
                                "mobile", "status", "total");
                        assertThat(item).containsEntry("status", expected);
                    });
            assertOmits(search, List.of(d1.username(), d1.id().toString(), secretNote));
        }
    }

    // IT-41-01: i Staff queue
    @Test
    void theStaffFailedFilterListsAFailedOrderUntilItIsRetried() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        var listed = review.queueItem(moderator, "?status=" + FAILED, id);
        assertThat(listed).as("in the Failed filter").isNotNull();
        assertThat(listed.keySet()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "cancellationRequested", "review", "paymentMethod", "total");
        assertThat(listed).containsEntry("status", FAILED);
        outcomes.retried(moderator, id, d1);
        assertThat(review.findInQueue(moderator, "?status=" + FAILED, id)).as("gone after retry").isNull();
        for (String bad : List.of("failed_delivery", DELIVERED, RETURNED)) {
            assertError(api.send("GET", CheckoutApi.STAFF_ORDERS + "?status=" + bad, moderator, null), 400,
                    "INVALID_REQUEST");
        }
    }

    // IT-41-01: j Staff failed (OD3)
    @Test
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
        }
        long v7 = review.version(p7);
        refused(p7, () -> outcomes.staffFailed(moderator, p7, v7, NOTE));
    }

    // IT-41-01: k Retry target
    @Test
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

    // IT-41-01: e/f/g/j/k, nothing written for each refused command
    @SafeVarargs
    private void refused(String id, Callable<HttpResponse<String>>... commands) throws Exception {
        long version = review.version(id);
        var before = outcomes.written(id);
        for (var command : commands) {
            assertError(command.call(), 409, "STALE_UPDATE");
            assertThat(outcomes.written(id)).as("nothing written").isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(version);
        }
    }
}
