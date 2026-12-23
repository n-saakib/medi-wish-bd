package bd.mediwish.catalog;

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
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 (K1–K4, K9, K10, K13, K16, K17, K20; AC1, AC3) on real PostgreSQL with Orders placed over HTTP, the worker
 * run by hand. {@code ready} assigns an eligible DeliveryPerson and moves {@code CONFIRMED → READY_FOR_DELIVERY} with
 * one status change and one assignment row; every other status, version or target is {@code 409} with nothing written;
 * reassignment keeps the status and records an assignment row only; only the assignee's pickup records the dispatched
 * snapshot, once; approve and reject still work while Ready; customer, guest and staff guest-search views read the new
 * statuses without assignee data; foreign, unknown and malformed ids are one {@code 404}; the pickup sends one notice
 * with the exact texts and never to a DeliveryPerson; no log holds a reason, recipient, contents, password or token of
 * a review or dispatch.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-40-01 ready, reassign and pickup (@cross-34-40, @cross-33-40, @cross-30-40)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchIT {
    private static final String REASON = "Synthetic: prescription missing";
    private static final String PICKUP_NOTICE = "ORDER_OUT_FOR_DELIVERY";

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

    // IT-40-01: b Ready and reassignment refused (single cause each, at the current version otherwise)
    @Test
    void readyAndAssignmentAreRefusedForEveryOtherStatusVersionOrTarget() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long cv = review.version(confirmed);
        long rv = review.version(ready);

        var customer = dispatch.person("CUSTOMER");
        var staff = dispatch.person("MODERATOR");
        var demoted = dispatch.deliveryPerson();
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        var closing = dispatch.deliveryPerson();
        dispatch.accountState(closing.id(), "CLOSURE_REQUESTED");
        var targets = new LinkedHashMap<String, UUID>();
        targets.put("a Customer", customer.id());
        targets.put("a Moderator", staff.id());
        targets.put("an Admin", admin.userId());
        targets.put("a demoted DeliveryPerson", demoted.id());
        targets.put("a closing account", closing.id());
        targets.put("an unknown id", UUID.randomUUID());
        for (var target : targets.entrySet()) {
            refused("ready to " + target.getKey(), confirmed,
                    () -> dispatch.ready(moderator, confirmed, cv, target.getValue()));
            refused("assignment to " + target.getKey(), ready,
                    () -> dispatch.assignment(moderator, ready, rv, target.getValue()));
        }
        refused("assignment to the assignee", ready, () -> dispatch.assignment(moderator, ready, rv, d1.id()));
        for (long off : new long[]{-1, 1}) {
            refused("ready at version " + off, confirmed, () -> dispatch.ready(moderator, confirmed, cv + off, d1.id()));
            refused("assignment at version " + off, ready,
                    () -> dispatch.assignment(moderator, ready, rv + off, d2.id()));
        }

        // Statuses; Out or later is DeliveryOutcomeIT's table of commands on a wrong status.
        String placed = review.plain(null).id();
        String cancelled = review.flagged(null).id();
        assertThat(review.reject(moderator, cancelled, review.version(cancelled), REASON).statusCode()).isEqualTo(200);
        for (String id : List.of(placed, ready, cancelled)) {
            long version = review.version(id);
            refused("ready of " + review.detail(moderator, id).get("status"), id,
                    () -> dispatch.ready(moderator, id, version, d2.id()));
        }
        for (String id : List.of(placed, confirmed, cancelled)) {
            long version = review.version(id);
            refused("assignment of " + review.detail(moderator, id).get("status"), id,
                    () -> dispatch.assignment(moderator, id, version, d2.id()));
        }

        // An additional field.
        var written = List.of(dispatch.written(confirmed), dispatch.written(ready));
        var readyBody = new LinkedHashMap<>(DispatchTestApi.readyBody(cv, d2.id()));
        readyBody.put("actor", moderator.userId().toString());
        assertError(dispatch.ready(moderator, confirmed, readyBody), 400, "INVALID_REQUEST");
        var assignmentBody = new LinkedHashMap<>(DispatchTestApi.readyBody(rv, d2.id()));
        assignmentBody.put("actor", moderator.userId().toString());
        assertError(dispatch.assignment(moderator, ready, assignmentBody), 400, "INVALID_REQUEST");
        assertThat(List.of(dispatch.written(confirmed), dispatch.written(ready))).isEqualTo(written);

        var picker = dispatch.pickerUsernames(moderator);
        assertThat(picker).contains(d1.username(), d2.username()).doesNotContain(customer.username(),
                staff.username(), admin.username(), moderator.username(), demoted.username(), closing.username());
        assertThat(dispatch.pickerUsernames(admin)).isEqualTo(picker);

        // Positive controls: the same commands with an eligible person at the current version.
        assertThat(StaffOrderIT.detail(dispatch.ready(moderator, confirmed, cv, d1.id())))
                .containsEntry("status", READY);
        assertThat(StaffOrderIT.detail(dispatch.assignment(moderator, ready, rv, d2.id())))
                .containsEntry("status", READY);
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

        // The old assignee is outside the Order's visibility at either version; the new one picks up.
        var after = dispatch.written(id);
        assertError(dispatch.pickup(d1.session(), id, version), 404, "NOT_FOUND");
        assertError(dispatch.pickup(d1.session(), id, version + 1), 404, "NOT_FOUND");
        assertThat(dispatch.written(id)).isEqualTo(after);
        assertThat(dispatch.listed(d1.session(), READY)).doesNotContain(id);
        dispatch.pickedUp(d2, id);
        assertThat(dispatch.assignmentRows(id)).hasSize(2);

        // No unassign, back-to-Confirmed or staff pickup route exists (the full inventory is IT-34-04's).
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()).collect(Collectors.toSet());
        assertThat(routes).noneMatch(path -> path.contains("unassign") || path.contains("unready")
                || path.startsWith(CheckoutApi.STAFF_ORDERS) && path.endsWith("/pickup"));
    }

    // IT-40-01: e Pickup, by the assignee only
    @Test
    void theAssigneesPickupRecordsTheDispatchedSnapshotOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        assertThat(dispatch.item(d1.session(), READY, id)).as("before").containsEntry("pickupAllowed", true);
        assertThat(review.reviewRows(id)).as("before").isEmpty();

        var before = dispatch.written(id);
        for (var other : List.of(d2.session(), moderator, admin)) {
            assertError(dispatch.pickup(other, id, version), 404, "NOT_FOUND");
        }
        assertError(dispatch.pickup(d1.session(), id, version - 1), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d1.session(), id, version + 1), 409, "STALE_UPDATE");
        var extra = new LinkedHashMap<>(DispatchTestApi.pickupBody(version));
        extra.put("actor", d1.id().toString());
        assertError(dispatch.pickup(d1.session(), id, extra), 400, "INVALID_REQUEST");
        assertThat(dispatch.written(id)).as("refused pickups write nothing").isEqualTo(before);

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
        var written = dispatch.written(f3);
        assertError(dispatch.pickup(d1.session(), f3, review.version(f3)), 404, "NOT_FOUND");
        assertThat(dispatch.written(f3)).isEqualTo(written);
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
            assertThat(items(json(search), "items")).singleElement()
                    .satisfies(item -> {
                        assertThat(item.keySet()).containsExactly("id", "trackingNumber", "placedAt", "recipientName",
                                "mobile", "status", "total");
                        assertThat(item).containsEntry("status", expected);
                    });
            assertOmits(search, List.of(d1.username(), d1.id().toString()));
        }
    }

    // IT-40-05: identical 404s
    @Test
    @Tag("security")
    @DisplayName("IT-40-05 dispatch security (@cross-03-40, @cross-08-40)")
    void outsideVisibilityUnknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        long version = review.version(ready);
        long cv = review.version(confirmed);
        var before = dispatch.written(ready);
        var confirmedBefore = dispatch.written(confirmed);

        // The legitimate actor with the upper-cased real id: not canonical, so 404.
        assertError(dispatch.pickup(d1.session(), ready.toUpperCase(Locale.ROOT), version), 404, "NOT_FOUND");

        var pickups = new ArrayList<HttpResponse<String>>();
        for (String path : List.of(ready, UUID.randomUUID().toString(), "not-a-uuid",
                ready.toUpperCase(Locale.ROOT))) {
            var answer = dispatch.pickup(d2.session(), path, version);
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(ready));
            pickups.add(answer);
        }
        assertThat(pickups).extracting(DispatchIT::withoutRequestId).containsOnly(withoutRequestId(
                pickups.getFirst()));

        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        assertError(detail404, 404, "NOT_FOUND");
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            for (var answer : List.of(dispatch.ready(moderator, path, 1, d1.id()),
                    dispatch.assignment(moderator, path, 1, d2.id()))) {
                assertError(answer, 404, "NOT_FOUND");
                assertThat(withoutRequestId(answer)).as("as the Ticket 34 detail 404")
                        .isEqualTo(withoutRequestId(detail404));
            }
        }
        for (var answer : List.of(dispatch.ready(moderator, confirmed.toUpperCase(Locale.ROOT), cv, d2.id()),
                dispatch.assignment(moderator, ready.toUpperCase(Locale.ROOT), version, d2.id()))) {
            assertError(answer, 404, "NOT_FOUND");
            assertThat(withoutRequestId(answer)).as("upper-cased real id as the Ticket 34 detail 404")
                    .isEqualTo(withoutRequestId(detail404));
        }
        assertThat(dispatch.written(ready)).isEqualTo(before);
        assertThat(dispatch.written(confirmed)).isEqualTo(confirmedBefore);
        assertThat(StaffOrderIT.detail(dispatch.ready(moderator, confirmed, cv, d2.id())))
                .containsEntry("status", READY);                               // positive controls
        dispatch.pickedUp(d1, ready);
    }

    // IT-40-09: one intent at pickup, exact texts on SMS and email, none at ready or reassignment (K20; AC3)
    @Test
    @DisplayName("IT-40-09 pickup notice (@cross-26-40, @cross-53-40)")
    void thePickupWritesOneIntentSentWithTheExactTexts() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = dispatch.readyOrder(PLAIN, customer.actor(), moderator, d1);
        assertThat(dispatch.outForDeliveryEvents(order.id())).as("none at ready").isZero();
        assertThat(dispatch.assignment(moderator, order.id(), review.version(order.id()), d2.id()).statusCode())
                .isEqualTo(200);
        assertThat(dispatch.outForDeliveryEvents(order.id())).as("none at reassignment").isZero();
        var noEmail = dispatch.readyOrder(PLAIN, notifications.customer(false).actor(), moderator, d2);
        var guest = dispatch.readyOrder(PLAIN, null, moderator, d2);
        notifications.drain();
        ControlledNotificationProviders.reset();

        dispatch.pickedUp(d2, order.id());
        assertThat(dispatch.outForDeliveryEvents(order.id())).isOne();
        var created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, order.id(), PICKUP_NOTICE).toInstant();
        assertThat(created).as("the audit instant").isEqualTo(dispatch.dispatchedAt(order.id()))
                .isEqualTo(dispatch.statusRow(order.id(), OUT).at());
        dispatch.pickedUp(d2, noEmail.id());
        dispatch.pickedUp(d2, guest.id());

        notifications.runOnce(t0());
        String total = total(order.id());
        var sms = notifications.delivery(order.tracking(), PICKUP_NOTICE, "SMS");
        var email = notifications.delivery(order.tracking(), PICKUP_NOTICE, "EMAIL");
        assertThat(List.of(sms.state(), email.state())).containsOnly("SENT");
        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(mobile(order.id()));
            assertThat(call.text()).isEqualTo("Medi Wish: your order " + order.tracking()
                    + " is out for delivery. Please keep Tk " + total + " ready in cash.");
        });
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(customer.email());
            assertThat(call.subject()).isEqualTo("Your Medi Wish order " + order.tracking() + " is out for delivery");
            assertThat(call.text()).isEqualTo("Medi Wish: your order " + order.tracking() + " is out for delivery."
                    + "\n\nTracking Number: " + order.tracking() + "\nCash to pay on delivery: Tk " + total);
        });
        for (var other : List.of(noEmail, guest)) {
            assertThat(NotificationTestApi.deliveries(api.database(), other.tracking(), PICKUP_NOTICE))
                    .extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS");
        }
        for (var person : List.of(d1, d2)) {
            var contacts = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> Arrays.asList(row.getString(1), row.getString(2)), person.id()).getFirst();
            assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> contacts.contains(call.recipient())
                    || call.text().contains(person.username()));
        }

        var failed = dispatch.readyOrder(PLAIN, null, moderator, d1);
        notifications.drain();
        dispatch.pickedUp(d1, failed.id());
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(failed.tracking(), PICKUP_NOTICE, "SMS").state()).as("failed send")
                .isEqualTo("FAILED");
        assertThat(review.detail(moderator, failed.id())).as("failed send").containsEntry("status", OUT);
    }

    // IT-40-05: logs (K17); IT-37-05: C18 log hygiene
    @Test
    @Tag("security")
    @DisplayName("IT-40-05 dispatch security (@cross-03-40, @cross-08-40)")
    void logsHoldNoReasonRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var account = review.flagged(customer.actor());
        var guest = review.mixed(null);
        notifications.drain();                                  // the placement notices first
        String reason = "Synthetic reason " + PublicCatalogIT.token() + " needs a prescription";
        var secrets = new ArrayList<String>(List.of(account.tracking(), guest.tracking(), reason, customer.email(),
                customer.mobile(), customer.password(), customer.actor().token(), d1.session().token(),
                d2.session().token(), moderator.token(), admin.token()));
        for (var order : List.of(account, guest)) {
            var shown = review.detail(moderator, order.id());
            object(shown.get("delivery")).values().forEach(value -> secrets.add((String) value));
            items(shown, "lines").forEach(line -> secrets.add((String) line.get("name")));
        }
        secrets.addAll(NotificationTestApi.secretForms(guest.guestPassword()));

        long gv = review.version(guest.id());
        assertError(review.approve(moderator, guest.id(), gv + 1), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, guest.id(), gv, ""), 400, "INVALID_REQUEST");
        assertThat(review.reject(admin, guest.id(), gv, "  " + reason + "  ").statusCode()).isEqualTo(200);
        assertError(review.reject(moderator, guest.id(), gv, reason), 409, "STALE_UPDATE");
        var lookup = checkout.lookupGuest(guest.tracking(), guest.guestPassword());
        assertThat(lookup.statusCode()).isEqualTo(204);
        String cookie = CheckoutApi.accessCookie(lookup);
        secrets.add(cookie);
        assertThat(checkout.trackedOrder(cookie).statusCode()).isEqualTo(200);

        String id = account.id();
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(checkout.staffConfirm(moderator, id, Map.of("version", review.version(id))).statusCode())
                .isEqualTo(200);
        dispatch.markReady(account, moderator, d1);
        long version = review.version(id);
        assertError(dispatch.pickup(d2.session(), id, version), 404, "NOT_FOUND");
        assertError(dispatch.ready(moderator, id, version, d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, id, version, d1.id()), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d1.session(), id, "{\"version\":"), 400, "INVALID_REQUEST");
        dispatch.deliveryItems(d1.session(), READY);
        dispatch.pickedUp(d1, id);
        assertError(dispatch.pickup(d1.session(), id, review.version(id)), 409, "STALE_UPDATE");
        notifications.drain();                                  // every notice is processed

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), secrets);
    }

    /** A command that must be refused. */
    @FunctionalInterface
    private interface Command {
        HttpResponse<String> send() throws Exception;
    }

    /** The command is stale and nothing of the Order is written. */
    private void refused(String rule, String orderId, Command command) throws Exception {
        var before = dispatch.written(orderId);
        var answer = command.send();
        assertThat(answer.statusCode()).as(rule).isEqualTo(409);
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(dispatch.written(orderId)).as("%s: nothing written", rule).isEqualTo(before);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    private String total(String orderId) throws SQLException {
        return api.database().single("SELECT original_total::text FROM orders WHERE id = ?::uuid", String.class,
                orderId);
    }

    private String mobile(String orderId) throws SQLException {
        return api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class, orderId);
    }
}
