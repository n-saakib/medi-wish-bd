package bd.mediwish.catalog;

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
import tools.jackson.databind.json.JsonMapper;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

import static bd.mediwish.catalog.WorkQueueTestApi.QUEUES;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-01 (contract), IT-48-02 (I1: one Order through every queue, clock advanced, both dashboards) and
 * IT-48-03 (count parity and the independent oracle), on real PostgreSQL with the real migrations (e2e plan section
 * 8.1). Time is controlled in SQL ({@link WorkQueueTestApi#ageBy}); the JVM zone is pinned to UTC; the notification
 * worker runs only through {@code NotificationTestApi.runOnce}/{@code drain} and failed messages are made by the
 * failed-message routine ({@link WorkQueueTestApi#failedMessage}). The class shares one schema across its rows, so
 * IT-48-01a and b run first (an empty store, {@code @Order(1)} and {@code @Order(2)}); every other row reads the route
 * first, asserts deltas against that baseline, and closes the Orders it opened in {@code finally} by the section 4
 * close-out paths. After every accepted read the standard checks run ({@link WorkQueueTestApi#verified}): the C2 body,
 * each figure equal to the independent SQL oracle, each count equal to its staff-list tab, Admin and Moderator bodies
 * identical apart from {@code asOf}. Written test-first: red until the feature exists.
 *
 * <p>IT-48-02 rows a to k are one chain on one Order, so they are one test method with each row marked by a comment
 * (row j's last step runs inside row k's failed-message routine, as the plan says); rows l and m are their own methods.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-48-01 to IT-48-03 work queues (@cross-34-48, @cross-37-48, @cross-39-48, @cross-40-48, @cross-41-48, "
        + "@cross-42-48, @cross-35-48, @cross-36-48, @cross-52-48)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkQueueIT {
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

    // ---- IT-48-01: the route's contract ----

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
    @DisplayName("IT-48-01b terminal Orders (collected, returned, cancelled, rejected, refunded, refund rejected) "
            + "are in no queue")
    void terminalOrdersAreInNoQueue() throws Exception {
        collections.collectedOrder(PLAIN, null, moderator, assignee);

        var returned = outcomes.failedOrder(PLAIN, null, moderator, assignee);
        assertThat(outcomes.returned(moderator, returned.id(), review.version(returned.id())).statusCode())
                .as("returned").isEqualTo(200);

        var cancelled = review.plain(null);
        cancels.staffCancelled(moderator, cancelled.id());

        var rejected = review.flagged(null);
        assertThat(review.reject(moderator, rejected.id(), review.version(rejected.id()), "Synthetic reason.")
                .statusCode()).as("review reject").isEqualTo(200);

        var refunded = approvedInFull(null);
        refunds.recordedRefund(moderator, refunded.id(), RefundTestApi.money(refunded.paid()), null);

        var declined = refunds.pendingRequest(null, moderator, assignee);
        refunds.rejected(moderator, declined.id(), RefundTestApi.REJECTION);

        expectEmpty(work.body(moderator));
        work.verified(moderator, admin);
    }

    // IT-48-01c: reads write nothing
    @Test
    @DisplayName("IT-48-01c twenty reads by both roles, accepted and refused, change no table")
    void readsAreReadOnly() throws Exception {
        var customer = api.actor("CUSTOMER");
        var base = work.body(moderator);
        var open = new ArrayList<Held>();
        try {
            open.add(new Held(review.plain(null), assignee));
            work.body(moderator);
            var before = work.tableHashes();
            assertThat(before).containsKeys("orders", "users", "refund_requests", "cod_collections");
            assertThat(before).doesNotContainKeys("user_sessions", "outbox_events", "notification_deliveries");
            for (int i = 0; i < 10; i++) {
                work.body(moderator);
                work.body(admin);
            }
            assertError(work.raw(moderator, "?period=TODAY", "GET"), 400, "INVALID_REQUEST");
            assertError(work.read(null), 401, "AUTHENTICATION_REQUIRED");
            assertError(work.read(customer), 403, "ACCESS_DENIED");
            assertThat(work.tableHashes()).as("no table changed").isEqualTo(before);
        } finally {
            closeAll(open);
        }
        expectDelta(base, plus());
    }

    // IT-48-01d: aggregates only
    @Test
    @DisplayName("IT-48-01d the body carries no name, contact, address, identifier or Tracking Number of a guest or "
            + "account Order in any queue")
    void theBodyHasNoIdentifiers() throws Exception {
        var customer = notifications.customer(true);
        var d1 = dispatch.deliveryPerson();
        var base = work.body(moderator);
        var open = new ArrayList<Held>();
        try {
            open.addAll(fleet(1, null, d1, 1));
            open.addAll(fleet(1, customer.actor(), d1, 1));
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
            for (var actor : List.of(moderator, admin)) {
                var response = work.read(actor);
                assertThat(response.statusCode()).isEqualTo(200);
                assertOmits(response, forms);
                var body = WorkQueueTestApi.expectWorkQueues(response);
                var keys = allKeys(body);
                assertThat(keys).as("only C2 keys at any depth").isSubsetOf(C2_KEYS);
                assertThat(keys).as("no staff-order or delivery-answer key")
                        .doesNotContainAnyElementsOf(withoutUsername(DispatchTestApi.FORBIDDEN_KEYS));
                assertThat(keys).doesNotContain("orderId", "trackingNumber", "userId", "id");
            }
            work.verified(moderator, admin);
        } finally {
            closeAll(open);
        }
        expectDelta(base, plus());
    }

    // IT-48-01e: nothing about stock, Products, searches or visits
    @Test
    @DisplayName("IT-48-01e the body carries no inventory, Product, search, visit, session or funnel data (AC4)")
    void theBodyHasNoInventoryOrTrackingData() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var base = work.body(moderator);
        var open = new ArrayList<Held>();
        try {
            open.addAll(fleet(1, null, d1, 1));
            var body = work.verified(moderator, admin);
            assertThat(allKeys(body)).as("only C2 keys").isSubsetOf(C2_KEYS);
            // The only free text a body may carry is a delivery person's username; scan everything else.
            var scrubbed = new LinkedHashMap<>(body);
            scrubbed.remove("deliveryLoad");
            String text = MAPPER.writeValueAsString(scrubbed).toLowerCase(java.util.Locale.ROOT);
            for (String word : List.of("stock", "inventory", "product", "sku", "search", "visit", "session", "funnel",
                    "medicine", "equipment", "price")) {
                assertThat(text).as("the body mentions %s", word).doesNotContain(word);
            }
            for (var person : WorkQueueTestApi.people(body)) {
                assertThat(person.keySet()).containsExactly("username", "ready", "out");
            }
        } finally {
            closeAll(open);
        }
        expectDelta(base, plus());
    }

    // ---- IT-48-02: I1, one Order through every queue ----

    // IT-48-02a to k: the chain on Order P, flagged line quantity 2 (revisable), driven through the API
    @Test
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

    // IT-48-02l: a guest Order counts exactly like an account Order
    @Test
    @Tag("regression")
    @DisplayName("IT-48-02l a guest Order through rows a to d is counted exactly like an account Order")
    void aGuestOrderIsCountedLikeAnAccountOrder() throws Exception {
        var products = revisions.revisionProducts();
        var base = work.body(moderator);
        var guest = revisions.flaggedMixedOrder(products, null);
        assertThat(guest.guest()).isTrue();
        try {
            reviewLeg(guest, revisions.lineOf(guest.id(), products.flagged()), base);
        } finally {
            closeAll(List.of(new Held(guest, assignee)));
        }
        expectDelta(base, plus());
    }

    // IT-48-02m: cancelled and rejected Orders leave; an Out Order with a Cancellation Request stays
    @Test
    @Tag("regression")
    @DisplayName("IT-48-02m a support cancel from Confirmed and a review reject leave every queue; an Out Order with a "
            + "Cancellation Request stays Out")
    void cancelledAndRejectedOrdersLeaveAndARequestedOutOrderStays() throws Exception {
        var k = notifications.customer(false).actor();
        var d1 = dispatch.deliveryPerson();
        var base = work.body(moderator);
        var open = new ArrayList<Held>();
        try {
            var second = dispatch.confirmed(PLAIN, k, moderator);
            open.add(new Held(second, d1));
            var flagged = review.flagged(k);
            open.add(new Held(flagged, d1));
            var out = requests.outOrder(k, moderator, d1);
            open.add(new Held(out, d1));
            requests.requestedOrder(moderator, out, CancellationRequestTestApi.CUSTOMER_REQUEST);
            expectDelta(base, plus("PLACED", 1, "CONFIRMED", 1, "REVIEW", 1, "OUT_FOR_DELIVERY", 1));

            cancels.staffCancelled(moderator, second.id());                              // Ticket 38
            assertThat(review.reject(moderator, flagged.id(), review.version(flagged.id()), "Synthetic reason.")
                    .statusCode()).as("review reject").isEqualTo(200);                   // Ticket 37
            var body = expectDelta(base, plus("OUT_FOR_DELIVERY", 1));                   // Ticket 43: stays Out
            expectLoad(body, d1, 0, 1);
            assertThat(WorkQueueTestApi.count(body, "PLACED")).isEqualTo(WorkQueueTestApi.count(base, "PLACED"));
            assertThat(WorkQueueTestApi.count(body, "CONFIRMED")).isEqualTo(WorkQueueTestApi.count(base, "CONFIRMED"));
            assertThat(WorkQueueTestApi.count(body, "REVIEW")).isEqualTo(WorkQueueTestApi.count(base, "REVIEW"));
        } finally {
            closeAll(open);                                   // the Out Order: delivered, then its collection recorded
        }
        expectDelta(base, plus());
    }

    // ---- IT-48-03: parity and the independent oracle ----

    @Test
    @DisplayName("IT-48-03 three Orders in every queue: every count equals its staff-list tab and the oracle, and the "
            + "oldest-first tabs start with the Order at oldestSince (@cross-34-48)")
    void everyCountEqualsItsTabAndTheOracle() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var base = work.body(moderator);
        var open = new ArrayList<Held>();
        try {
            // three Orders per queue (overlaps included: flagged Orders are in Review besides Placed or Confirmed)
            open.addAll(fleet(3, null, d1, 3));
            // closed controls: leave every queue
            collections.collectedOrder(PLAIN, null, moderator, d1);
            var returned = outcomes.failedOrder(PLAIN, null, moderator, d1);
            assertThat(outcomes.returned(moderator, returned.id(), review.version(returned.id())).statusCode())
                    .as("returned").isEqualTo(200);
            cancels.cancelledOrder(moderator, review.plain(null));
            var rejected = review.flagged(null);
            assertThat(review.reject(moderator, rejected.id(), review.version(rejected.id()), "Synthetic reason.")
                    .statusCode()).as("review reject").isEqualTo(200);
            var refunded = approvedInFull(null);
            refunds.recordedRefund(moderator, refunded.id(), RefundTestApi.money(refunded.paid()), null);

            var body = expectDelta(base, fleetPlus(3, 3));
            for (String queue : QUEUES) {
                assertThat(WorkQueueTestApi.count(body, queue) - WorkQueueTestApi.count(base, queue))
                        .as("%s has at least three fixture Orders", queue).isGreaterThanOrEqualTo(3);
            }
            // count = listTotal for every queue but Out (verified() did it); the oldest-first tabs start at oldestSince
            for (String queue : OLDEST_FIRST) {
                var page = json(checkout.staffQueue(moderator, WorkQueueTestApi.FILTERS.get(queue)));
                @SuppressWarnings("unchecked")
                var items = (List<Map<String, Object>>) page.get("items");
                assertThat(items).as("first page of %s", queue).isNotEmpty();
                String first = (String) items.getFirst().get("trackingNumber");
                assertThat(anchorOf(queue, first)).as("first item of the %s tab", queue)
                        .isEqualTo(WorkQueueTestApi.oldest(body, queue));
            }
            var person = WorkQueueTestApi.person(body, d1.username());
            if (person != null) assertThat(person).containsEntry("ready", 3).containsEntry("out", 3);
        } finally {
            closeAll(open);
        }
        expectDelta(base, plus());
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

    /** The delivery-answer forbidden keys, less {@code username}, which a delivery person's row legitimately carries. */
    private static Set<String> withoutUsername(Set<String> forbidden) {
        var keys = new java.util.LinkedHashSet<>(forbidden);
        keys.remove("username");
        return keys;
    }
}
