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

import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 48 IT-48-04 (K4; implementation plan D4, D5, D15; e2e plan 3.1 and U-48-H2) on real PostgreSQL: where an Order
 * falls between the two aging boundaries, from which anchor its age counts, how the delivery load is ranked and capped,
 * and that the test helpers themselves are honest. Ages are moved in SQL ({@link WorkQueueTestApi#ageTo}); exact
 * boundary equality is read in one rolled-back transaction ({@link WorkQueueTestApi#atBoundary}, through
 * {@code bd.mediwish.order.WorkQueueTestRead}) because a shift and an HTTP read never share a {@code now()}. Every row
 * reads the route first, asserts deltas against that baseline and closes its Orders in {@code finally}. Rows d and e
 * restart the application with other boundaries and restore {@code PT24H,PT72H} and the calendar in {@code finally}; they
 * run last. The JVM zone is pinned to UTC. Written test-first.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-48-04 bucket boundaries, anchors and delivery load (@cross-34-48)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkQueueAgingIT {
    private static final String BOUNDARIES = "app.work-queues.aging-boundaries";
    private static final String DEFAULT_BOUNDARIES = "PT24H,PT72H";
    private static final Duration SLACK = Duration.ofSeconds(50);
    private TimeZone previousZone;
    private DiscountTestApi api;
    private WorkQueueTestApi.Stack stack;
    private WorkQueueTestApi work;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        stack = WorkQueueTestApi.stack(api);
        work = stack.work();
        moderator = stack.moderator();
        admin = stack.admin();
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
    void drain() throws Exception { stack.notifications().drain(); }

    // IT-48-04a: the margins around both boundaries, over HTTP
    @Test
    @Order(1)
    @DisplayName("IT-48-04a 23 h 59 min, 24 h, 71 h 59 min, 72 h and 400 d fall in buckets 1, 2, 2, 3 and 3")
    void marginsAroundTheBoundaries() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var ages = List.of(Duration.ofHours(23).plusMinutes(59), Duration.ofHours(24),
                    Duration.ofHours(71).plusMinutes(59), Duration.ofHours(72), Duration.ofDays(400));
            for (int i = 0; i < ages.size(); i++) opened.add(stack.review().plain(null));
            var at = new ArrayList<Instant>();
            for (int i = 0; i < ages.size(); i++) at.add(work.ageTo(opened.get(i).id(), "PLACED", ages.get(i)));
            var read = work.bracketed(moderator);
            for (Instant moved : at) {
                assertThat(Duration.between(moved, WorkQueueTestApi.asOf(read.body()))).as("read within the slack")
                        .isLessThan(SLACK);
            }
            expect(before, read.body(), "PLACED", 5, 1, 2, 2);
            assertThat(WorkQueueTestApi.oldest(read.body(), "PLACED")).as("the 400 d Order is the oldest")
                    .isEqualTo(placedAt(opened.get(4).id()));
            work.verified(moderator, admin);
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-04b: the same margins per anchor
    @Test
    @Order(2)
    @DisplayName("IT-48-04b Refunds age from requested_at and Refunds to send from decided_at at 23 h 59 min and 24 h")
    void marginsPerAnchor() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var shortPending = pending(opened);
            var longPending = pending(opened);
            var shortApproved = approved(opened);
            var longApproved = approved(opened);
            var near = Duration.ofHours(23).plusMinutes(59);
            var exact = Duration.ofHours(24);
            var at = new ArrayList<Instant>();
            at.add(work.ageTo(shortPending.id(), "REFUNDS", near));
            at.add(work.ageTo(longPending.id(), "REFUNDS", exact));
            at.add(work.ageTo(shortApproved.id(), "REFUNDS_TO_SEND", near));
            at.add(work.ageTo(longApproved.id(), "REFUNDS_TO_SEND", exact));
            var read = work.bracketed(moderator);
            for (Instant moved : at) {
                assertThat(Duration.between(moved, WorkQueueTestApi.asOf(read.body()))).as("read within the slack")
                        .isLessThan(SLACK);
            }
            expect(before, read.body(), "REFUNDS", 2, 1, 1, 0);
            expect(before, read.body(), "REFUNDS_TO_SEND", 2, 1, 1, 0);
            assertThat(WorkQueueTestApi.oldest(read.body(), "REFUNDS")).as("requested_at of the older request")
                    .isEqualTo(anchor("REFUNDS", longPending.id()));
            assertThat(WorkQueueTestApi.oldest(read.body(), "REFUNDS_TO_SEND")).as("decided_at of the older approval")
                    .isEqualTo(anchor("REFUNDS_TO_SEND", longApproved.id()));
            work.verified(moderator, admin);
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-04c: exact equality in one transaction
    @Test
    @Order(3)
    @DisplayName("IT-48-04c an age of exactly a boundary is in the older bucket, one microsecond younger in the newer")
    void exactBoundariesInOneTransaction() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var order = stack.review().plain(null);
            opened.add(order);
            var placed = placedAt(order.id());
            var hours24 = work.atBoundary(WorkQueueTestApi.anchorAtNow(order.id(), "PLACED", Duration.ofHours(24), false));
            var justYounger = work.atBoundary(WorkQueueTestApi.anchorAtNow(order.id(), "PLACED", Duration.ofHours(24),
                    Duration.ofNanos(1_000)));
            var hours72 = work.atBoundary(WorkQueueTestApi.anchorAtNow(order.id(), "PLACED", Duration.ofHours(72), false));
            for (var body : List.of(hours24, justYounger, hours72)) WorkQueueTestApi.expectWorkQueues(body);

            expect(before, hours24, "PLACED", 1, 0, 1, 0);
            expectOldest(before, hours24, "PLACED", WorkQueueTestApi.asOf(hours24).minus(Duration.ofHours(24)));
            expect(before, justYounger, "PLACED", 1, 1, 0, 0);
            expectOldest(before, justYounger, "PLACED", WorkQueueTestApi.asOf(justYounger).minus(Duration.ofHours(24))
                    .plus(Duration.ofNanos(1_000)));
            expect(before, hours72, "PLACED", 1, 0, 0, 1);
            expectOldest(before, hours72, "PLACED", WorkQueueTestApi.asOf(hours72).minus(Duration.ofHours(72)));

            assertThat(placedAt(order.id())).as("every one of the three reads was rolled back").isEqualTo(placed);
            work.verified(moderator, admin);
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-04f: the oldest is recomputed
    @Test
    @Order(4)
    @DisplayName("IT-48-04f confirming the oldest Placed Order makes the next one the oldest")
    void theOldestIsRecomputed() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var oldest = stack.review().plain(null);
            var next = stack.review().plain(null);
            opened.add(oldest);
            opened.add(next);
            work.ageTo(oldest.id(), "PLACED", Duration.ofDays(500));
            work.ageTo(next.id(), "PLACED", Duration.ofDays(450));
            var both = work.verified(moderator, admin);
            expect(before, both, "PLACED", 2, 0, 0, 2);
            assertThat(WorkQueueTestApi.oldest(both, "PLACED")).isEqualTo(placedAt(oldest.id()));

            assertThat(stack.checkout().staffConfirm(moderator, oldest.id(),
                    Map.of("version", stack.review().version(oldest.id()))).statusCode()).as("confirm").isEqualTo(200);
            var after = work.verified(moderator, admin);
            expect(before, after, "PLACED", 1, 0, 0, 1);
            assertThat(WorkQueueTestApi.oldest(after, "PLACED")).as("the next oldest")
                    .isEqualTo(placedAt(next.id()));
            expect(before, after, "CONFIRMED", 1, 0, 0, 1);
            assertThat(WorkQueueTestApi.oldest(after, "CONFIRMED")).as("the confirmed Order keeps its placement")
                    .isEqualTo(placedAt(oldest.id()));
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-04g: ties and the future
    @Test
    @Order(5)
    @DisplayName("IT-48-04g equal placements count twice, and an Order placed in the future is in bucket 1, never a 500")
    void tiesAndTheFuture() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var first = stack.review().plain(null);
            var second = stack.review().plain(null);
            opened.add(first);
            opened.add(second);
            Instant tie = work.dbNow().minus(Duration.ofDays(600)).truncatedTo(ChronoUnit.MICROS);
            assertThat(api.database().update("UPDATE orders SET placed_at = ? WHERE id IN (?::uuid, ?::uuid)",
                    tie.atOffset(ZoneOffset.UTC), first.id(), second.id())).isEqualTo(2);
            var tied = work.verified(moderator, admin);
            expect(before, tied, "PLACED", 2, 0, 0, 2);
            assertThat(WorkQueueTestApi.oldest(tied, "PLACED")).as("both share the instant").isEqualTo(tie);

            // Its own queue: a Confirmed Order placed an hour from now.
            var future = stack.dispatch().confirmed(PLAIN, null, moderator);
            opened.add(future);
            var confirmedBefore = work.verified(moderator, admin);
            assertThat(api.database().update("UPDATE orders SET placed_at = now() + interval '1 hour' WHERE id = ?::uuid",
                    future.id())).isOne();
            var ahead = work.verified(moderator, admin);
            expect(confirmedBefore, ahead, "CONFIRMED", 0, 0, 0, 0);
            var instant = placedAt(future.id());
            assertThat(WorkQueueTestApi.asOf(ahead)).as("the placement is in the future").isBefore(instant);
            if (WorkQueueTestApi.count(before, "CONFIRMED") == 0) {
                assertThat(WorkQueueTestApi.oldest(ahead, "CONFIRMED")).as("oldestSince is after asOf (C2)")
                        .isEqualTo(instant).isAfter(WorkQueueTestApi.asOf(ahead));
                assertThat(WorkQueueTestApi.aging(ahead, "CONFIRMED")).containsExactly(1L, 0L, 0L);
            } else {
                assertThat(WorkQueueTestApi.aging(ahead, "CONFIRMED").getFirst())
                        .isGreaterThan(WorkQueueTestApi.aging(before, "CONFIRMED").getFirst());
            }

            // A few milliseconds ahead, in one transaction (the same now() for the update and the read).
            var soon = stack.review().plain(null);
            opened.add(soon);
            var placedBefore = work.verified(moderator, admin);
            var edge = work.atBoundary(WorkQueueTestApi.anchorAtNow(soon.id(), "PLACED", Duration.ofMillis(5), true));
            WorkQueueTestApi.expectWorkQueues(edge);
            assertThat(WorkQueueTestApi.aging(edge, "PLACED").getFirst())
                    .isEqualTo(WorkQueueTestApi.aging(placedBefore, "PLACED").getFirst());
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-04h: delivery load order
    @Test
    @Order(6)
    @DisplayName("IT-48-04h people rank by load, then by username in code-point order, and the Failed delivery Order "
            + "is not load")
    void deliveryLoadOrder() throws Exception {
        String collation = api.database().single("SELECT datcollate FROM pg_database WHERE datname = current_database()",
                String.class);
        // Evidence: a C-collated database cannot tell the two orders apart, so the tie proves COLLATE "C" only otherwise.
        System.out.println("IT-48-04h datcollate=" + collation);
        var closing = new LinkedHashMap<ManualReviewTestApi.Placed, DispatchTestApi.Person>();
        try {
            var before = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.totalPeople(before) + 3).as("environment: three more people fit in the 50")
                    .isLessThanOrEqualTo(WorkQueueTestApi.LOAD_LIMIT);
            String prefix = "%08x".formatted(ThreadLocalRandom.current().nextInt());
            var one = stack.dispatch().deliveryPerson();
            var two = stack.dispatch().deliveryPerson();
            var three = stack.dispatch().deliveryPerson();

            // D1: load 2 (1 Ready, 1 Out) and a Failed delivery Order, which is not load.
            closing.put(stack.dispatch().readyOrder(PLAIN, null, moderator, one).order(), one);
            closing.put(stack.outcomes().outOrder(PLAIN, null, moderator, one), one);
            closing.put(stack.outcomes().failedOrder(PLAIN, null, moderator, one), one);
            // D2: load 3, all Out. D3: load 3, all Ready (so the tie is not decided by the Ready/Out split).
            for (int i = 0; i < 3; i++) closing.put(stack.outcomes().outOrder(PLAIN, null, moderator, two), two);
            for (int i = 0; i < 3; i++) {
                closing.put(stack.dispatch().readyOrder(PLAIN, null, moderator, three).order(), three);
            }

            // Renamed only now: the setup helpers assert the assignee by the username the account registered with.
            rename(one, prefix + "-a");
            rename(two, prefix + "-b");
            rename(three, prefix + "a");
            var after = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.totalPeople(after)).as("totalPeople").isEqualTo(
                    WorkQueueTestApi.totalPeople(before) + 3);
            var names = WorkQueueTestApi.people(after).stream().map(entry -> (String) entry.get("username")).toList();
            assertThat(names).as("all three are listed (collation %s)", collation).contains(prefix + "-a", prefix + "-b",
                    prefix + "a");
            assertThat(names.indexOf(prefix + "-b")).as("p-b before pa: code-point order of the tie")
                    .isLessThan(names.indexOf(prefix + "a"));
            assertThat(names.indexOf(prefix + "a")).as("pa before p-a: count order beats username order")
                    .isLessThan(names.indexOf(prefix + "-a"));
            assertThat(WorkQueueTestApi.person(after, prefix + "-a")).containsEntry("ready", 1).containsEntry("out", 1);
            assertThat(WorkQueueTestApi.person(after, prefix + "-b")).containsEntry("ready", 0).containsEntry("out", 3);
            assertThat(WorkQueueTestApi.person(after, prefix + "a")).containsEntry("ready", 3).containsEntry("out", 0);
            assertThat(WorkQueueTestApi.count(after, "FAILED_DELIVERY") - WorkQueueTestApi.count(before,
                    "FAILED_DELIVERY")).as("the Failed delivery Order is counted in its queue only").isOne();
            assertThat(WorkQueueTestApi.count(after, "READY_FOR_DELIVERY") - WorkQueueTestApi.count(before,
                    "READY_FOR_DELIVERY")).isEqualTo(4);
            assertThat(WorkQueueTestApi.count(after, "OUT_FOR_DELIVERY") - WorkQueueTestApi.count(before,
                    "OUT_FOR_DELIVERY")).isEqualTo(4);
            closeOut(closing);
            var closed = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.totalPeople(closed)).as("everyone left the load")
                    .isEqualTo(WorkQueueTestApi.totalPeople(before));
        } finally {
            closeOut(closing);
        }
    }

    // IT-48-04i: the cap
    @Test
    @Order(7)
    @DisplayName("IT-48-04i sixty people with a Ready Order each: 50 are listed, totalPeople counts all, under 6 KB")
    void theLoadIsCappedAtFifty() throws Exception {
        // The first bulk call builds the template Orders once (they stay); take the baseline after that.
        work.deleteBulkPeople(work.bulkDeliveryPeople(1));
        var before = work.verified(moderator, admin);
        var people = work.bulkDeliveryPeople(60);
        try {
            var response = work.read(moderator);
            var after = WorkQueueTestApi.expectWorkQueues(response);
            assertThat(WorkQueueTestApi.people(after)).hasSize(50);
            assertThat(WorkQueueTestApi.totalPeople(after)).isEqualTo(WorkQueueTestApi.totalPeople(before) + 60);
            assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).as("payload at the cap")
                    .isLessThan(6 * 1024);
            long listedReady = WorkQueueTestApi.people(after).stream().mapToLong(p -> ((Number) p.get("ready")).longValue())
                    .sum();
            assertThat(listedReady).as("the cap is visible: the 50 listed hold fewer Ready Orders than the queue")
                    .isLessThan(WorkQueueTestApi.count(after, "READY_FOR_DELIVERY"));
            assertThat(WorkQueueTestApi.count(after, "READY_FOR_DELIVERY") - WorkQueueTestApi.count(before,
                    "READY_FOR_DELIVERY")).isEqualTo(60);
            work.verified(moderator, admin);
        } finally {
            work.deleteBulkPeople(people);
        }
        assertThat(WorkQueueTestApi.totalPeople(work.body(moderator))).isEqualTo(WorkQueueTestApi.totalPeople(before));
    }

    // IT-48-04j: U-48-H2, the helpers' own checks against PostgreSQL
    @Test
    @Order(8)
    @DisplayName("IT-48-04j (U-48-H2) ageBy, oracle and atBoundary do exactly what they claim and leave nothing behind")
    void helperSelfChecks() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            // oracle() over a hand-built state.
            Instant t = work.dbNow().truncatedTo(ChronoUnit.MICROS);
            var boundaries = WorkQueueTestApi.DEFAULT_BOUNDARIES;
            var base = work.oracle(t, boundaries);
            var placed = stack.review().plain(null);
            var confirmedFlagged = stack.dispatch().confirmed(FLAGGED, null, moderator);
            var request = stack.refunds().pendingRequest(null, moderator, stack.assignee()).order();
            opened.add(placed);
            opened.add(confirmedFlagged);
            opened.add(request);
            assertThat(api.database().update("UPDATE orders SET placed_at = ? WHERE id = ?::uuid",
                    t.minus(Duration.ofHours(30)).atOffset(ZoneOffset.UTC), placed.id())).isOne();
            assertThat(api.database().update("UPDATE orders SET placed_at = ? WHERE id = ?::uuid",
                    t.minus(Duration.ofHours(10)).atOffset(ZoneOffset.UTC), confirmedFlagged.id())).isOne();
            assertThat(api.database().update("UPDATE refund_requests SET requested_at = ? WHERE order_id = ?::uuid "
                    + "AND state = 'PENDING_REVIEW'", t.minus(Duration.ofHours(5)).atOffset(ZoneOffset.UTC),
                    request.id())).isOne();
            var built = work.oracle(t, boundaries);
            var hand = new LinkedHashMap<String, long[]>();
            hand.put("PLACED", new long[]{1, 0, 1, 0});
            hand.put("CONFIRMED", new long[]{1, 1, 0, 0});
            hand.put("REVIEW", new long[]{1, 1, 0, 0});
            hand.put("REFUNDS", new long[]{1, 1, 0, 0});
            for (String queue : WorkQueueTestApi.QUEUES) {
                long[] expected = hand.getOrDefault(queue, new long[4]);
                var was = base.get(queue);
                var is = built.get(queue);
                assertThat(is.count() - was.count()).as(queue + " count").isEqualTo(expected[0]);
                if (is.aging() == null) continue;
                for (int i = 0; i < 3; i++) {
                    assertThat(is.aging().get(i) - was.aging().get(i)).as(queue + " bucket " + (i + 1))
                            .isEqualTo(expected[i + 1]);
                }
            }
            assertThat(built.get("PLACED").oldest()).isEqualTo(earlier(base.get("PLACED").oldest(),
                    t.minus(Duration.ofHours(30))));
            assertThat(built.get("CONFIRMED").oldest()).isEqualTo(earlier(base.get("CONFIRMED").oldest(),
                    t.minus(Duration.ofHours(10))));
            assertThat(built.get("REFUNDS").oldest()).isEqualTo(earlier(base.get("REFUNDS").oldest(),
                    t.minus(Duration.ofHours(5))));

            // ageBy(): every listed column of one Order, the same interval, nothing else.
            var subject = stack.refunds().pendingRequest(null, moderator, stack.assignee()).order();
            opened.add(subject);
            var control = stack.review().plain(null);
            opened.add(control);
            stack.notifications().drain();
            var subjectBefore = stamps(subject.id());
            var controlBefore = stamps(control.id());
            assertThat(subjectBefore.get("orders")).hasSize(1);
            for (String table : List.of("order_status_changes", "refund_requests", "cod_collections")) {
                assertThat(subjectBefore.get(table)).as(table + " is covered by the subject").isNotEmpty();
            }
            String outboxBefore = digest("outbox_events");
            String deliveriesBefore = digest("notification_deliveries");
            var otherTables = work.tableHashes();
            work.ageBy(subject.id(), Duration.ofHours(36));
            var subjectAfter = stamps(subject.id());
            for (var table : subjectBefore.entrySet()) {
                assertThat(subjectAfter.get(table.getKey())).as(table.getKey()).hasSameSizeAs(table.getValue());
                for (int row = 0; row < table.getValue().size(); row++) {
                    for (int column = 0; column < table.getValue().get(row).size(); column++) {
                        Instant was = table.getValue().get(row).get(column);
                        Instant is = subjectAfter.get(table.getKey()).get(row).get(column);
                        if (was == null) assertThat(is).as(table.getKey() + " null stays null").isNull();
                        else assertThat(is).as(table.getKey() + " column " + column)
                                .isEqualTo(was.minus(Duration.ofHours(36)));
                    }
                }
            }
            assertThat(stamps(control.id())).as("no other Order moved").isEqualTo(controlBefore);
            assertThat(digest("outbox_events")).as("outbox_events untouched").isEqualTo(outboxBefore);
            assertThat(digest("notification_deliveries")).as("notification_deliveries untouched")
                    .isEqualTo(deliveriesBefore);
            var afterShift = work.tableHashes();
            assertThat(changed(otherTables, afterShift)).as("only the subject's own tables changed")
                    .isSubsetOf(List.of("orders", "order_status_changes", "order_reviews", "order_assignments",
                            "order_revisions", "cancellation_requests", "cancellation_request_notes",
                            "refund_requests", "cod_collections", "refunds"));

            // An unknown id is refused and changes nothing.
            assertThatThrownBy(() -> work.ageBy(UUID.randomUUID().toString(), Duration.ofHours(1)))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThat(work.tableHashes()).as("the refusal changed nothing").isEqualTo(afterShift);

            // atBoundary(): sees its own uncommitted update, parses, and leaves nothing.
            var probe = stack.review().plain(null);
            opened.add(probe);
            var fresh = work.verified(moderator, admin);
            var hashes = work.tableHashes();
            var seen = work.atBoundary(WorkQueueTestApi.anchorAtNow(probe.id(), "PLACED", Duration.ofHours(24), false));
            WorkQueueTestApi.expectWorkQueues(seen);
            assertThat(WorkQueueTestApi.aging(seen, "PLACED").get(0)).as("the read saw the update: bucket 1 lost one")
                    .isEqualTo(WorkQueueTestApi.aging(fresh, "PLACED").get(0) - 1);
            assertThat(WorkQueueTestApi.aging(seen, "PLACED").get(1)).as("and bucket 2 gained it")
                    .isEqualTo(WorkQueueTestApi.aging(fresh, "PLACED").get(1) + 1);
            assertThat(work.tableHashes()).as("nothing left after the rollback").isEqualTo(hashes);
            assertThat(WorkQueueTestApi.aging(work.body(moderator), "PLACED"))
                    .isEqualTo(WorkQueueTestApi.aging(fresh, "PLACED"));
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-04d: reconfigured boundaries (restarts the application; runs after the rows above)
    @Test
    @Order(9)
    @DisplayName("IT-48-04d PT12H,PT48H: 11 h 59 min, 12 h, 47 h 59 min and 48 h fall in buckets 1, 2, 2 and 3")
    void reconfiguredBoundaries() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            restart("PT12H,PT48H");
            var before = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.boundaries(before)).containsExactly(12, 48);
            var ages = List.of(Duration.ofHours(11).plusMinutes(59), Duration.ofHours(12),
                    Duration.ofHours(47).plusMinutes(59), Duration.ofHours(48));
            for (int i = 0; i < ages.size(); i++) opened.add(stack.review().plain(null));
            var at = new ArrayList<Instant>();
            for (int i = 0; i < ages.size(); i++) at.add(work.ageTo(opened.get(i).id(), "PLACED", ages.get(i)));
            var read = work.bracketed(moderator);
            for (Instant moved : at) {
                assertThat(Duration.between(moved, WorkQueueTestApi.asOf(read.body()))).isLessThan(SLACK);
            }
            assertThat(WorkQueueTestApi.boundaries(read.body())).containsExactly(12, 48);
            expect(before, read.body(), "PLACED", 4, 1, 2, 1);
            work.verified(moderator, admin);
        } finally {
            try {
                restart(DEFAULT_BOUNDARIES);
            } finally {
                closeAll(opened);
            }
        }
        assertThat(WorkQueueTestApi.boundaries(work.body(moderator))).as("restored").containsExactly(24, 72);
    }

    // IT-48-04e: invalid configuration
    @Test
    @Order(10)
    @DisplayName("IT-48-04e one boundary, equal or decreasing boundaries, minutes, zero and three boundaries stop the "
            + "application from starting")
    void invalidConfigurationIsRefused() throws Exception {
        try {
            for (String value : List.of("PT24H", "PT24H,PT24H", "PT72H,PT24H", "PT90M,PT72H", "PT0H,PT24H",
                    "PT24H,PT72H,PT96H")) {
                assertThatThrownBy(() -> api.application().restart(Map.of(BOUNDARIES, value)))
                        .as("aging-boundaries=%s", value).isInstanceOf(RuntimeException.class)
                        .hasStackTraceContaining("app.work-queues");
            }
        } finally {
            restart(DEFAULT_BOUNDARIES);
        }
        var body = work.bothRoles(moderator, admin);
        assertThat(WorkQueueTestApi.boundaries(body)).as("after the restore").containsExactly(24, 72);
    }

    // ---- Fixtures ----

    /** A Delivered, collected Order with a pending refund request (guest). */
    private ManualReviewTestApi.Placed pending(List<ManualReviewTestApi.Placed> opened) throws Exception {
        var order = stack.refunds().pendingRequest(null, moderator, stack.assignee()).order();
        opened.add(order);
        return order;
    }

    /** A Delivered, collected Order with an approved, unrecorded refund request (guest). */
    private ManualReviewTestApi.Placed approved(List<ManualReviewTestApi.Placed> opened) throws Exception {
        var order = stack.refunds().approvedRequest(null, moderator, stack.assignee(), "1.00").order();
        opened.add(order);
        return order;
    }

    /** Renames the delivery person in SQL (the sign-in session is unaffected). */
    private void rename(DispatchTestApi.Person person, String username) throws Exception {
        assertThat(api.database().update("UPDATE users SET username = ? WHERE id = ?", username, person.id())).isOne();
    }

    private void closeAll(List<ManualReviewTestApi.Placed> opened) throws Exception {
        Exception failure = null;
        for (var order : opened) {
            try {
                work.closeOut(order);
            } catch (Exception closing) {
                if (failure == null) failure = closing;
            }
        }
        opened.clear();
        if (failure != null) throw failure;
    }

    /** Closes each Order by the path its status allows, with its own assignee for an Out Order; empties the map. */
    private void closeOut(Map<ManualReviewTestApi.Placed, DispatchTestApi.Person> closing) throws Exception {
        Exception failure = null;
        for (var entry : closing.entrySet()) {
            try {
                work.closeOut(entry.getKey(), entry.getValue());
            } catch (Exception problem) {
                if (failure == null) failure = problem;
            }
        }
        closing.clear();
        if (failure != null) throw failure;
    }

    /** Restarts with these boundaries and re-sets the calendar the restart replaced. */
    private void restart(String boundaries) {
        api.application().restart(Map.of(BOUNDARIES, boundaries));
        api.today(DiscountTestApi.TODAY);
    }

    // ---- Reads ----

    /**
     * {@code queue} grew by {@code count} Orders against {@code before}, and its three buckets grew by {@code first},
     * {@code second} and {@code third}.
     */
    private static void expect(Map<String, Object> before, Map<String, Object> after, String queue, long count,
                               long first, long second, long third) {
        assertThat(WorkQueueTestApi.count(after, queue) - WorkQueueTestApi.count(before, queue)).as(queue + " count")
                .isEqualTo(count);
        var was = WorkQueueTestApi.aging(before, queue);
        var is = WorkQueueTestApi.aging(after, queue);
        long[] expected = {first, second, third};
        for (int i = 0; i < 3; i++) {
            assertThat(is.get(i) - was.get(i)).as(queue + " bucket " + (i + 1)).isEqualTo(expected[i]);
        }
    }

    /** {@code oldestSince} is {@code anchor}, unless the baseline already held an older Order. */
    private static void expectOldest(Map<String, Object> before, Map<String, Object> after, String queue, Instant anchor) {
        assertThat(WorkQueueTestApi.oldest(after, queue)).as(queue + " oldestSince")
                .isEqualTo(earlier(WorkQueueTestApi.oldest(before, queue), anchor));
    }

    private static Instant earlier(Instant first, Instant second) {
        return first == null || second.isBefore(first) ? second : first;
    }

    private Instant placedAt(String orderId) throws Exception {
        return api.database().single("SELECT placed_at FROM orders WHERE id = ?::uuid", OffsetDateTime.class, orderId)
                .toInstant();
    }

    /** The Order's anchor in {@code queue} (D4), read from SQL. */
    private Instant anchor(String queue, String orderId) throws Exception {
        return api.database().single(WorkQueueTestApi.anchor(queue).read("?::uuid"), OffsetDateTime.class, orderId)
                .toInstant();
    }

    /** Every timestamp {@code ageBy} moves, per table, for one Order; rows ordered by their own values. */
    private Map<String, List<List<Instant>>> stamps(String orderId) throws SQLException {
        var all = new LinkedHashMap<String, List<List<Instant>>>();
        for (var shift : WorkQueueTestApi.SHIFTS) {
            String columns = String.join(", ", shift.columns());
            int width = shift.columns().size();
            all.put(shift.table(), api.database().<List<Instant>>query("SELECT " + columns + " FROM " + shift.table()
                    + " WHERE " + shift.key() + " = ?::uuid ORDER BY " + columns, row -> {
                var values = new ArrayList<Instant>();
                for (int i = 1; i <= width; i++) {
                    OffsetDateTime value = row.getObject(i, OffsetDateTime.class);
                    values.add(value == null ? null : value.toInstant());
                }
                return values;
            }, orderId));
        }
        return all;
    }

    /** A content hash of one table (the tables {@code ageBy} must never touch). */
    private String digest(String table) throws SQLException {
        return api.database().single("SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM " + table
                + " r", String.class);
    }

    private static List<String> changed(Map<String, String> before, Map<String, String> after) {
        return after.entrySet().stream().filter(entry -> !entry.getValue().equals(before.get(entry.getKey())))
                .map(Map.Entry::getKey).toList();
    }
}
