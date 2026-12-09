package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-01 (K1–K4, K9, K10, K13, K16; AC1, AC3) on real PostgreSQL with Orders placed over HTTP. {@code ready}
 * assigns an eligible DeliveryPerson and moves {@code CONFIRMED → READY_FOR_DELIVERY} with one status change and one
 * assignment row, ignoring a pending review (a, c); every other status, version or target is {@code 409} with nothing
 * written (b); reassignment keeps the status and records an assignment row only (d); the assignee's pickup records the
 * dispatched snapshot (e); approve and reject still work while Ready (f) and nothing works after dispatch (g); customer,
 * guest and staff guest-search views read the new statuses with unchanged keys and no assignee data (h).
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-40-01 ready, reassign and pickup (@cross-34-40, @cross-33-40, @cross-30-40)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchIT {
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
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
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

    // IT-40-01: a Ready
    @Test
    void markReadyAssignsTheDeliveryPersonWithOneStatusChangeAndOneAssignment() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.confirmed(PLAIN, null, moderator).id();
        long version = review.version(id);
        var money = review.moneyFingerprint(id);
        var outbox = review.outboxEvents(id);

        var shown = StaffOrderIT.detail(dispatch.ready(moderator, id, version, d1.id()));
        assertThat(shown).containsEntry("status", READY).containsEntry("version", (int) version + 1);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", d1.username())
                .containsEntry("eligible", true);
        assertThat(items(shown, "assignments")).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("deliveryPerson", d1.username()).containsEntry("actor", moderator.username()));
        assertThat(items(shown, "history")).last().satisfies(entry -> assertThat(entry)
                .containsEntry("status", READY).containsEntry("actor", moderator.username()));

        assertThat(review.statusChanges(id)).containsExactly("PLACED>CONFIRMED", "CONFIRMED>READY_FOR_DELIVERY");
        var change = dispatch.statusRow(id, READY);
        assertThat(change.actor()).isEqualTo(moderator.username());
        assertThat(change.orderVersion()).isEqualTo(version + 1);
        assertThat(dispatch.assignmentRows(id)).singleElement().satisfies(row -> {
            assertThat(row.deliveryPerson()).isEqualTo(d1.username());
            assertThat(row.actor()).isEqualTo(moderator.username());
            assertThat(row.hasRequestId()).isTrue();
            assertThat(row.orderVersion()).isEqualTo(version + 1);
            assertThat(row.at()).isEqualTo(change.at());
        });
        assertThat(dispatch.assignee(id)).isEqualTo(d1.username());
        assertThat(dispatch.dispatchedRevision(id)).isNull();
        assertThat(review.moneyFingerprint(id)).as("money unchanged").isEqualTo(money);
        assertThat(review.outboxEvents(id)).as("no notice at Ready").isEqualTo(outbox);
        assertThat(review.findInQueue(moderator, "?status=" + READY, id)).as("in the staff Ready filter").isNotNull();
        assertThat(review.findInQueue(moderator, "?status=CONFIRMED", id)).as("left the Confirmed filter").isNull();
    }

    // IT-40-01: b Ready refused (single cause each, at the current version otherwise)
    @Test
    void readyIsRefusedForEveryOtherStatusVersionOrTargetAndWritesNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();

        // Targets: Customer, Moderator, Admin, a demoted and a closure-requested DeliveryPerson, an unknown id.
        var customer = dispatch.person("CUSTOMER");
        var staff = dispatch.person("MODERATOR");
        var demoted = dispatch.deliveryPerson();
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        var closing = dispatch.deliveryPerson();
        dispatch.accountState(closing.id(), "CLOSURE_REQUESTED");
        var before = dispatch.written(confirmed);
        long version = review.version(confirmed);
        for (UUID target : List.of(customer.id(), staff.id(), admin.userId(), demoted.id(), closing.id(),
                UUID.randomUUID())) {
            assertError(dispatch.ready(moderator, confirmed, version, target), 409, "STALE_UPDATE");
        }
        assertError(dispatch.ready(moderator, confirmed, version + 1, d1.id()), 409, "STALE_UPDATE");
        assertError(dispatch.ready(moderator, confirmed, version - 1, d1.id()), 409, "STALE_UPDATE");
        assertThat(dispatch.written(confirmed)).as("refused targets and versions write nothing").isEqualTo(before);

        // Statuses: PLACED, READY_FOR_DELIVERY, OUT_FOR_DELIVERY, CANCELLED.
        String placed = review.plain(null).id();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String out = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        dispatch.pickedUp(d1, out);
        String cancelled = review.flagged(null).id();
        assertThat(review.reject(moderator, cancelled, review.version(cancelled), REASON).statusCode()).isEqualTo(200);
        for (String id : List.of(placed, ready, out, cancelled)) {
            var written = dispatch.written(id);
            assertError(dispatch.ready(moderator, id, review.version(id), d2.id()), 409, "STALE_UPDATE");
            assertThat(dispatch.written(id)).as("refused status writes nothing").isEqualTo(written);
        }

        var picker = dispatch.pickerUsernames(moderator);
        assertThat(picker).contains(d1.username(), d2.username()).doesNotContain(customer.username(),
                staff.username(), admin.username(), moderator.username(), demoted.username(), closing.username());
        assertThat(dispatch.pickerUsernames(admin)).isEqualTo(picker);

        // Positive control: the same command with the cause corrected.
        assertThat(StaffOrderIT.detail(dispatch.ready(moderator, confirmed, version, d1.id())))
                .containsEntry("status", READY);
    }

    // IT-40-01: c Ready ignores a pending review
    @Test
    void readyDoesNotWaitForAPendingReview() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = dispatch.readyOrder(FLAGGED, null, moderator, d1);
        assertThat(review.detail(moderator, order.id())).containsEntry("status", READY)
                .containsEntry("review", "PENDING");
        assertThat(review.reviewRows(order.id())).isEmpty();
    }

    // IT-40-01: d Reassign
    @Test
    void reassignmentKeepsTheStatusAndRecordsOnlyAnAssignment() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        var changes = review.statusChanges(id);
        var outbox = review.outboxEvents(id);

        var shown = StaffOrderIT.detail(dispatch.assignment(admin, id, version, d2.id()));
        assertThat(shown).containsEntry("status", READY).containsEntry("version", (int) version + 1);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", d2.username())
                .containsEntry("eligible", true);
        assertThat(items(shown, "assignments")).extracting(entry -> entry.get("deliveryPerson"))
                .containsExactly(d1.username(), d2.username());
        assertThat(dispatch.assignmentRows(id)).hasSize(2).last().satisfies(row -> {
            assertThat(row.deliveryPerson()).isEqualTo(d2.username());
            assertThat(row.actor()).isEqualTo(admin.username());
            assertThat(row.hasRequestId()).isTrue();
            assertThat(row.orderVersion()).isEqualTo(version + 1);
        });
        assertThat(review.statusChanges(id)).as("no status row").isEqualTo(changes);
        assertThat(review.outboxEvents(id)).as("no notice").isEqualTo(outbox);

        // Refused: the same assignee, a Moderator, and the CONFIRMED and OUT_FOR_DELIVERY statuses.
        var after = dispatch.written(id);
        var staff = dispatch.person("MODERATOR");
        assertError(dispatch.assignment(moderator, id, version + 1, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, id, version + 1, staff.id()), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).isEqualTo(after);
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        String out = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        dispatch.pickedUp(d1, out);
        for (String other : List.of(confirmed, out)) {
            var written = dispatch.written(other);
            assertError(dispatch.assignment(moderator, other, review.version(other), d2.id()), 409, "STALE_UPDATE");
            assertThat(dispatch.written(other)).isEqualTo(written);
        }

        // No unassign, back-to-Confirmed or staff pickup route exists (the full inventory is IT-34-04's).
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()).collect(Collectors.toSet());
        assertThat(routes).noneMatch(path -> path.contains("unassign") || path.contains("unready")
                || path.startsWith(CheckoutApi.STAFF_ORDERS) && path.endsWith("/pickup"));
    }

    // IT-40-01: e Pickup
    @Test
    void theAssigneesPickupRecordsTheDispatchedSnapshotOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);

        var item = DispatchTestApi.deliveryItem(dispatch.pickup(d1.session(), id, version));
        assertThat(item).containsEntry("id", id).containsEntry("status", OUT).containsEntry("pickupAllowed", false)
                .containsEntry("version", (int) version + 1);
        var change = dispatch.statusRow(id, OUT);
        assertThat(change.actor()).isEqualTo(d1.username());
        assertThat(change.hasRequestId()).isTrue();
        assertThat(change.orderVersion()).isEqualTo(version + 1);
        assertThat(dispatch.dispatchedRevision(id)).isEqualTo(review.contentsRevision(id));
        assertThat(dispatch.dispatchedAt(id)).isEqualTo(change.at());

        var written = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, version), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d1.session(), id, version + 1), 409, "STALE_UPDATE");
        assertThat(dispatch.written(id)).as("a replay writes nothing").isEqualTo(written);
        assertThat(review.statusChanges(id)).containsOnlyOnce("READY_FOR_DELIVERY>OUT_FOR_DELIVERY");
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
        assertThat(review.findInQueue(moderator, "?status=" + READY, id)).as("left the staff Ready filter").isNull();
    }

    // IT-40-01: f Review in Ready (K10)
    @Test
    void approveAndRejectStillWorkWhileReady() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String f2 = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        assertThat(dispatch.item(d1.session(), READY, f2)).containsEntry("pickupAllowed", false);
        long version = review.version(f2);
        var approved = StaffOrderIT.detail(review.approve(moderator, f2, version));
        assertThat(approved).containsEntry("status", READY).containsEntry("review", "APPROVED")
                .containsEntry("version", (int) version + 1);
        assertThat(dispatch.item(d1.session(), READY, f2)).containsEntry("pickupAllowed", true)
                .containsEntry("version", (int) version + 1);

        String f3 = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, f3)).as("a pending Ready Order is in the Review queue")
                .isNotNull();
        assertThat(dispatch.listed(d1.session(), READY)).contains(f3);
        var rejected = StaffOrderIT.detail(review.reject(admin, f3, review.version(f3), REASON));
        assertThat(rejected).containsEntry("status", "CANCELLED").containsEntry("review", "REJECTED");
        assertThat(object(rejected.get("deliveryPerson"))).as("the assignee is kept for history")
                .containsEntry("username", d1.username());
        assertThat(review.statusChanges(f3)).last().isEqualTo("READY_FOR_DELIVERY>CANCELLED");
        assertThat(dispatch.listed(d1.session(), READY)).contains(f2).doesNotContain(f3);
        assertThat(dispatch.listed(d1.session(), OUT)).doesNotContain(f3);
    }

    // IT-40-01: g After dispatch
    @Test
    void nothingHereChangesAnOrderAfterDispatch() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(APPROVED, null, moderator, d1).id();
        dispatch.pickedUp(d1, id);
        // Test-only Ticket 39 stand-in: a new contents revision makes the review PENDING again.
        review.setContentsRevision(id, review.contentsRevision(id) + 1);
        long version = review.version(id);
        var before = dispatch.written(id);
        var reviews = review.reviewRows(id);

        assertError(review.approve(moderator, id, version), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, id, version, REASON), 409, "STALE_UPDATE");
        assertError(dispatch.ready(moderator, id, version, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, id, version, d2.id()), 409, "STALE_UPDATE");

        assertThat(dispatch.written(id)).as("no review, status or outbox row").isEqualTo(before);
        assertThat(review.reviewRows(id)).isEqualTo(reviews);
        assertThat(review.version(id)).isEqualTo(version);
        assertThat(review.detail(moderator, id)).containsEntry("status", OUT);
    }

    // IT-40-01: h Customer views (K13; Tickets 33, 30, 44)
    @Test
    void customerGuestAndSearchViewsReadTheNewStatusesWithoutAssigneeData() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false).actor();
        var account = dispatch.confirmed(PLAIN, customer, moderator);
        var guest = dispatch.confirmed(PLAIN, null, moderator);
        var secrets = List.of(d1.username(), d1.id().toString(), moderator.username());

        for (String expected : List.of(READY, OUT)) {
            if (expected.equals(READY)) {
                dispatch.markReady(account, moderator, d1);
                dispatch.markReady(guest, moderator, d1);
            } else {
                dispatch.pickedUp(d1, account.id());
                dispatch.pickedUp(d1, guest.id());
            }
            var history = checkout.history(customer, "");
            assertThat(items(OrderHistoryIT.page(history), "items"))
                    .filteredOn(item -> account.id().equals(item.get("id"))).singleElement()
                    .satisfies(item -> assertThat(item).containsEntry("status", expected));
            assertOmits(history, secrets);
            var detail = checkout.detail(customer, account.id());
            assertThat(OrderHistoryIT.detail(detail)).containsEntry("status", expected);
            assertOmits(detail, secrets);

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
            assertOmits(search, List.of(d1.username(), d1.id().toString()));
        }
    }
}
