package bd.mediwish.catalog;

import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.json.JsonMapper;

import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.WorkQueueTestApi.QUEUES;
import static bd.mediwish.catalog.WorkQueueTestApi.count;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 work queues on real PostgreSQL with the real migrations: the empty store (IT-48-01a), finished Orders
 * (01b), one Order through every queue (IT-48-02a to k), one fleet with every queue filled (IT-48-03, with 01c to e,
 * 05a to c, 06h and i and 08d), and one snapshot of counts and delivery load under pickups (07c). Boundaries, the load
 * order and cap and the reconfigured boundaries are in {@code WorkQueueAgingIT}.
 *
 * <p>Time is controlled in SQL ({@link WorkQueueTestApi#ageBy}); the JVM zone is pinned to UTC; the notification worker
 * runs only through {@code NotificationTestApi.runOnce}/{@code drain}. IT-48-01a needs the empty schema and runs first;
 * every other test reads the route first, compares with that baseline and closes the Orders it opened.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-48 work queues (@cross-34-48, @cross-37-48, @cross-39-48, @cross-40-48, @cross-41-48, "
        + "@cross-42-48, @cross-35-48, @cross-36-48, @cross-52-48)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkQueueIT {
    private static final int ORDERS = 30;
    private static final int READS = 200;
    private static final int READERS = 8;
    private static final JsonMapper MAPPER = JsonMapper.builder().build();
    private static final DispatchTestApi.Kind PLAIN = DispatchTestApi.Kind.PLAIN;
    private static final DispatchTestApi.Kind FLAGGED = DispatchTestApi.Kind.FLAGGED;
    /** The tabs that list oldest first by the queue's own anchor (section 8.1 IT-48-03). */
    private static final List<String> OLDEST_FIRST = List.of("PLACED", "REVIEW", "FAILED_DELIVERY", "CASH_TO_RECORD",
            "REFUNDS", "REFUNDS_TO_SEND");
    /** Every key a body may carry at any depth (C2). */
    private static final Set<String> C2_KEYS = Set.of("asOf", "agingBoundaryHours", "queues", "queue", "count",
            "oldestSince", "aging", "deliveryLoad", "people", "totalPeople", "username", "ready", "out");

    private TimeZone previousZone;
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CancellationTestApi cancels;
    private OrderRevisionTestApi revisions;
    private CancellationRequestTestApi requests;
    private WorkQueueTestApi work;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private DispatchTestApi.Person assignee;

    @BeforeAll
    void start() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var stack = WorkQueueTestApi.stack(api);
        checkout = stack.checkout();
        notifications = stack.notifications();
        review = stack.review();
        dispatch = stack.dispatch();
        outcomes = stack.outcomes();
        collections = stack.collections();
        refunds = stack.refunds();
        cancels = stack.cancels();
        revisions = stack.revisions();
        requests = stack.requests();
        work = stack.work();
        moderator = stack.moderator();
        admin = stack.admin();
        assignee = stack.assignee();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(previousZone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-48-01a: runs first, on a fresh schema
    @Test
    @Order(1)
    @DisplayName("IT-48-01a an empty store answers the exact body of zeroes, bracketed by the database clock")
    void anEmptyStoreHasTheExactShape() throws Exception {
        var shown = work.bracketed(moderator);
        expectEmpty(shown.body());
        assertThat(shown.before()).isBeforeOrEqualTo(shown.after());
        var asAdmin = work.bothRoles(moderator, admin);
        expectEmpty(asAdmin);
        work.verified(moderator, admin);
    }

    // IT-48-01b: runs second, still on an empty store
    @Test
    @Order(2)
    @DisplayName("IT-48-01b finished Orders (collected, returned, cancelled, rejected, refunded, refund rejected) are "
            + "in no queue (IT-48-02m, 05d, @cross-37-48, @cross-38-48)")
    void terminalOrdersAreInNoQueue() throws Exception {
        var base = work.verified(moderator, admin);
        var failed = outcomes.failedOrder(PLAIN, null, moderator, assignee);
        var flagged = dispatch.confirmed(FLAGGED, null, moderator);
        var declined = refunds.pendingRequest(null, moderator, assignee);
        // positive control: each of them is counted before its final step
        expectDelta(base, plus("FAILED_DELIVERY", 1, "CONFIRMED", 1, "REVIEW", 1, "REFUNDS", 1));

        collections.collectedOrder(PLAIN, null, moderator, assignee);
        cancels.staffCancelled(moderator, dispatch.confirmed(PLAIN, null, moderator).id());
        reject(review.flagged(null).id());                                                  // rejected while Placed
        var refunded = approvedInFull(null);
        refunds.recordedRefund(moderator, refunded.id(), RefundTestApi.money(refunded.paid()), null);
        assertThat(outcomes.returned(moderator, failed.id(), review.version(failed.id())).statusCode())
                .as("returned").isEqualTo(200);
        reject(flagged.id());                                                              // rejected while Confirmed
        refunds.rejected(moderator, declined.id(), RefundTestApi.REJECTION);

        assertThat(WorkQueueTestApi.withoutAsOf(work.verified(moderator, admin))).as("as before")
                .isEqualTo(WorkQueueTestApi.withoutAsOf(base));
    }

    // ---- IT-48-02: I1, one Order through every queue ----

    // IT-48-02a to k: the chain on Order P, flagged line quantity 2 (revisable), driven through the API
    @Test
    @Order(3)
    @Tag("regression")
    @DisplayName("IT-48-02a to k one Order through every queue, clock advanced, both dashboards "
            + "(@cross-37-48 @cross-39-48 @cross-40-48 @cross-41-48 @cross-42-48 @cross-35-48 @cross-36-48 @cross-52-48)")
    void oneAccountOrderMovesThroughEveryQueue() throws Exception {
        var products = revisions.revisionProducts();
        var k = notifications.customer(false).actor();
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var base = work.body(moderator);
        var p = revisions.flaggedMixedOrder(products, k);
        var held = new Held(p, d1);
        String id = p.id();
        try {
            // a to d: placed, aged 30 h, confirmed, approved, revised down and approved again
            reviewLeg(p, revisions.lineOf(id, products.flagged()), base);

            // e: ready with D1: Confirmed leaves, Ready takes the Order with the placement anchor (D4); load D1 {1, 0}
            dispatch.markReady(p, moderator, d1);
            Instant anchor = placedAt(id);
            var body = expectDelta(base, plus("READY_FOR_DELIVERY", 1));
            expectOldest(base, body, "READY_FOR_DELIVERY", anchor);
            expectAging(base, body, "READY_FOR_DELIVERY", 0, 1, 0);
            expectLoad(body, d1, 1, 0);
            expectTotalPeople(base, body, 1);

            // f: picked up, then two more days: Out in the third bucket, age 78 h from asOf; load D1 {0, 1}
            dispatch.pickedUp(d1, id);
            work.ageBy(id, Duration.ofDays(2));
            anchor = placedAt(id);
            body = expectDelta(base, plus("OUT_FOR_DELIVERY", 1));
            expectOldest(base, body, "OUT_FOR_DELIVERY", anchor);
            expectAging(base, body, "OUT_FOR_DELIVERY", 0, 0, 1);
            expectAge(base, body, "OUT_FOR_DELIVERY", Duration.ofHours(78));
            expectLoad(body, d1, 0, 1);
            expectTotalPeople(base, body, 1);

            // g: D1 fails the attempt: Failed delivery keeps the placement anchor (no failure-time aging, D4); D1 leaves
            outcomes.markFailed(d1, id, DeliveryOutcomeTestApi.NOTE);
            body = expectDelta(base, plus("FAILED_DELIVERY", 1));
            expectOldest(base, body, "FAILED_DELIVERY", anchor);
            expectAging(base, body, "FAILED_DELIVERY", 0, 0, 1);
            assertThat(WorkQueueTestApi.person(body, d1.username())).as("D1 left the load").isNull();
            expectTotalPeople(base, body, 0);

            // h: M retries with D2, who delivers: Out +1 then -1, Cash to record +1 aged from placement
            held = new Held(p, d2);
            outcomes.retried(moderator, id, d2);
            body = expectDelta(base, plus("OUT_FOR_DELIVERY", 1));
            expectOldest(base, body, "OUT_FOR_DELIVERY", anchor);
            expectLoad(body, d2, 0, 1);
            expectTotalPeople(base, body, 1);
            assertThat(outcomes.delivered(d2.session(), id, review.version(id)).statusCode()).as("D2 delivers")
                    .isEqualTo(200);
            body = expectDelta(base, plus("CASH_TO_RECORD", 1));
            expectOldest(base, body, "CASH_TO_RECORD", anchor);
            expectAging(base, body, "CASH_TO_RECORD", 0, 0, 1);
            assertThat(WorkQueueTestApi.person(body, d2.username())).as("D2 left the load").isNull();
            expectTotalPeople(base, body, 0);

            // i: record, void, record again: Cash to record -1, +1, -1
            collections.recorded(moderator, id, null, null);
            expectDelta(base, plus());
            assertThat(collections.voidCollection(moderator, id, review.version(id), CodCollectionTestApi.REASON)
                    .statusCode()).as("void").isEqualTo(200);
            expectDelta(base, plus("CASH_TO_RECORD", 1));
            collections.recorded(moderator, id, null, null);
            expectDelta(base, plus());

            // j: ten days older; K requests a refund: Refunds +1 aged from the request (about 0), not from the Order
            work.ageBy(id, Duration.ofDays(10));
            var pending = refunds.pending(p, moderator);
            body = expectDelta(base, plus("REFUNDS", 1));
            expectAging(base, body, "REFUNDS", 1, 0, 0);
            expectAge(base, body, "REFUNDS", Duration.ZERO);
            //    two more days: Refunds in the second bucket
            work.ageBy(id, Duration.ofDays(2));
            body = expectDelta(base, plus("REFUNDS", 1));
            expectAging(base, body, "REFUNDS", 0, 1, 0);
            expectAge(base, body, "REFUNDS", Duration.ofDays(2));
            //    M approves: Refunds -1, Refunds to send +1 aged from the decision (about 0)
            String approved = RefundTestApi.money(pending.paid());
            refunds.approve(pending, moderator, approved);
            body = expectDelta(base, plus("REFUNDS_TO_SEND", 1));
            expectAging(base, body, "REFUNDS_TO_SEND", 1, 0, 0);
            expectAge(base, body, "REFUNDS_TO_SEND", Duration.ZERO);

            // k: the failed-message routine around row j's last step: M records the refund, which creates P's single
            //    REFUND_COMPLETED event; that delivery is driven to FAILED and counted, then followed up
            work.failedMessage("REFUND_COMPLETED", () -> {
                refunds.recordedRefund(moderator, id, approved, null);
                return p.tracking();
            });
            body = expectDelta(base, plus("MESSAGES", 1));
            assertThat(WorkQueueTestApi.oldest(body, "MESSAGES")).isNull();
            assertThat(WorkQueueTestApi.aging(body, "MESSAGES")).isNull();
            var shown = notifications.staffMessages(moderator, id);
            var open = NotificationTestApi.openTriples(shown);
            assertThat(open).as("the one failed message").containsExactly("REFUND_COMPLETED/SMS#1");
            notifications.followUp(moderator, id, NotificationTestApi.triples(open));
            expectDelta(base, plus());
        } finally {
            closeAll(List.of(held));
        }
        expectDelta(base, plus());
    }

    // ---- IT-48-03: parity, the independent oracle and everything one fleet read must hold ----

    @Test
    @Order(4)
    @Tag("regression")
    @Tag("security")
    @DisplayName("IT-48-03 one fleet in every queue: counts equal their tabs and the oracle, old work stays, reads "
            + "write nothing and no identifier leaves (@cross-34-48, @cross-50-48, @cross-52-48)")
    void everyCountEqualsItsTabAndTheOracle(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var account = customer.actor();
        var d1 = dispatch.deliveryPerson();
        var base = work.body(moderator);
        var open = new ArrayList<Held>();
        try {
            // A guest and an account Order in every queue. In fleet order: 0 failed message, 1 Placed, 2 flagged
            // Placed, 3 Confirmed, 4 flagged Confirmed, 5 Ready, 6 Out, 7 Failed, 8 Delivered, 9 pending, 10 approved
            var guests = fleet(1, null, d1, 1);
            open.addAll(guests);
            var accounts = fleet(1, account, d1, 1);
            open.addAll(accounts);
            var requested = requests.outOrder(null, moderator, d1);
            open.add(new Held(requested, d1));
            requests.requestedOrder(moderator, requested, CancellationRequestTestApi.CUSTOMER_REQUEST);
            // finished Orders, in no queue, for the detail reads
            var cancelled = review.plain(null);
            cancels.staffCancelled(moderator, cancelled.id());
            var rejected = review.flagged(null);
            reject(rejected.id());
            var refunded = approvedInFull(null);
            refunds.recordedRefund(moderator, refunded.id(), RefundTestApi.money(refunded.paid()), null);
            // Last, because the routines above drain: this Order's message is not sent yet.
            var unsent = review.plain(null);
            open.add(new Held(unsent, d1));

            var accountOrderId = accounts.get(1).order().id();
            var logSecrets = logSecrets(customer, d1, open, accountOrderId);
            var bodySecrets = bodySecrets(customer, open);
            int offset = output.getAll().length();

            // ---- counts ----
            var body = expectDelta(base, and(fleetPlus(2, 2), "OUT_FOR_DELIVERY", 1, "PLACED", 1));
            for (String queue : QUEUES) {
                assertThat(WorkQueueTestApi.count(body, queue) - WorkQueueTestApi.count(base, queue))
                        .as("counts: %s has at least two fixture Orders", queue).isGreaterThanOrEqualTo(2);
            }
            assertThat(WorkQueueTestApi.count(body, "MESSAGES") - WorkQueueTestApi.count(base, "MESSAGES"))
                    .as("counts: the unsent message is not a failed one").isEqualTo(2);
            // every count equals its tab (verified); the oldest-first tabs start with the Order at oldestSince
            for (String queue : OLDEST_FIRST) {
                var page = json(checkout.staffQueue(moderator, WorkQueueTestApi.FILTERS.get(queue)));
                @SuppressWarnings("unchecked")
                var items = (List<Map<String, Object>>) page.get("items");
                assertThat(items).as("first page of %s", queue).isNotEmpty();
                String first = (String) items.getFirst().get("trackingNumber");
                assertThat(anchorOf(queue, first)).as("first item of the %s tab", queue)
                        .isEqualTo(WorkQueueTestApi.oldest(body, queue));
            }
            assertThat(WorkQueueTestApi.person(body, d1.username())).as("counts: load of the fleet's delivery person")
                    .containsEntry("ready", 2).containsEntry("out", 3);

            // ---- old work (R1) ----
            RefundTestApi.withinDhakaDay(today -> oldWorkStays(today, guests));

            // ---- oldest moves on ----
            var failedMessage = guests.get(0).order();                     // placed first, so it is the oldest Placed
            var next = guests.get(1).order();
            assertThat(WorkQueueTestApi.oldest(work.body(moderator), "PLACED")).as("oldest moves on: before")
                    .isEqualTo(placedAt(failedMessage.id()));
            assertThat(checkout.staffConfirm(moderator, failedMessage.id(),
                    Map.of("version", review.version(failedMessage.id()))).statusCode()).as("confirm").isEqualTo(200);
            var moved = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.oldest(moved, "PLACED")).as("oldest moves on: the next Placed Order")
                    .isEqualTo(placedAt(next.id()));
            assertThat(WorkQueueTestApi.oldest(moved, "CONFIRMED")).as("the confirmed Order keeps its placement")
                    .isEqualTo(placedAt(failedMessage.id()));

            // ---- reads write nothing ----
            readsWriteNothing(account, accountOrderId, d1, next, Map.of(
                    "manual review", rejected.id(), "cancellation", cancelled.id(),
                    "Cancellation Request", requested.id(), "collection", guests.get(9).order().id(),
                    "Refund", refunded.id()));

            // ---- no identifiers ----
            for (var actor : List.of(moderator, admin)) {
                var response = work.read(actor);
                assertThat(response.statusCode()).as("no identifiers: read").isEqualTo(200);
                assertOmits(response, bodySecrets);
                var shown = WorkQueueTestApi.expectWorkQueues(response);
                assertThat(allKeys(shown)).as("exactly the C2 keys at any depth")
                        .containsExactlyInAnyOrderElementsOf(C2_KEYS);
                for (var person : WorkQueueTestApi.people(shown)) {
                    assertThat(person.keySet()).containsExactly("username", "ready", "out");
                }
            }
            var detail = checkout.staffDetail(moderator, accountOrderId);
            assertThat(detail.statusCode()).isEqualTo(200);
            assertThat(json(detail)).as("no customer user id on an Order that is not the viewer's own")
                    .doesNotContainKey("customerUserId").doesNotContainKey("userId");
            assertThat(detail.body()).doesNotContain(account.userId().toString());

            // ---- logs ----
            assertError(api.send("GET", WorkQueueTestApi.ROUTE + "?period=ZzQueryProbe", moderator, null), 400,
                    "INVALID_REQUEST");
            String logged = output.getAll().substring(offset);
            assertThat(logged).as("logs: positive control, the request log is captured")
                    .contains("\"message\":\"HTTP response status=");
            assertOmits("captured output of the fleet reads", logged, logSecrets);
        } finally {
            closeAll(open);
        }
        expectDelta(base, plus());
    }

    /**
     * Every guest fleet Order made 400 days older: still counted, in the third bucket, although a 366-day report ending
     * today no longer holds any of them.
     */
    private void oldWorkStays(LocalDate today, List<Held> guests) throws Exception {
        String report = ReportTestApi.ROUTE + ReportTestApi.range(today.minusDays(365), today);
        long placed = ReportTestApi.expectReport(api.send("GET", report, moderator, null)).ordersPlaced();
        var before = work.verified(moderator, admin);
        for (var held : guests) work.ageBy(held.order().id(), Duration.ofDays(400));
        var after = work.verified(moderator, admin);

        assertThat(WorkQueueTestApi.counts(after)).as("old work: counts unchanged")
                .isEqualTo(WorkQueueTestApi.counts(before));
        var aged = plus("PLACED", 3, "CONFIRMED", 2, "READY_FOR_DELIVERY", 1, "OUT_FOR_DELIVERY", 1,
                "FAILED_DELIVERY", 1, "REVIEW", 2, "CASH_TO_RECORD", 1, "REFUNDS", 1, "REFUNDS_TO_SEND", 1);
        for (var queue : aged.entrySet()) {
            expectAging(before, after, queue.getKey(), -queue.getValue(), 0, queue.getValue());
            assertThat(WorkQueueTestApi.oldest(after, queue.getKey())).as("old work: %s oldestSince", queue.getKey())
                    .isBeforeOrEqualTo(WorkQueueTestApi.asOf(after).minus(Duration.ofDays(400)));
        }
        assertThat(ReportTestApi.expectReport(api.send("GET", report, moderator, null)).ordersPlaced())
                .as("old work: the report no longer holds the aged Orders").isEqualTo(placed - guests.size());
    }

    /**
     * Case 96: a successful read changes no table. Each read has its own name and actor, answers {@code 200}, and every
     * table of the schema is hashed again after it.
     */
    private void readsWriteNothing(CatalogTestApi.Actor account, String accountOrderId, DispatchTestApi.Person d1,
                                   ManualReviewTestApi.Placed guest, Map<String, String> details) throws Exception {
        var lookup = checkout.lookupGuest(guest.tracking(), guest.guestPassword());          // a command, not a read
        assertThat(lookup.statusCode()).as("guest lookup").isEqualTo(204);
        String cookie = CheckoutApi.accessCookie(lookup);

        var reads = new LinkedHashMap<String, Callable<HttpResponse<String>>>();
        reads.put("work queues (Moderator)", () -> work.read(moderator));
        reads.put("work queues (Admin)", () -> work.read(admin));
        reads.put("account Order list (the account)", () -> checkout.history(account, ""));
        reads.put("account Order detail (the account)", () -> checkout.detail(account, accountOrderId));
        reads.put("guest tracking (the guest cookie)", () -> checkout.trackedOrder(cookie));
        WorkQueueTestApi.FILTERS.values().stream().filter(filter -> filter != null).forEach(filter -> reads.put(
                "staff Order list " + filter + " (Moderator)", () -> checkout.staffQueue(moderator, filter)));
        details.forEach((kind, id) -> reads.put("staff detail of an Order with a " + kind + " (Moderator)",
                () -> checkout.staffDetail(moderator, id)));
        for (String status : List.of("READY_FOR_DELIVERY", "OUT_FOR_DELIVERY")) {
            reads.put("delivery list " + status + " (the delivery person)",
                    () -> dispatch.deliveryOrders(d1.session(), "?status=" + status));
        }
        reads.put("account recovery overview (Admin)", () -> api.send("GET",
                "/api/admin/users/" + account.userId() + "/account-recovery", admin, null));

        var hashes = api.catalog().tableHashes(List.of());
        assertThat(hashes).containsKeys("orders", "users", "user_sessions", "refund_requests", "cod_collections",
                "outbox_events", "notification_deliveries");
        var soft = new SoftAssertions();
        for (var read : reads.entrySet()) {
            soft.assertThat(read.getValue().call().statusCode()).as("%s status", read.getKey()).isEqualTo(200);
            var after = api.catalog().tableHashes(List.of());
            soft.assertThat(after).as("reads write nothing: %s", read.getKey()).isEqualTo(hashes);
            hashes = after;
        }
        soft.assertAll();
    }

    /** Every value of a customer, staff member or delivery person that the logs of the fleet's reads must not hold. */
    private List<String> logSecrets(NotificationTestApi.Customer customer, DispatchTestApi.Person d1, List<Held> open,
                                    String accountOrderId) throws Exception {
        var secrets = new ArrayList<String>(List.of(customer.mobile(), customer.email(), customer.actor().token(),
                moderator.token(), admin.token(), d1.session().token(), d1.username(), "ZzQueryProbe",
                api.database().single("SELECT id::text FROM users WHERE username = ?", String.class,
                        admin.username())));
        for (var held : open) secrets.add(held.order().tracking());
        var staff = json(checkout.staffDetail(moderator, accountOrderId));
        DiscountTestApi.object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
        DiscountTestApi.items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));
        secrets.removeIf(secret -> secret == null || secret.isBlank() || "null".equals(secret));
        return secrets;
    }

    /** Every identifier and contact value of the open Orders, raw, JSON-escaped and URL-encoded. */
    private List<String> bodySecrets(NotificationTestApi.Customer customer, List<Held> open) throws Exception {
        var secrets = new ArrayList<String>(List.of(customer.actor().username(),
                customer.actor().userId().toString(), customer.actor().token(), customer.mobile(), customer.email(),
                moderator.token(), admin.token()));
        for (var held : open) {
            secrets.add(held.order().id());
            secrets.add(held.order().tracking());
            if (held.order().guestPassword() != null) secrets.add(held.order().guestPassword());
            secrets.addAll(api.database().query("SELECT recipient_name || chr(10) || mobile || chr(10) || "
                    + "address_line FROM orders WHERE id = ?::uuid", row -> row.getString(1), held.order().id())
                    .stream().flatMap(text -> java.util.Arrays.stream(text.split("\n"))).toList());
        }
        var forms = new ArrayList<String>();
        for (String secret : secrets) {
            if (secret == null || secret.length() < 8) continue;
            forms.add(secret);
            String escaped = MAPPER.writeValueAsString(secret);
            forms.add(escaped.substring(1, escaped.length() - 1));
            forms.add(URLEncoder.encode(secret, StandardCharsets.UTF_8));
        }
        assertThat(forms).as("the fixture has values worth scanning for").hasSizeGreaterThan(12);
        return forms;
    }

    // ---- IT-48-07: one snapshot ----

    // IT-48-07c: tear detector, queue counts against the delivery load
    @Test
    @Order(5)
    @Tag("concurrency")
    @DisplayName("IT-48-07c the delivery load and the queue counts agree in every body while 30 Ready Orders are "
            + "picked up under 200 reads")
    void queuesAndLoadShareOneSnapshot() throws Exception {
        var people = List.of(dispatch.deliveryPerson(), dispatch.deliveryPerson(),
                dispatch.deliveryPerson());
        var baseline = work.body(moderator);
        long ready = count(baseline, "READY_FOR_DELIVERY");
        long out = count(baseline, "OUT_FOR_DELIVERY");
        assertThat(WorkQueueTestApi.totalPeople(baseline)).as("every person with load is listed, so the sums are whole")
                .isLessThanOrEqualTo(WorkQueueTestApi.LOAD_LIMIT - people.size());
        var orders = new ArrayList<DispatchTestApi.Ready>();
        var owners = new ArrayList<DispatchTestApi.Person>();
        try {
            for (int i = 0; i < ORDERS; i++) {
                var person = people.get(i % people.size());
                orders.add(dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, null, moderator, person));
                owners.add(person);
            }
            var populated = work.body(moderator);
            assertThat(count(populated, "READY_FOR_DELIVERY")).isEqualTo(ready + ORDERS);

            var writer = new AtomicBoolean(true);
            var bodies = Collections.synchronizedList(new ArrayList<Map<String, Object>>());
            var reads = new AtomicInteger();
            try (var executor = Executors.newFixedThreadPool(READERS + 1)) {
                var gate = new CountDownLatch(1);
                Future<?> picking = executor.submit(() -> {
                    try {
                        gate.await(10, TimeUnit.SECONDS);
                        for (int i = 0; i < orders.size(); i++) dispatch.pickedUp(owners.get(i), orders.get(i).id());
                        return null;
                    } finally {
                        writer.set(false);
                    }
                });
                var readers = new ArrayList<Future<?>>();
                for (int r = 0; r < READERS; r++) {
                    var actor = r % 2 == 0 ? moderator : admin;
                    readers.add(executor.submit(() -> {
                        gate.await(10, TimeUnit.SECONDS);
                        while (writer.get() || reads.get() < READS) {
                            bodies.add(work.body(actor));
                            reads.incrementAndGet();
                        }
                        return null;
                    }));
                }
                gate.countDown();
                picking.get(120, TimeUnit.SECONDS);
                for (var reader : readers) reader.get(60, TimeUnit.SECONDS);
            }
            assertThat(bodies).hasSizeGreaterThanOrEqualTo(READS);
            synchronized (bodies) {
                for (var body : bodies) {
                    long listedReady = WorkQueueTestApi.people(body).stream()
                            .mapToLong(p -> ((Number) p.get("ready")).longValue()).sum();
                    long listedOut = WorkQueueTestApi.people(body).stream()
                            .mapToLong(p -> ((Number) p.get("out")).longValue()).sum();
                    assertThat(WorkQueueTestApi.totalPeople(body)).as("all people with load are listed")
                            .isLessThanOrEqualTo(WorkQueueTestApi.LOAD_LIMIT);
                    assertThat(listedReady).as("Sum of people.ready = READY_FOR_DELIVERY.count: one snapshot, no tear")
                            .isEqualTo(count(body, "READY_FOR_DELIVERY"));
                    assertThat(listedOut).as("Sum of people.out = OUT_FOR_DELIVERY.count")
                            .isEqualTo(count(body, "OUT_FOR_DELIVERY"));
                    assertThat(count(body, "READY_FOR_DELIVERY") + count(body, "OUT_FOR_DELIVERY"))
                            .as("a pickup moves an Order from one queue to the other").isEqualTo(ready + out + ORDERS);
                }
            }
            var after = work.body(moderator);
            assertThat(count(after, "READY_FOR_DELIVERY")).isEqualTo(ready);
            assertThat(count(after, "OUT_FOR_DELIVERY")).isEqualTo(out + ORDERS);
        } finally {
            for (int i = 0; i < orders.size(); i++) work.closeOut(orders.get(i).order(), owners.get(i));
        }
        var closed = work.body(moderator);
        assertThat(count(closed, "READY_FOR_DELIVERY")).isEqualTo(ready);
        assertThat(count(closed, "OUT_FOR_DELIVERY")).isEqualTo(out);
    }

    // ---- Fixtures ----

    /** An Order and the person who must deliver it (for the close-out path of an Out Order). */
    private record Held(ManualReviewTestApi.Placed order, DispatchTestApi.Person assignee) {}

    /**
     * {@code n} Orders in every queue for {@code customer} (a guest when null) and {@code messages} Placed Orders with a
     * failed message. Flagged Orders add overlap: {@code n} Placed and {@code n} Confirmed are flagged, so Review holds
     * {@code 2n}. Expected deltas: {@link #fleetPlus}.
     */
    private List<Held> fleet(int n, CatalogTestApi.Actor customer, DispatchTestApi.Person who, int messages)
            throws Exception {
        var held = new ArrayList<Held>();
        for (int i = 0; i < messages; i++) {                                         // each routine is self-contained
            var order = failedPlacedOrder(customer);
            held.add(new Held(order, who));
        }
        for (int i = 0; i < n; i++) {
            held.add(new Held(review.plain(customer), who));                         // Placed
            held.add(new Held(review.flagged(customer), who));                       // Placed and Review
            held.add(new Held(dispatch.confirmed(PLAIN, customer, moderator), who)); // Confirmed
            held.add(new Held(dispatch.confirmed(FLAGGED, customer, moderator), who)); // Confirmed and Review
            held.add(new Held(dispatch.readyOrder(PLAIN, customer, moderator, who).order(), who));
            held.add(new Held(outcomes.outOrder(PLAIN, customer, moderator, who), who));
            held.add(new Held(outcomes.failedOrder(PLAIN, customer, moderator, who), who));
            held.add(new Held(collections.deliveredOrder(PLAIN, customer, moderator, who), who));
            held.add(new Held(refunds.pendingRequest(customer, moderator, who).order(), who));
            held.add(new Held(approvedInFull(customer, who).order(), who));
        }
        return held;
    }

    /** What {@link #fleet} adds to each queue. */
    private static Map<String, Long> fleetPlus(int n, int messages) {
        return plus("PLACED", 2L * n + messages, "CONFIRMED", 2L * n, "READY_FOR_DELIVERY", n, "OUT_FOR_DELIVERY", n,
                "FAILED_DELIVERY", n, "REVIEW", 2L * n, "CASH_TO_RECORD", n, "REFUNDS", n, "REFUNDS_TO_SEND", n,
                "MESSAGES", messages);
    }

    /** A freshly placed Order whose single {@code ORDER_PLACED} SMS delivery was driven to {@code FAILED}. */
    private ManualReviewTestApi.Placed failedPlacedOrder(CatalogTestApi.Actor customer) throws Exception {
        if (customer == null) return work.failedPlacedMessage();
        var holder = new ManualReviewTestApi.Placed[1];
        work.failedMessage("ORDER_PLACED", () -> {
            holder[0] = review.plain(customer);
            return holder[0].tracking();
        });
        return holder[0];
    }

    private RefundTestApi.Pending approvedInFull(CatalogTestApi.Actor customer) throws Exception {
        return approvedInFull(customer, assignee);
    }

    private void reject(String orderId) throws Exception {
        assertThat(review.reject(moderator, orderId, review.version(orderId), "Synthetic reason.").statusCode())
                .as("review reject").isEqualTo(200);
    }

    /** A collected Order with its refund request approved for the whole amount paid. */
    private RefundTestApi.Pending approvedInFull(CatalogTestApi.Actor customer, DispatchTestApi.Person who)
            throws Exception {
        var pending = refunds.pendingRequest(customer, moderator, who);
        return refunds.approve(pending, moderator, RefundTestApi.money(pending.paid()));
    }

    /** Closes each Order by the path its status allows (support cannot cancel an Out or a Failed delivery Order). */
    private void closeAll(List<Held> held) throws Exception {
        for (var entry : held) work.closeOut(entry.order(), entry.assignee());
    }

    // ---- The I1 review leg (rows a to d), shared by P and the guest Order ----

    /**
     * IT-48-02 rows a to d on {@code order} (flagged line quantity 2): placed, aged 30 h, confirmed unapproved,
     * approved, revised down (a new contents revision) and approved again. Leaves it Confirmed and approved, aged
     * 30 h; every figure is a delta from {@code base}.
     */
    private void reviewLeg(ManualReviewTestApi.Placed order, int flaggedLine, Map<String, Object> base)
            throws Exception {
        String id = order.id();
        // a: placed
        Instant anchor = placedAt(id);
        var body = expectDelta(base, plus("PLACED", 1, "REVIEW", 1));
        expectOldest(base, body, "PLACED", anchor);
        expectOldest(base, body, "REVIEW", anchor);
        expectAging(base, body, "PLACED", 1, 0, 0);
        expectAging(base, body, "REVIEW", 1, 0, 0);

        // b: 30 hours later: both in the second bucket, counts unchanged
        work.ageBy(id, Duration.ofHours(30));
        anchor = placedAt(id);
        body = expectDelta(base, plus("PLACED", 1, "REVIEW", 1));
        expectOldest(base, body, "PLACED", anchor);
        expectAging(base, body, "PLACED", 0, 1, 0);
        expectAging(base, body, "REVIEW", 0, 1, 0);
        expectAge(base, body, "PLACED", Duration.ofHours(30));
        expectAge(base, body, "REVIEW", Duration.ofHours(30));

        // c: confirmed, not yet approved: Placed -1, Confirmed +1, Review still +1 (overlap)
        revisions.confirm(moderator, order);
        body = expectDelta(base, plus("CONFIRMED", 1, "REVIEW", 1));
        expectOldest(base, body, "CONFIRMED", anchor);
        expectAging(base, body, "CONFIRMED", 0, 1, 0);
        expectAging(base, body, "PLACED", 0, 0, 0);

        // d: approved (Review -1); revised down (Review +1, a new contents revision); approved again (Review -1)
        revisions.approve(moderator, order);
        expectDelta(base, plus("CONFIRMED", 1));
        revisions.revised(moderator, id, OrderRevisionTestApi.to(flaggedLine, 1));
        body = expectDelta(base, plus("CONFIRMED", 1, "REVIEW", 1));
        expectOldest(base, body, "REVIEW", anchor);
        revisions.approve(moderator, order);
        expectDelta(base, plus("CONFIRMED", 1));
    }

    // ---- Assertions ----

    /** The C3 body: ten queues in order, zeros, nulls, boundaries 24 and 72, no delivery people. */
    private static void expectEmpty(Map<String, Object> body) {
        WorkQueueTestApi.expectWorkQueues(body);
        assertThat(WorkQueueTestApi.boundaries(body)).containsExactly(24, 72);
        assertThat(WorkQueueTestApi.counts(body).keySet()).containsExactlyElementsOf(QUEUES);
        for (String queue : QUEUES) {
            assertThat(WorkQueueTestApi.count(body, queue)).as(queue).isZero();
            assertThat(WorkQueueTestApi.oldest(body, queue)).as(queue).isNull();
            if (queue.equals("MESSAGES")) assertThat(WorkQueueTestApi.aging(body, queue)).isNull();
            else assertThat(WorkQueueTestApi.aging(body, queue)).as(queue).containsExactly(0L, 0L, 0L);
        }
        assertThat(WorkQueueTestApi.people(body)).isEmpty();
        assertThat(WorkQueueTestApi.totalPeople(body)).isZero();
    }

    /**
     * The standard checks (a verified read of both roles) and each queue's count against {@code base} plus
     * {@code expected}; a queue not named must be unchanged. Returns the Moderator's body.
     */
    private Map<String, Object> expectDelta(Map<String, Object> base, Map<String, Long> expected) throws Exception {
        var body = work.verified(moderator, admin);
        var delta = WorkQueueTestApi.delta(base, body);
        for (String queue : QUEUES) {
            assertThat(delta.get(queue)).as("%s change from the baseline", queue)
                    .isEqualTo(expected.getOrDefault(queue, 0L));
        }
        return body;
    }

    /** The queue's per-bucket change from the baseline. */
    private static void expectAging(Map<String, Object> base, Map<String, Object> body, String queue, long first,
                                    long second, long third) {
        var before = WorkQueueTestApi.aging(base, queue);
        var after = WorkQueueTestApi.aging(body, queue);
        assertThat(List.of(after.get(0) - before.get(0), after.get(1) - before.get(1), after.get(2) - before.get(2)))
                .as("%s buckets change", queue).containsExactly(first, second, third);
    }

    /**
     * {@code oldestSince} is the Order's anchor when the queue was empty at the baseline, otherwise at least as old
     * as it (a leftover older Order may hold the queue's oldest).
     */
    private static void expectOldest(Map<String, Object> base, Map<String, Object> body, String queue, Instant anchor) {
        var oldest = WorkQueueTestApi.oldest(body, queue);
        assertThat(oldest).as("%s oldestSince", queue).isNotNull();
        if (WorkQueueTestApi.count(base, queue) == 0) assertThat(oldest).isEqualTo(anchor);
        else assertThat(oldest).isBeforeOrEqualTo(anchor);
    }

    /** With an empty baseline queue, its oldest item is {@code age} (to ten minutes more) old at {@code asOf}. */
    private static void expectAge(Map<String, Object> base, Map<String, Object> body, String queue, Duration age) {
        if (WorkQueueTestApi.count(base, queue) != 0) return;
        Duration shown = Duration.between(WorkQueueTestApi.oldest(body, queue), WorkQueueTestApi.asOf(body));
        assertThat(shown).as("%s age at asOf", queue).isBetween(age, age.plus(Duration.ofMinutes(10)));
    }

    /** The person's listed load, or (when {@code ready} and {@code out} are both 0) absent. */
    private static void expectLoad(Map<String, Object> body, DispatchTestApi.Person person, int ready, int out) {
        var shown = WorkQueueTestApi.person(body, person.username());
        assertThat(shown).as("%s listed", person.username()).isNotNull();
        assertThat(shown).containsEntry("ready", ready).containsEntry("out", out);
    }

    private static void expectTotalPeople(Map<String, Object> base, Map<String, Object> body, long change) {
        assertThat(WorkQueueTestApi.totalPeople(body) - WorkQueueTestApi.totalPeople(base)).as("totalPeople change")
                .isEqualTo(change);
    }

    // ---- Small helpers ----

    /** {@code base} with each (queue, number) pair added. */
    private static Map<String, Long> and(Map<String, Long> base, Object... pairs) {
        var sum = new LinkedHashMap<>(base);
        plus(pairs).forEach((queue, number) -> sum.merge(queue, number, Long::sum));
        return sum;
    }

    /** A change map from (queue, number) pairs. */
    private static Map<String, Long> plus(Object... pairs) {
        var map = new LinkedHashMap<String, Long>();
        for (int i = 0; i < pairs.length; i += 2) map.put((String) pairs[i], ((Number) pairs[i + 1]).longValue());
        return map;
    }

    private Instant placedAt(String orderId) throws SQLException {
        return api.database().single("SELECT placed_at FROM orders WHERE id = ?::uuid", OffsetDateTime.class, orderId)
                .toInstant();
    }

    /** The queue's age anchor of the Order with {@code tracking}, by SQL. */
    private Instant anchorOf(String queue, String tracking) throws SQLException {
        var anchor = WorkQueueTestApi.anchor(queue);
        return api.database().single("SELECT " + anchor.column() + " FROM " + anchor.table() + " WHERE " + anchor.key()
                + " = (SELECT id FROM orders WHERE tracking_number = ?)" + anchor.condition(), OffsetDateTime.class,
                tracking).toInstant();
    }

    /** Every map key at any depth. */
    private static Set<String> allKeys(Object value) {
        var keys = new java.util.LinkedHashSet<String>();
        collectKeys(value, keys);
        return keys;
    }

    private static void collectKeys(Object value, Set<String> keys) {
        if (value instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                keys.add(String.valueOf(entry.getKey()));
                collectKeys(entry.getValue(), keys);
            }
        } else if (value instanceof List<?> list) {
            list.forEach(item -> collectKeys(item, keys));
        }
    }
}
