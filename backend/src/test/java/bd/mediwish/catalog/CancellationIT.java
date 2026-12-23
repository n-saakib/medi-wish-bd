package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationSignals;
import bd.mediwish.testsupport.ApiAssertions;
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
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.function.Executable;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.CUTOFFS;
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.GUEST_CANCEL;
import static bd.mediwish.catalog.CancellationTestApi.NONE;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.CancellationTestApi.SELF_SERVICE;
import static bd.mediwish.catalog.CancellationTestApi.STATUSES;
import static bd.mediwish.catalog.CancellationTestApi.accountDetail;
import static bd.mediwish.catalog.CancellationTestApi.lastHistory;
import static bd.mediwish.catalog.CancellationTestApi.option;
import static bd.mediwish.catalog.CancellationTestApi.setting;
import static bd.mediwish.catalog.CancellationTestApi.staffAllowed;
import static bd.mediwish.catalog.CancellationTestApi.staffBody;
import static bd.mediwish.catalog.CancellationTestApi.staffDetail;
import static bd.mediwish.catalog.CancellationTestApi.tracked;
import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Ticket 38 cancel commands on real PostgreSQL with Orders placed over HTTP: IT-38-01 (contract), IT-38-02 (I1
 * eligibility matrix), IT-38-04 (regression), IT-38-05 (denied paths, secrecy and logs), IT-38-07 (statement counts and
 * payload keys) and IT-38-09 (notices); the cutoff setting is {@code CancellationCutoffIT}'s. Customer and guest
 * commands send exactly {@code {}}; staff send {@code {version, reason}}. Every refusal writes nothing and is paired
 * with an accepted command. Caller, role, media type, body limit and path rules of the routes are
 * {@code RouteAccessIT}'s.
 */
@Tag("integration")
@DisplayName("IT-38 cancellation contract, regression and security (@cross-03-38, @cross-08-38, @cross-25-38, "
        + "@cross-26-38, @cross-30-38, @cross-33-38, @cross-34-38, @cross-37-38, @cross-40-38, @cross-41-38, "
        + "@cross-44-38, @cross-45-38, @cross-52-38, @cross-53-38)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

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

    // ---- IT-38-02 I1 eligibility matrix ----

    /** One cutoff: the last status customers may cancel from, the refused ones and one status staff cancel from. */
    private record Round(String cutoff, String accepted, List<String> refused, String staffAccepted) {}

    // IT-38-02 (K1, K3, K4; @cross-41-38) and IT-38-04 b-e (K17): under each cutoff the last accepted status and the
    // cutoff status itself; under the widest cutoff every dispatched and terminal status. The full table is
    // CancellationRulesTest.
    @Test
    @Tag("regression")
    void theEligibilityMatrixFollowsTheCurrentCutoffForCustomersAndNeverForStaff() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var money = moneyRowCounts();
        var refusals = new ArrayList<HttpResponse<String>>();
        var cells = new ArrayList<Executable>();
        for (var round : List.of(new Round(CONFIRMED, PLACED, List.of(CONFIRMED), READY),
                new Round(READY, CONFIRMED, List.of(READY), PLACED),
                new Round(OUT, READY, List.of(OUT, FAILED, DELIVERED, RETURNED, CANCELLED), CONFIRMED))) {
            String cutoff = round.cutoff();
            cells.add(() -> {
                if (!cutoff.equals(cancels.storedCutoff())) cancels.setCutoff(admin, cutoff);
            });
            for (var customer : Arrays.asList(k, null)) {
                String who = customer == null ? "guest" : "account";
                cells.add(() -> {
                    String cell = cutoff + "/" + round.accepted() + "/" + who;
                    var order = built(cell, round.accepted(), customer, d1, SELF_SERVICE, cutoff);
                    accepted(cell, order, null);
                    // The same command again (Ticket 38 replay): the Order is Cancelled now.
                    refusals.add(refused(cell + " again", order));
                });
                for (String status : round.refused()) {
                    cells.add(() -> {
                        String cell = cutoff + "/" + status + "/" + who;
                        var order = built(cell, status, customer, d1, option(status, cutoff), cutoff);
                        refusals.add(refused(cell, order));
                        if (staffAllowed(status)) return;
                        var before = cancels.written(order.id());
                        for (var staff : List.of(moderator, admin)) {
                            var answer = cancels.staffCancel(staff, order.id(), review.version(order.id()), REASON);
                            assertThat(answer.statusCode()).as(cell + "/staff").isEqualTo(409);
                            assertError(answer, 409, "STALE_UPDATE");
                        }
                        assertThat(cancels.written(order.id())).as(cell + "/staff").isEqualTo(before);
                    });
                }
            }
            cells.add(() -> {
                String cell = cutoff + "/" + round.staffAccepted() + "/staff";
                var order = built(cell, round.staffAccepted(), k, d1, option(round.staffAccepted(), cutoff), cutoff);
                accepted(cell, order, moderator);
            });
        }
        // IT-38-05 (K20): one body for every refused customer and guest, naming no status and no cutoff.
        cells.add(() -> {
            assertThat(refusals).as("same answer").hasSize(20);
            var secrets = new ArrayList<>(STATUSES);
            secrets.addAll(List.of("cutoff", "Cutoff"));
            for (var answer : refusals) assertOmits(answer, secrets);
            assertThat(refusals).as("same answer").extracting(CancellationIT::withoutRequestId)
                    .containsOnly(withoutRequestId(refusals.getFirst()));
        });
        cells.add(() -> assertThat(moneyRowCounts()).as("no money row").isEqualTo(money)
                .allSatisfy((table, rows) -> assertThat(rows).as(table).isZero()));
        assertAll(cells);
    }

    private ManualReviewTestApi.Placed built(String cell, String status, CatalogTestApi.Actor customer,
                                             DispatchTestApi.Person assignee, String expected, String cutoff)
            throws Exception {
        var order = cancels.orderIn(status, customer, moderator, assignee);
        assertThat(expected).as(cell).isEqualTo(option(status, cutoff));
        assertThat(cancels.optionShown(order)).as(cell + " shown").isEqualTo(expected);
        return order;
    }

    /** An accepted cancel writes one Order update, one status row, one {@code ORDER_CANCELLED} and nothing else. */
    private void accepted(String cell, ManualReviewTestApi.Placed order, CatalogTestApi.Actor staff) throws Exception {
        var money = review.moneyFingerprint(order.id());
        var lines = dispatch.lineRows(order.id());
        var catalog = outcomes.catalogFingerprint();
        int statusRows = review.statusChanges(order.id()).size();
        int outbox = review.outboxEvents(order.id()).size();
        long version = review.version(order.id());
        var answer = staff == null ? cancels.selfCancel(order)
                : cancels.staffCancel(staff, order.id(), version, REASON);
        assertThat(answer.statusCode()).as(cell + " accepted").isEqualTo(200);
        assertThat(cancels.cancellationRow(order.id()).byCustomer()).as(cell).isEqualTo(staff == null);
        assertThat(review.version(order.id())).as(cell + " one Order update").isEqualTo(version + 1);
        assertThat(review.statusChanges(order.id())).as(cell).hasSize(statusRows + 1);
        assertThat(review.outboxEvents(order.id())).as(cell).hasSize(outbox + 1);
        assertThat(cancels.cancelEvents(order.id())).as(cell).isOne();
        assertThat(review.moneyFingerprint(order.id())).as(cell + " money").isEqualTo(money);
        assertThat(dispatch.lineRows(order.id())).as(cell + " lines").isEqualTo(lines);
        assertThat(outcomes.catalogFingerprint()).as(cell + " catalog").isEqualTo(catalog);
    }

    private HttpResponse<String> refused(String cell, ManualReviewTestApi.Placed order) throws Exception {
        var before = cancels.written(order.id());
        var answer = cancels.selfCancel(order);
        assertThat(answer.statusCode()).as(cell + " refused").isEqualTo(409);
        assertError(answer, 409, "STALE_UPDATE");
        assertThat(cancels.written(order.id())).as(cell).isEqualTo(before);
        return answer;
    }

    private Map<String, Long> moneyRowCounts() throws Exception {
        var counts = new LinkedHashMap<String, Long>();
        for (String table : review.moneyTables()) {
            counts.put(table, api.database().single("SELECT count(*) FROM " + table, Long.class));
        }
        return counts;
    }

    // ---- IT-38-01 Contract ----

    // IT-38-01: a Customer cancel (K6 API half) and b guest cancel (K7 API half)
    @Test
    @Tag("contract")
    void theOwnerCancelsPlacedAndConfirmedOrdersAsTheCustomer() throws Exception {
        var k = api.actor("CUSTOMER");
        var placed = review.plain(k);
        var confirmed = dispatch.confirmed(PLAIN, k, moderator);
        var guest = review.plain(null);
        String cookie = cancels.open(guest);
        var rows = new ArrayList<Executable>();
        for (var order : List.of(placed, confirmed, guest)) {
            String label = order.guest() ? "guest Placed" : order == placed ? "account Placed" : "account Confirmed";
            rows.add(() -> {
                long version = review.version(order.id());
                var shown = order.guest() ? tracked(cancels.guestCancel(cookie))
                        : accountDetail(cancels.customerCancel(k, order.id()));
                assertThat(shown).as(label).containsEntry("status", CANCELLED).containsEntry("cancellation", NONE)
                        .containsEntry("trackingNumber", order.tracking()).doesNotContainKey("version");
                if (!order.guest()) assertThat(shown).as(label).containsEntry("id", order.id());
                assertThat(review.version(order.id())).as(label).isEqualTo(version + 1);
                var row = cancels.cancellationRow(order.id());
                assertThat(row.byCustomer()).as(label).isTrue();
                assertThat(row.actor()).as(label).isNull();
                assertThat(cancels.cancellationActorId(order.id())).as(label).isNull();
                assertThat(row.note()).as(label).isNull();
                assertThat(row.hasRequestId()).as(label).isTrue();
                assertThat(row.orderVersion()).as(label).isEqualTo(version + 1);
                assertThat(lastHistory(cancels.staffView(moderator, order.id()))).as(label)
                        .containsEntry("status", CANCELLED).containsEntry("byCustomer", true)
                        .containsEntry("actor", null).containsEntry("note", null);
                assertThat(cancels.cancelEvents(order.id())).as(label).isOne();
            });
        }
        rows.add(() -> assertThat(items(OrderHistoryIT.page(checkout.history(k, "")), "items"))
                .as("history list").filteredOn(item -> List.of(placed.id(), confirmed.id()).contains(item.get("id")))
                .hasSize(2).extracting(item -> item.get("status")).containsOnly(CANCELLED));
        rows.add(() -> assertThat(tracked(checkout.trackedOrder(cookie))).as("guest view")
                .containsEntry("status", CANCELLED));
        assertAll(rows);
    }

    // IT-38-01: d staff cancel (K10); the reason is stripped before its 500-unit limit
    @Test
    @Tag("contract")
    void staffCancelPlacedConfirmedAndReadyOrdersWithAStrippedReason() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String p3 = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        var assignments = dispatch.assignmentRows(p3);
        long version = review.version(p3);
        // 500 UTF-16 units: the astral character counts as two.
        String longest = "📦" + "r".repeat(498);
        var shown = staffDetail(cancels.staffCancel(moderator, p3, version, "  " + longest + "\n "));
        assertThat(shown).containsEntry("status", CANCELLED).containsEntry("version", (int) version + 1);
        assertThat(lastHistory(shown)).containsEntry("status", CANCELLED).containsEntry("actor", moderator.username())
                .containsEntry("note", longest).containsEntry("byCustomer", false);
        var row = cancels.cancellationRow(p3);
        assertThat(row.from()).isEqualTo(READY);
        assertThat(row.actor()).isEqualTo(moderator.username());
        assertThat(row.note()).isEqualTo(longest);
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

    // IT-38-01: f stale staff version; customer bodies carry no version. IT-38-05: the reason limit and exact keys.
    @Test
    @Tag("contract")
    void aStaleStaffVersionIsRefusedAndCustomerBodiesWithAVersionAreInvalid() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = dispatch.confirmed(PLAIN, k, moderator);
        var guest = review.plain(null);
        long version = review.version(order.id());
        var before = cancels.written(order.id());
        var guestBefore = cancels.written(guest.id());
        assertError(cancels.staffCancel(moderator, order.id(), version - 1, REASON), 409, "STALE_UPDATE");
        assertError(cancels.customerCancel(k, order.id(), Map.of("version", version)), 400, "INVALID_REQUEST");
        assertError(cancels.guestCancel(cancels.open(guest), "{\"version\":" + review.version(guest.id()) + "}"),
                400, "INVALID_REQUEST");
        assertError(cancels.staffCancel(moderator, order.id(), version, "x".repeat(501)), 400, "INVALID_REQUEST");
        var extra = new LinkedHashMap<String, Object>(staffBody(version, REASON));
        extra.put("byCustomer", true);
        assertError(cancels.staffCancel(moderator, order.id(), extra), 400, "INVALID_REQUEST");
        assertThat(cancels.written(order.id())).isEqualTo(before);
        assertThat(cancels.written(guest.id())).isEqualTo(guestBefore);

        assertThat(staffDetail(cancels.staffCancel(moderator, order.id(), version, REASON)))
                .containsEntry("status", CANCELLED);
        var cancelled = cancels.written(order.id());
        assertError(cancels.staffCancel(moderator, order.id(), version, REASON), 409, "STALE_UPDATE");
        assertThat(cancels.written(order.id())).isEqualTo(cancelled);
        cancels.cancellationRow(order.id());                                            // one status row
        assertThat(cancels.cancelEvents(order.id())).isOne();
    }

    // IT-38-01: g views (K20 payload half; @cross-44-38); IT-38-05: markup is literal and staff-only
    @Test
    @Tag("contract")
    @Tag("security")
    void everyViewHasTheExactKeysAndCustomerViewsHoldNoReasonActorOrCutoff() throws Exception {
        var k = api.actor("CUSTOMER");
        var account = dispatch.confirmed(PLAIN, k, moderator);
        var guest = review.plain(null);
        for (var order : List.of(account, guest)) {
            staffDetail(cancels.staffCancel(moderator, order.id(), review.version(order.id()), MARKUP));
        }
        for (var order : List.of(account, guest)) {
            var raw = order.guest() ? checkout.trackedOrder(cancels.open(order))
                    : checkout.detail(k, order.id());
            var view = order.guest() ? tracked(raw) : accountDetail(raw);
            assertThat(view).containsEntry("cancellation", option(CANCELLED, DEFAULT_CUTOFF));
            assertThat(cancels.cancellationRow(order.id()).note()).as("literal for staff").isEqualTo(MARKUP);
            var staff = cancels.staffView(moderator, order.id());
            assertThat(lastHistory(staff)).as("literal for staff").containsEntry("note", MARKUP);
            assertThat(staff.keySet()).doesNotContain("cancellation", "cancellable", "canCancel");
            assertOmits(raw, List.of(MARKUP, "onerror", moderator.username(), DEFAULT_CUTOFF));
        }
        assertOmits(checkout.history(k, ""), List.of(MARKUP, "onerror", moderator.username()));
        assertThat(review.queueItem(moderator, "", account.id())).containsEntry("status", CANCELLED);
        var search = new LinkedHashMap<String, Object>();
        search.put("mobile", api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class,
                guest.id()));
        search.put("trackingNumber", guest.tracking());
        var found = checkout.staffGuestSearch(moderator, search);
        assertThat(found.statusCode()).isEqualTo(200);
        assertThat(found.body()).as("absent for customers").contains(CANCELLED).doesNotContain("onerror");
    }

    // IT-38-01: h Ticket 37 interplay (@cross-37-38)
    @Test
    @Tag("contract")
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
        assertThat(review.outboxEvents(rj.id())).contains("ORDER_REJECTED").doesNotContain("ORDER_CANCELLED");
    }

    // IT-38-01: i Ticket 40 interplay, j Ticket 34 interplay (@cross-40-38, @cross-34-38)
    @Test
    @Tag("contract")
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

    // ---- IT-38-05 Denied paths and logs ----

    // IT-38-05: identical 404s for another owner's, an unknown and a malformed id
    @Test
    @Tag("security")
    void foreignUnknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var k = api.actor("CUSTOMER");
        var k2 = api.actor("CUSTOMER");
        var foreign = review.plain(k2);
        var before = cancels.written(foreign.id());
        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(k, moderator)) {
            for (Object id : List.of(foreign.id(), UUID.randomUUID(), "not-a-uuid")) {
                answers.add(cancels.customerCancel(caller, id));
            }
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(foreign.id(), foreign.tracking()));
        }
        assertThat(answers).extracting(CancellationIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));
        for (Object id : List.of(UUID.randomUUID(), "not-a-uuid")) {
            assertError(cancels.staffCancel(moderator, id, 1, REASON), 404, "NOT_FOUND");
        }
        assertThat(cancels.written(foreign.id())).isEqualTo(before);
        cancels.cancelledOrder(null, foreign);                                          // positive control
    }

    // IT-38-05: guest cancel needs CSRF and a current grant; body parsed first (@cross-30-38, @cross-45-38)
    @Test
    @Tag("security")
    void guestCancelRefusesMissingTamperedExpiredRevokedAndBearerOnlyAccess() throws Exception {
        var g1 = review.plain(null);
        String cookie = cancels.open(g1);
        var before = cancels.written(g1.id());
        String expired = CancellationTestApi.forgedGuestToken(api.database(), g1.id(),
                Instant.now().minus(Duration.ofHours(2)));
        // Positive control for the forger: the same token issued now is accepted, so the expired refusal is the expiry.
        assertThat(tracked(checkout.trackedOrder(CancellationTestApi.forgedGuestToken(api.database(), g1.id(),
                Instant.now())))).containsEntry("trackingNumber", g1.tracking());
        var denied = new ArrayList<String>();
        denied.add(null);
        denied.add(cookie.substring(0, cookie.length() - 2) + (cookie.endsWith("A") ? "BB" : "AA"));
        denied.add(expired);
        for (String value : denied) {
            assertError(guest(checkout.csrf(), value, null, "{}"), 401, "AUTHENTICATION_REQUIRED");
        }
        assertError(guest(checkout.csrf(), null, api.actor("CUSTOMER").token(), "{}"), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(guest(null, cookie, null, "{}"), 403, "ACCESS_DENIED");
        for (String body : List.of("{\"version\":1}", "[]")) {
            assertError(guest(checkout.csrf(), null, null, body), 400, "INVALID_REQUEST");
        }
        assertThat(cancels.written(g1.id())).isEqualTo(before);

        var g2 = review.plain(null);
        var g2Before = cancels.written(g2.id());
        assertThat(tracked(cancels.guestCancel(cookie))).containsEntry("trackingNumber", g1.tracking());
        assertThat(cancels.written(g2.id())).as("only G1 can be affected").isEqualTo(g2Before);

        // Ticket 45: a delivered staff regeneration revokes the cookie derived from the old password.
        var g3 = review.plain(null);
        String g3Cookie = cancels.open(g3);
        int credential = api.database().single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid",
                Integer.class, g3.id());
        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(moderator, g3.id(),
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), credential, List.of("ADDRESS"), "VERIFIED",
                        "Caller confirmed the address.")));
        var g3Before = cancels.written(g3.id());
        assertError(cancels.guestCancel(g3Cookie), 401, "AUTHENTICATION_REQUIRED");
        assertThat(cancels.written(g3.id())).isEqualTo(g3Before);
        cancels.cancelledOrder(null, new ManualReviewTestApi.Placed(g3.id(), g3.tracking(), regenerated.password(),
                null));                                                                 // positive control
    }

    // IT-38-05: logs (D22)
    @Test
    @Tag("security")
    void logsHoldNoReasonActorRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var order = review.plain(customer.actor());
        var guest = review.plain(null);
        String cookie = cancels.open(guest);
        var staffOrder = review.plain(null);
        var staff = review.detail(moderator, order.id());
        String reason = "Synthetic log probe reason 3817";
        var secrets = new ArrayList<String>(List.of(order.tracking(), guest.tracking(), guest.guestPassword(),
                staffOrder.tracking(), customer.mobile(), customer.email(), reason, cookie, moderator.token(),
                admin.token(), customer.actor().token(),
                api.database().single("SELECT id::text FROM users WHERE username = ?", String.class,
                        admin.username())));
        object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        assertError(cancels.staffCancel(moderator, staffOrder.id(), staffBody(review.version(staffOrder.id()),
                reason + "\u0007")), 400, "INVALID_REQUEST");
        assertError(cancels.staffCancel(moderator, staffOrder.id(), review.version(staffOrder.id()) + 1, reason),
                409, "STALE_UPDATE");
        cancels.setCutoff(admin, CONFIRMED);
        assertError(cancels.cutoffWrite(admin, Map.of("cutoff", "DELIVERED")), 400, "INVALID_REQUEST");
        cancels.restoreDefault(admin);
        cancels.cutoff(admin);
        assertError(cancels.guestCancel(null), 401, "AUTHENTICATION_REQUIRED");
        cancels.customerCancel(customer.actor(), order.id());
        assertError(cancels.customerCancel(customer.actor(), order.id()), 409, "STALE_UPDATE");
        tracked(cancels.guestCancel(cookie));
        staffDetail(cancels.staffCancel(moderator, staffOrder.id(), review.version(staffOrder.id()), reason));
        review.detail(moderator, staffOrder.id());
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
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
        // equality across the three cutoffs (the setting read is constant).
        var detailCounts = new ArrayList<Long>();
        var trackedCounts = new ArrayList<Long>();
        var historyCounts = new ArrayList<Long>();
        var staffCounts = new ArrayList<Long>();
        for (String cutoff : CUTOFFS) {
            if (!cutoff.equals(cancels.storedCutoff())) cancels.setCutoff(admin, cutoff);
            detailCounts.add(statements("account detail " + cutoff, () -> checkout.detail(k, placed.id())));
            trackedCounts.add(statements("guest view " + cutoff, () -> checkout.trackedOrder(cookie)));
            historyCounts.add(statements("history list " + cutoff, () -> checkout.history(k, "")));
            staffCounts.add(statements("staff detail " + cutoff,
                    () -> checkout.staffDetail(moderator, placed.id())));
        }
        cancels.restoreDefault(admin);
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

    // IT-38-09: one ORDER_CANCELLED per accepted cancellation, at the status row's instant, sent once (K14); a failed
    // send keeps the cancellation, is listed, counts in the backlog signal and leaves the probes minimal
    @Test
    @Tag("contract")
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
            assertThat(cancelNoticeCreated(order.id())).isEqualTo(cancels.cancellationRow(order.id()).at());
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

        // Rejected send.
        var order = review.plain(noEmail.actor());
        notifications.drain();
        ControlledNotificationProviders.reset();
        cancels.cancelledOrder(null, order);
        Instant created = cancelNoticeCreated(order.id());
        Instant now = created.plus(Duration.ofMinutes(30));
        assertThat(api.application().bean(NotificationSignals.class).backlog(now, now).queued())
                .as("rejected send").isEqualTo(Duration.between(created, now));
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), "ORDER_CANCELLED", "SMS").state()).as("rejected send")
                .isEqualTo("FAILED");
        assertThat(cancels.storedStatus(order.id())).as("rejected send").isEqualTo(CANCELLED);
        assertThat(notifications.listed(moderator, order.tracking())).as("listed in Failed messages").isTrue();
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
    }

    // IT-38-04: f replay (K19, D18; @cross-25-38); E2E-34-16: the same after Confirm
    @Test
    @Tag("regression")
    void aPlacementReplayAfterConfirmOrCancellationAnswersTheStoredStatus() throws Exception {
        var customer = notifications.customer(false);

        // after Confirm; only a customer with an email gets the ORDER_CONFIRMED event
        var confirmed = notifications.accountOrder(notifications.customer(true).actor());
        String confirmedId = review.orderId(confirmed.tracking());
        assertThat(checkout.staffConfirm(moderator, confirmedId, Map.of("version", review.version(confirmedId)))
                .statusCode()).as("after Confirm: confirmed").isEqualTo(200);
        var fingerprint = checkout.fingerprint();
        var written = cancels.written(confirmedId);
        var after = notifications.replay(confirmed);
        assertThat(after.statusCode()).as("after Confirm").isEqualTo(200);
        assertThat(json(after).keySet()).as("after Confirm").containsExactly("order", "replayed");
        assertThat(json(after).get("replayed")).as("after Confirm").isEqualTo(true);
        assertThat(object(json(after).get("order"))).as("after Confirm").containsEntry("status", CONFIRMED);
        assertThat(checkout.fingerprint()).as("after Confirm: nothing written").isEqualTo(fingerprint);
        assertThat(cancels.written(confirmedId)).as("after Confirm: nothing written").isEqualTo(written);
        assertThat(review.outboxEvents(confirmedId)).as("after Confirm")
                .containsExactlyInAnyOrder("ORDER_PLACED", "ORDER_CONFIRMED");

        var placed = notifications.accountOrder(customer.actor());
        String orderId = review.orderId(placed.tracking());
        var shown = accountDetail(cancels.customerCancel(customer.actor(), orderId));
        assertThat(shown).containsEntry("status", CANCELLED);
        var before = checkout.fingerprint();

        var replay = notifications.replay(placed);
        assertThat(replay.statusCode()).isEqualTo(200);
        var body = json(replay);
        assertThat(body.keySet()).containsExactly("order", "replayed");
        assertThat(body.get("replayed")).isEqualTo(true);
        var order = object(body.get("order"));
        assertThat(order.keySet()).containsExactly("trackingNumber", "status", "paymentMethod", "placedAt", "summary");
        assertThat(order).containsEntry("trackingNumber", placed.tracking()).containsEntry("status", CANCELLED)
                .containsEntry("paymentMethod", api.database().single("SELECT payment_method FROM orders "
                        + "WHERE id = ?::uuid", String.class, orderId));
        assertThat(checkout.fingerprint()).as("nothing written").isEqualTo(before);

        var guest = notifications.guestOrder();
        String guestId = review.orderId(guest.tracking());
        cancels.staffCancelled(moderator, guestId);
        var guestReplay = json(notifications.replay(guest));
        assertThat(object(guestReplay.get("order"))).containsEntry("status", CANCELLED);
        assertThat(guestReplay.keySet()).doesNotContain("guestPassword");
    }

    // ---- Helpers ----

    private Instant cancelNoticeCreated(String orderId) throws Exception {
        return api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = 'ORDER_CANCELLED'", OffsetDateTime.class, orderId).toInstant();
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

    /** Statements prepared while one request is answered {@code 200}. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        Statistics statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var response = request.call();
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        assertThat(count).as("%s: statistics measured this request", label).isPositive();
        return count;
    }

    /** A guest cancel with each part only when given: CSRF pair, access cookie, Bearer token; JSON body as given. */
    private HttpResponse<String> guest(String csrf, String cookie, String bearer, String body) throws Exception {
        var headers = new HashMap<>(trackingHeaders(csrf, cookie, true));
        if (bearer != null) headers.put("Authorization", "Bearer " + bearer);
        return api.application().send("POST", GUEST_CANCEL, headers, body);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }
}
