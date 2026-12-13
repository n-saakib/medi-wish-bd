package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationSignals;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.CUTOFFS;
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.NONE;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.CancellationTestApi.SELF_SERVICE;
import static bd.mediwish.catalog.CancellationTestApi.STATUSES;
import static bd.mediwish.catalog.CancellationTestApi.SUPPORT;
import static bd.mediwish.catalog.CancellationTestApi.accountDetail;
import static bd.mediwish.catalog.CancellationTestApi.lastHistory;
import static bd.mediwish.catalog.CancellationTestApi.option;
import static bd.mediwish.catalog.CancellationTestApi.setting;
import static bd.mediwish.catalog.CancellationTestApi.staffAllowed;
import static bd.mediwish.catalog.CancellationTestApi.staffDetail;
import static bd.mediwish.catalog.CancellationTestApi.tracked;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 IT-38-01 (contract), IT-38-02 (I1 eligibility matrix), IT-38-03 (cutoff setting and audit), IT-38-07
 * (statement counts and payload keys) and IT-38-09 (notices) on real PostgreSQL with Orders placed over HTTP. Each
 * test starts from the default cutoff with an empty audit table ({@code @BeforeEach} reset), so absolute audit
 * assertions hold in any method order. Customer and guest commands send exactly {@code {}}; staff send
 * {@code {version, reason}}. Every refusal writes nothing and is paired with an accepted command.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-38 cancellation contract (@cross-30-38, @cross-32-38, @cross-33-38, @cross-34-38, @cross-37-38, "
        + "@cross-40-38, @cross-41-38, @cross-44-38, @cross-26-38, @cross-52-38, @cross-53-38)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationTestApi cancels;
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
        cancels = new CancellationTestApi(outcomes);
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

    // ---- IT-38-01 Contract ----

    // IT-38-01: a Customer cancel (K6 API half)
    @Test
    void theOwnerCancelsPlacedAndConfirmedOrdersAsTheCustomer() throws Exception {
        var k = api.actor("CUSTOMER");
        var p1 = review.plain(k);
        var p2 = dispatch.confirmed(PLAIN, k, moderator);
        for (var order : List.of(p1, p2)) {
            long version = review.version(order.id());
            var shown = accountDetail(cancels.customerCancel(k, order.id()));
            assertThat(shown).containsEntry("status", CANCELLED).containsEntry("cancellation", NONE)
                    .containsEntry("id", order.id()).doesNotContainKey("version");
            assertThat(review.version(order.id())).isEqualTo(version + 1);
            var row = cancels.cancellationRow(order.id());
            assertThat(row.byCustomer()).isTrue();
            assertThat(row.actor()).isNull();
            assertThat(cancels.cancellationActorId(order.id())).isNull();
            assertThat(row.note()).isNull();
            assertThat(row.hasRequestId()).isTrue();
            assertThat(row.orderVersion()).isEqualTo(version + 1);
            assertThat(lastHistory(cancels.staffView(moderator, order.id()))).containsEntry("status", CANCELLED)
                    .containsEntry("byCustomer", true).containsEntry("actor", null).containsEntry("note", null);
            assertThat(cancels.cancelEvents(order.id())).isOne();
        }
        var history = OrderHistoryIT.page(checkout.history(k, ""));
        assertThat(items(history, "items")).filteredOn(item -> List.of(p1.id(), p2.id()).contains(item.get("id")))
                .extracting(item -> item.get("status")).containsOnly(CANCELLED);
    }

    // IT-38-01: b guest cancel (K7 API half)
    @Test
    void anAuthenticatedGuestCancelsTheCurrentOrderWithTheSameRowShape() throws Exception {
        var g1 = review.plain(null);
        String cookie = cancels.open(g1);
        long version = review.version(g1.id());
        var shown = tracked(cancels.guestCancel(cookie));
        assertThat(shown).containsEntry("status", CANCELLED).containsEntry("cancellation", NONE)
                .containsEntry("trackingNumber", g1.tracking());
        assertThat(review.version(g1.id())).isEqualTo(version + 1);
        var row = cancels.cancellationRow(g1.id());
        assertThat(row.byCustomer()).isTrue();
        assertThat(row.actor()).isNull();
        assertThat(row.note()).isNull();
        assertThat(row.hasRequestId()).isTrue();
        assertThat(tracked(checkout.trackedOrder(cookie))).containsEntry("status", CANCELLED);
    }

    // IT-38-01: c past the default cutoff
    @Test
    void customerAndGuestCancelOfAReadyOrderIsRefusedWithNothingWritten() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var accountReady = dispatch.readyOrder(PLAIN, k, moderator, d1).order();
        var guestReady = dispatch.readyOrder(PLAIN, null, moderator, d1).order();
        for (var order : List.of(accountReady, guestReady)) {
            assertThat(cancels.optionShown(order)).isEqualTo(SUPPORT);
            long version = review.version(order.id());
            var before = cancels.written(order.id());
            assertError(cancels.selfCancel(order), 409, "STALE_UPDATE");
            assertThat(cancels.written(order.id())).isEqualTo(before);
            assertThat(review.version(order.id())).isEqualTo(version);
            assertThat(cancels.optionShown(order)).isEqualTo(SUPPORT);
        }
        cancels.cancelledOrder(null, review.plain(k));                     // positive control
    }

    // IT-38-01: d staff cancel (K10)
    @Test
    void staffCancelPlacedConfirmedAndReadyOrdersWithAStrippedReason() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String p3 = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        var assignments = dispatch.assignmentRows(p3);
        long version = review.version(p3);
        var shown = staffDetail(cancels.staffCancel(moderator, p3, version, "  " + REASON + "\n "));
        assertThat(shown).containsEntry("status", CANCELLED).containsEntry("version", (int) version + 1);
        assertThat(lastHistory(shown)).containsEntry("status", CANCELLED).containsEntry("actor", moderator.username())
                .containsEntry("note", REASON).containsEntry("byCustomer", false);
        var row = cancels.cancellationRow(p3);
        assertThat(row.from()).isEqualTo(READY);
        assertThat(row.actor()).isEqualTo(moderator.username());
        assertThat(row.note()).isEqualTo(REASON);
        assertThat(row.byCustomer()).isFalse();
        assertThat(row.hasRequestId()).isTrue();
        assertThat(dispatch.assignee(p3)).isEqualTo(d1.username());
        assertThat(dispatch.assignmentRows(p3)).isEqualTo(assignments);

        String p4 = review.plain(null).id();
        String p5 = dispatch.confirmed(PLAIN, null, moderator).id();
        for (String id : List.of(p4, p5)) {
            assertThat(cancels.staffCancelled(admin, id)).satisfies(detail -> assertThat(lastHistory(detail))
                    .containsEntry("actor", admin.username()).containsEntry("byCustomer", false));
        }
        assertThat(cancels.cancellationRow(p4).from()).isEqualTo(PLACED);
        assertThat(cancels.cancellationRow(p5).from()).isEqualTo(CONFIRMED);
    }

    // IT-38-01: e staff after dispatch (K11)
    @Test
    void staffCancelFromOutFailedDeliveredReturnedOrCancelledIsRefused() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (String status : List.of(OUT, FAILED, DELIVERED, RETURNED, CANCELLED)) {
            String id = cancels.orderIn(status, null, moderator, d1).id();
            var before = cancels.written(id);
            for (var staff : List.of(moderator, admin)) {
                assertError(cancels.staffCancel(staff, id, review.version(id), REASON), 409, "STALE_UPDATE");
            }
            assertThat(cancels.written(id)).as(status).isEqualTo(before);
        }
        cancels.staffCancelled(moderator, dispatch.readyOrder(PLAIN, null, moderator, d1).id());   // positive control
    }

    // IT-38-01: f stale staff version; customer bodies carry no version
    @Test
    void aStaleStaffVersionIsRefusedAndCustomerBodiesWithAVersionAreInvalid() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = dispatch.confirmed(PLAIN, k, moderator);
        long version = review.version(order.id());
        var before = cancels.written(order.id());
        assertError(cancels.staffCancel(moderator, order.id(), version - 1, REASON), 409, "STALE_UPDATE");
        assertError(cancels.customerCancel(k, order.id(), Map.of("version", version)), 400, "INVALID_REQUEST");
        var guest = review.plain(null);
        assertError(cancels.guestCancel(cancels.open(guest), "{\"version\":" + review.version(guest.id()) + "}"),
                400, "INVALID_REQUEST");
        assertThat(cancels.written(order.id())).isEqualTo(before);
        assertThat(staffDetail(cancels.staffCancel(moderator, order.id(), version, REASON)))
                .containsEntry("status", CANCELLED);
    }

    // IT-38-01: g views (K20 payload half; @cross-44-38)
    @Test
    void everyViewHasTheExactKeysAndCustomerViewsHoldNoReasonActorOrCutoff() throws Exception {
        var k = api.actor("CUSTOMER");
        var account = dispatch.confirmed(PLAIN, k, moderator);
        var guest = review.plain(null);
        cancels.staffCancelled(moderator, account.id());
        cancels.cancelledOrder(null, guest);
        for (var order : List.of(account, guest)) {
            var raw = order.guest() ? checkout.trackedOrder(cancels.open(order))
                    : checkout.detail(k, order.id());
            var view = order.guest() ? tracked(raw) : accountDetail(raw);
            assertThat(view).containsEntry("cancellation", option(CANCELLED, DEFAULT_CUTOFF));
            assertOmits(raw, List.of(REASON, moderator.username(), DEFAULT_CUTOFF));
            var staff = cancels.staffView(moderator, order.id());
            assertThat(staff.keySet()).doesNotContain("cancellation", "cancellable", "canCancel");
        }
        assertThat(review.queueItem(moderator, "", account.id())).containsEntry("status", CANCELLED);
        var search = new LinkedHashMap<String, Object>();
        search.put("mobile", api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class,
                guest.id()));
        search.put("trackingNumber", guest.tracking());
        var found = checkout.staffGuestSearch(moderator, search);
        assertThat(found.statusCode()).isEqualTo(200);
        assertThat(found.body()).contains(CANCELLED).doesNotContain(REASON);
    }

    // IT-38-01: h Ticket 37 interplay (@cross-37-38)
    @Test
    void aPendingReviewDoesNotBlockSelfServiceAndARejectionStaysAsItWas() throws Exception {
        var k = api.actor("CUSTOMER");
        var fp = review.flagged(k);
        var reviews = review.reviewRows(fp.id());
        cancels.cancelledOrder(null, fp);
        assertThat(review.reviewRows(fp.id())).isEqualTo(reviews);
        assertThat(cancels.staffView(moderator, fp.id())).containsEntry("review", "PENDING");
        var before = cancels.written(fp.id());
        assertError(review.approve(moderator, fp.id(), review.version(fp.id())), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, fp.id(), review.version(fp.id()), "Synthetic rejection reason."), 409,
                "STALE_UPDATE");
        assertThat(cancels.written(fp.id())).isEqualTo(before);

        var rj = cancels.rejected(k, moderator);
        assertThat(cancels.optionShown(rj)).isEqualTo(NONE);
        var rjBefore = cancels.written(rj.id());
        assertError(cancels.customerCancel(k, rj.id()), 409, "STALE_UPDATE");
        assertThat(cancels.written(rj.id())).isEqualTo(rjBefore);
        assertThat(lastHistory(cancels.staffView(moderator, rj.id()))).containsEntry("status", CANCELLED)
                .containsEntry("note", null).containsEntry("byCustomer", false);
        assertThat(cancels.cancelEvents(rj.id())).isZero();
    }

    // IT-38-01: i Ticket 40 interplay, j Ticket 34 interplay (@cross-40-38, @cross-34-38)
    @Test
    void aCancelledOrderLeavesTheDeliveryListAndRefusesEveryLaterCommand() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String p3 = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long readyVersion = review.version(p3);
        cancels.staffCancelled(moderator, p3);
        var before = cancels.written(p3);
        assertThat(dispatch.listed(d1.session(), READY)).doesNotContain(p3);
        assertThat(dispatch.listed(d1.session(), OUT)).doesNotContain(p3);
        assertError(dispatch.pickup(d1.session(), p3, review.version(p3)), 404, "NOT_FOUND");
        assertError(dispatch.pickup(d1.session(), p3, readyVersion), 404, "NOT_FOUND");
        assertError(dispatch.ready(moderator, p3, review.version(p3), d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, p3, review.version(p3), d2.id()), 409, "STALE_UPDATE");

        String p1 = review.plain(null).id();
        cancels.staffCancelled(admin, p1);
        var p1Before = cancels.written(p1);
        assertError(checkout.staffConfirm(moderator, p1, Map.of("version", review.version(p1))), 409,
                "STALE_UPDATE");
        assertThat(cancels.written(p3)).isEqualTo(before);
        assertThat(cancels.written(p1)).isEqualTo(p1Before);
    }

    // ---- IT-38-02 I1 eligibility matrix ----

    // IT-38-02: every cutoff x status x actor (K1, K3, K4; @cross-41-38)
    @Test
    @Tag("regression")
    void theEligibilityMatrixFollowsTheCurrentCutoffForCustomersAndNeverForStaff() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        try {
            for (String cutoff : CUTOFFS) {
                if (!cutoff.equals(cancels.storedCutoff())) cancels.setCutoff(admin, cutoff);
                for (String status : STATUSES) {
                    String expected = option(status, cutoff);
                    // Refused cells share one Order per (cutoff, status, owner kind): they write nothing.
                    var account = cancels.orderIn(status, k, moderator, d1);
                    var guest = cancels.orderIn(status, null, moderator, d1);
                    for (var order : List.of(account, guest)) {
                        String cell = cutoff + "/" + status + "/" + (order.guest() ? "guest" : "account");
                        assertThat(cancels.optionShown(order)).as(cell).isEqualTo(expected);
                        long version = review.version(order.id());
                        var before = cancels.written(order.id());
                        var answer = cancels.selfCancel(order);
                        if (SELF_SERVICE.equals(expected)) {
                            assertThat(answer.statusCode()).as(cell).isEqualTo(200);
                            assertThat(cancels.cancellationRow(order.id()).byCustomer()).as(cell).isTrue();
                            assertThat(review.version(order.id())).as(cell).isEqualTo(version + 1);
                        } else {
                            assertError(answer, 409, "STALE_UPDATE");
                            assertThat(cancels.written(order.id())).as(cell).isEqualTo(before);
                        }
                    }
                    // Staff: a fresh Order per allowed cell; a refused cell reuses the (unwritten) account Order,
                    // which no self-service cancel touched because those statuses are never SELF_SERVICE.
                    if (staffAllowed(status)) {
                        cancels.staffCancelled(moderator, cancels.orderIn(status, k, moderator, d1).id());
                    } else {
                        var before = cancels.written(account.id());
                        assertError(cancels.staffCancel(moderator, account.id(), review.version(account.id()),
                                REASON), 409, "STALE_UPDATE");
                        assertThat(cancels.written(account.id())).as(cutoff + "/" + status + "/staff")
                                .isEqualTo(before);
                    }
                }
            }
        } finally {
            cancels.restoreDefault(admin);
        }
    }

    // IT-38-02: headline rows by name (K3, K4, ACCEPTANCE-CASES 53-54)
    @Test
    @Tag("regression")
    void headlineRowsReadyRefusedForCustomersButNotStaffThenWidenedAndNarrowed() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        try {
            var ready = dispatch.readyOrder(PLAIN, k, moderator, d1).order();
            assertThat(cancels.optionShown(ready)).isEqualTo(SUPPORT);
            assertError(cancels.selfCancel(ready), 409, "STALE_UPDATE");
            cancels.staffCancelled(moderator, dispatch.readyOrder(PLAIN, k, moderator, d1).id());

            cancels.setCutoff(admin, OUT);
            assertThat(cancels.optionShown(ready)).as("K3 immediately").isEqualTo(SELF_SERVICE);
            assertThat(accountDetail(cancels.selfCancel(ready))).containsEntry("status", CANCELLED);

            var confirmed = dispatch.confirmed(PLAIN, k, moderator);
            var placed = review.plain(k);
            cancels.setCutoff(admin, CONFIRMED);
            assertThat(cancels.optionShown(confirmed)).as("K4").isEqualTo(SUPPORT);
            assertError(cancels.selfCancel(confirmed), 409, "STALE_UPDATE");
            assertThat(cancels.optionShown(placed)).isEqualTo(SELF_SERVICE);
            cancels.cancelledOrder(null, placed);
        } finally {
            cancels.restoreDefault(admin);
        }
    }

    // ---- IT-38-03 Cutoff setting and audit ----

    // IT-38-03: a default (K1)
    @Test
    void theDefaultIsReadyForDeliveryWithNoChanges() throws Exception {
        assertThat(cancels.cutoff(admin)).isEqualTo(Map.of("cutoff", DEFAULT_CUTOFF, "changes", List.of()));
    }

    // IT-38-03: b each value, c same value (K3, K5)
    @Test
    void eachEffectiveChangeWritesOneAuditRowAndASameValueSaveWritesNone() throws Exception {
        String emailColumns = cancels.guestEmailColumns();
        String previous = DEFAULT_CUTOFF;
        for (String value : List.of(CONFIRMED, OUT, DEFAULT_CUTOFF)) {
            Instant before = Instant.now();
            var response = cancels.cutoffWrite(admin, Map.of("cutoff", value));
            var shown = setting(response);
            assertThat(shown).containsEntry("cutoff", value);
            var newest = cancels.cutoffAudit().getFirst();
            assertThat(newest.oldCutoff()).isEqualTo(previous);
            assertThat(newest.newCutoff()).isEqualTo(value);
            assertThat(newest.actor()).isEqualTo(admin.username());
            assertThat(newest.at()).isBetween(before.minusSeconds(5), Instant.now().plusSeconds(5));
            assertThat(newest.requestId()).isEqualTo(response.headers().firstValue("X-Request-ID").orElseThrow());
            assertThat(items(shown, "changes").getFirst()).containsEntry("oldCutoff", previous)
                    .containsEntry("newCutoff", value).containsEntry("actor", admin.username());
            previous = value;
        }
        assertThat(cancels.cutoffAudit()).hasSize(3);
        assertThat(setting(cancels.cutoffWrite(admin, Map.of("cutoff", DEFAULT_CUTOFF)))).containsEntry("cutoff",
                DEFAULT_CUTOFF);
        assertThat(cancels.cutoffAudit()).as("same value: no row").hasSize(3);
        assertThat(cancels.guestEmailColumns()).as("Ticket 32 columns untouched").isEqualTo(emailColumns);
    }

    // IT-38-03: d invalid (K2)
    @Test
    void everyValueOutsideThePreDispatchThreeIsRefused() throws Exception {
        var bodies = new ArrayList<Object>();
        for (String value : List.of(PLACED, DELIVERED, FAILED, RETURNED, CANCELLED, "ready_for_delivery", "",
                " CONFIRMED")) {
            bodies.add(Map.of("cutoff", value));
        }
        var nullValue = new HashMap<String, Object>();
        nullValue.put("cutoff", null);
        bodies.addAll(List.of(nullValue, Map.of("cutoff", 2), Map.of("cutoff", List.of(CONFIRMED)), Map.of(),
                Map.of("cutoff", CONFIRMED, "extra", true), "[]", "null", "not json"));
        for (Object body : bodies) {
            assertError(cancels.cutoffWrite(admin, body), 400, "INVALID_REQUEST");
        }
        assertThat(cancels.storedCutoff()).isEqualTo(DEFAULT_CUTOFF);
        assertThat(cancels.cutoffAudit()).isEmpty();
        cancels.setCutoff(admin, CONFIRMED);                               // positive control
        cancels.restoreDefault(admin);
    }

    // IT-38-03: e independence (@cross-32-38)
    @Test
    void theCutoffAndTheGuestPasswordEmailOptionKeepTheirOwnValues() throws Exception {
        boolean offered = checkout.passwordEmailOffered();
        String emailColumns = cancels.guestEmailColumns();
        cancels.setCutoff(admin, OUT);
        assertThat(cancels.guestEmailColumns()).isEqualTo(emailColumns);
        assertThat(checkout.passwordEmailOffered()).isEqualTo(offered);
        checkout.setPasswordEmail(!offered);
        assertThat(cancels.storedCutoff()).isEqualTo(OUT);
        assertThat(cancels.cutoffAudit()).hasSize(1);
        checkout.setPasswordEmail(offered);
        cancels.restoreDefault(admin);
    }

    // IT-38-03: f restart
    @Test
    void theValueAndTheAuditSurviveARestart() throws Exception {
        cancels.setCutoff(admin, CONFIRMED);
        var audit = cancels.cutoffAudit();
        api.restart(TODAY);
        assertThat(cancels.cutoff(admin)).containsEntry("cutoff", CONFIRMED);
        assertThat(cancels.cutoffAudit()).isEqualTo(audit);
        cancels.restoreDefault(admin);
    }

    // IT-38-03: g bound (D20)
    @Test
    void theReadReturnsTheTwentyNewestOfTwentyOneChanges() throws Exception {
        String current = DEFAULT_CUTOFF;
        for (int i = 0; i < 21; i++) {
            String next = CUTOFFS.get((CUTOFFS.indexOf(current) + 1) % CUTOFFS.size());
            cancels.setCutoff(admin, next);
            current = next;
        }
        var audit = cancels.cutoffAudit();
        assertThat(audit).hasSize(21);
        var changes = items(cancels.cutoff(admin), "changes");
        assertThat(changes).hasSize(20);
        for (int i = 0; i < 20; i++) {
            assertThat(changes.get(i)).containsEntry("oldCutoff", audit.get(i).oldCutoff())
                    .containsEntry("newCutoff", audit.get(i).newCutoff())
                    .containsEntry("actor", audit.get(i).actor());
            assertThat(Instant.parse((String) changes.get(i).get("at"))).isEqualTo(audit.get(i).at());
        }
        cancels.restoreDefault(admin);
    }

    // IT-38-08: actor FK ON DELETE SET NULL, API half: the change stays and GET shows actor null
    @Test
    void aDeletedAdminLeavesItsChangeWithANullActor() throws Exception {
        var other = api.actor("ADMIN");
        cancels.setCutoff(other, CONFIRMED);
        assertThat(items(cancels.cutoff(admin), "changes").getFirst()).containsEntry("actor", other.username());
        api.database().update("WITH s AS (DELETE FROM user_sessions WHERE user_id = ?), "
                + "r AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?",
                other.userId(), other.userId(), other.userId());
        var changes = items(cancels.cutoff(admin), "changes");
        assertThat(changes).hasSize(1);
        assertThat(changes.getFirst()).containsEntry("oldCutoff", DEFAULT_CUTOFF).containsEntry("newCutoff", CONFIRMED)
                .containsEntry("actor", null);
        cancels.restoreDefault(admin);
    }

    // ---- IT-38-07 Statement counts and payloads ----

    // IT-38-07: reads constant in the cutoff and the change count; commands constant (no SLA)
    @Test
    @Tag("performance")
    void statementCountsAreConstantAndCustomerPayloadsHoldNoPrivateKeys() throws Exception {
        var k = api.actor("CUSTOMER");
        var placed = review.plain(k);
        var guest = review.plain(null);
        String cookie = cancels.open(guest);
        // No recorded Ticket 33/30/34 baseline exists, so "baseline plus at most one setting read" is asserted as
        // equality across the three cutoffs (the setting read is constant); the counts are printed for the record.
        var detailCounts = new ArrayList<Long>();
        var trackedCounts = new ArrayList<Long>();
        var historyCounts = new ArrayList<Long>();
        var staffCounts = new ArrayList<Long>();
        try {
            for (String cutoff : CUTOFFS) {
                if (!cutoff.equals(cancels.storedCutoff())) cancels.setCutoff(admin, cutoff);
                detailCounts.add(statements("account detail " + cutoff, () -> checkout.detail(k, placed.id())));
                trackedCounts.add(statements("guest view " + cutoff, () -> checkout.trackedOrder(cookie)));
                historyCounts.add(statements("history list " + cutoff, () -> checkout.history(k, "")));
                staffCounts.add(statements("staff detail " + cutoff,
                        () -> checkout.staffDetail(moderator, placed.id())));
            }
        } finally {
            cancels.restoreDefault(admin);
        }
        assertThat(detailCounts).as("one constant setting read").containsOnly(detailCounts.getFirst());
        assertThat(trackedCounts).containsOnly(trackedCounts.getFirst());
        assertThat(historyCounts).as("history list independent of the cutoff").containsOnly(historyCounts.getFirst());
        assertThat(staffCounts).as("staff detail reads no setting").containsOnly(staffCounts.getFirst());

        cancels.resetCutoff();
        long none = statements("settings GET, 0 changes", () -> cancels.cutoffRead(admin));
        cancels.setCutoff(admin, CONFIRMED);
        long one = statements("settings GET, 1 change", () -> cancels.cutoffRead(admin));
        String current = CONFIRMED;
        for (int i = 0; i < 20; i++) {
            current = CUTOFFS.get((CUTOFFS.indexOf(current) + 1) % CUTOFFS.size());
            cancels.setCutoff(admin, current);
        }
        long many = statements("settings GET, 21 changes", () -> cancels.cutoffRead(admin));
        assertThat(List.of(one, many)).containsOnly(none);
        assertThat(items(cancels.cutoff(admin), "changes")).hasSize(20);
        cancels.restoreDefault(admin);

        long staffBefore = statements("staff detail before", () -> checkout.staffDetail(moderator, placed.id()));
        var second = review.plain(k);
        long first = statements("customer cancel", () -> cancels.customerCancel(k, placed.id()));
        long again = statements("customer cancel (2)", () -> cancels.customerCancel(k, second.id()));
        assertThat(again).isEqualTo(first);
        var g1 = review.plain(null);
        var g2 = review.plain(null);
        String c1 = cancels.open(g1);
        String c2 = cancels.open(g2);
        long guestFirst = statements("guest cancel", () -> cancels.guestCancel(c1));
        long guestAgain = statements("guest cancel (2)", () -> cancels.guestCancel(c2));
        assertThat(guestAgain).isEqualTo(guestFirst);
        String s1 = review.plain(null).id();
        String s2 = review.plain(null).id();
        long v1 = review.version(s1);
        long v2 = review.version(s2);
        long staffFirst = statements("staff cancel", () -> cancels.staffCancel(moderator, s1, v1, REASON));
        long staffAgain = statements("staff cancel (2)", () -> cancels.staffCancel(moderator, s2, v2, REASON));
        assertThat(staffAgain).isEqualTo(staffFirst);
        long staffAfter = statements("staff detail after", () -> checkout.staffDetail(moderator, placed.id()));
        assertThat(staffAfter).isEqualTo(staffBefore);

        var accepted = cancels.guestCancel(cookie);
        assertThat(accepted.statusCode()).as("guest cancel accepted").isEqualTo(200);
        var refusals = List.of(cancels.customerCancel(k, placed.id()), cancels.guestCancel(cookie));
        for (var refused : refusals) assertError(refused, 409, "STALE_UPDATE");
        var reads = List.of(checkout.detail(k, placed.id()), checkout.trackedOrder(cookie));
        for (var read : reads) assertThat(read.statusCode()).isEqualTo(200);
        var payloads = new ArrayList<>(reads);
        payloads.add(accepted);
        payloads.addAll(refusals);
        for (var raw : payloads) {
            var body = json(raw);
            assertThat(DispatchTestApi.keys(body)).doesNotContainAnyElementsOf(
                    CancellationTestApi.CUSTOMER_FORBIDDEN_KEYS);
        }
    }

    // ---- IT-38-09 Notices ----

    // IT-38-09: one ORDER_CANCELLED per accepted cancellation, at the status row's instant, sent once (K14)
    @Test
    void everyCancellationWritesOneNoticeSentOnTheOrderPlacedChannelsWithTheTrackingNumberOnly() throws Exception {
        var k = notifications.customer(true);
        var noEmail = notifications.customer(false);
        var account = review.plain(k.actor());
        var plainAccount = review.plain(noEmail.actor());
        var guest = review.plain(null);
        var staffCancelled = dispatch.confirmed(PLAIN, k.actor(), moderator);
        notifications.drain();
        ControlledNotificationProviders.reset();

        cancels.cancelledOrder(null, account);
        cancels.cancelledOrder(null, plainAccount);
        cancels.cancelledOrder(null, guest);
        cancels.cancelledOrder(moderator, staffCancelled);
        for (var order : List.of(account, plainAccount, guest, staffCancelled)) {
            assertThat(cancels.cancelEvents(order.id())).isOne();
            var created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                    + "AND event_type = 'ORDER_CANCELLED'", OffsetDateTime.class, order.id()).toInstant();
            assertThat(created).isEqualTo(cancels.cancellationRow(order.id()).at());
        }
        notifications.runOnce(t0());

        for (var order : List.of(account, staffCancelled)) expectSent(order, List.of("SMS", "EMAIL"), k.email());
        expectSent(plainAccount, List.of("SMS"), null);
        expectSent(guest, List.of("SMS"), null);
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains(REASON)
                || call.text().toLowerCase().contains("refund") || call.text().contains("Tk"));
        notifications.runOnce(t0());
        var sms = notifications.delivery(account.tracking(), "ORDER_CANCELLED", "SMS");
        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).as("sent once").hasSize(1);

        // Ticket 52 per-Order read: the event type only (the "Order cancelled" label is frontend-only, U-F6).
        NotificationTestApi.message(notifications.staffMessages(moderator, account.id()), "ORDER_CANCELLED", "SMS");
    }

    // IT-38-09: rejection keeps ORDER_REJECTED; refused, replayed and rolled-back commands write no row
    @Test
    void refusedReplayedRolledBackAndRejectedPathsWriteNoCancelNotice() throws Exception {
        var k = api.actor("CUSTOMER");
        var rj = cancels.rejected(k, moderator);
        assertThat(review.outboxEvents(rj.id())).contains("ORDER_REJECTED").doesNotContain("ORDER_CANCELLED");

        var d1 = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(PLAIN, k, moderator, d1).order();
        assertError(cancels.selfCancel(ready), 409, "STALE_UPDATE");
        assertThat(cancels.cancelEvents(ready.id())).isZero();

        var placed = review.plain(k);
        try (var ignored = notifications.withFailingTrigger("outbox_events")) {
            assertError(cancels.customerCancel(k, placed.id()), 500, "INTERNAL_ERROR");
        }
        assertThat(cancels.storedStatus(placed.id())).isEqualTo(PLACED);
        assertThat(cancels.cancelEvents(placed.id())).isZero();
        cancels.cancelledOrder(null, placed);
        assertError(cancels.customerCancel(k, placed.id()), 409, "STALE_UPDATE");
        assertThat(cancels.cancelEvents(placed.id())).as("one per accepted command").isOne();
    }

    // IT-38-09: a failed send keeps the cancellation; failed list, backlog signal, minimal probes
    @Test
    void aFailedSendKeepsTheCancellationAndCountsInTheSignals() throws Exception {
        var k = notifications.customer(false);
        var order = review.plain(k.actor());
        notifications.drain();
        ControlledNotificationProviders.reset();
        cancels.cancelledOrder(null, order);
        Instant created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = 'ORDER_CANCELLED'", OffsetDateTime.class, order.id()).toInstant();
        Instant now = created.plus(Duration.ofMinutes(30));
        assertThat(api.application().bean(NotificationSignals.class).backlog(now, now).queued())
                .isEqualTo(Duration.between(created, now));
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), "ORDER_CANCELLED", "SMS").state()).isEqualTo("FAILED");
        assertThat(cancels.storedStatus(order.id())).isEqualTo(CANCELLED);
        assertThat(notifications.listed(moderator, order.tracking())).as("listed in Failed messages").isTrue();
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
    }

    /** The Order's one {@code ORDER_CANCELLED} event was sent on exactly {@code channels} with the D12 texts. */
    private void expectSent(ManualReviewTestApi.Placed order, List<String> channels, String email) throws Exception {
        String tn = order.tracking();
        String text = "Medi Wish: your order " + tn + " has been cancelled.";
        var deliveries = notifications.eventDeliveries(tn, "ORDER_CANCELLED");
        assertThat(deliveries).hasSize(1);
        assertThat(deliveries.getFirst()).extracting(NotificationTestApi.Delivery::channel)
                .containsExactlyElementsOf(channels);
        assertThat(deliveries.getFirst()).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
        String mobile = api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class,
                order.id());
        assertThat(ControlledNotificationProviders.calls(deliveries.getFirst().get(0).dedupeKey())).singleElement()
                .satisfies(call -> {
                    assertThat(call.recipient()).isEqualTo(mobile);
                    assertThat(call.text()).isEqualTo(text);
                });
        if (channels.contains("EMAIL")) {
            assertThat(ControlledNotificationProviders.calls(deliveries.getFirst().get(1).dedupeKey()))
                    .singleElement().satisfies(call -> {
                        assertThat(call.recipient()).isEqualTo(email);
                        assertThat(call.subject()).isEqualTo("Your Medi Wish order " + tn + " has been cancelled");
                        assertThat(call.text()).isEqualTo(text);
                    });
        }
    }

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        // Resolved per call: a restart (IT-38-03 f) replaces the application context and its SessionFactory.
        Statistics statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 38 IT-38-07 %s: %d statements, %d ms%n", label, count, millis);
        assertThat(count).as("%s: statistics measured this request", label).isPositive();
        return count;
    }
}
