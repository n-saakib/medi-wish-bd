package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
import org.hibernate.SessionFactory;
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
import org.springframework.core.env.Environment;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 48 IT-48-04 and IT-48-10 on real PostgreSQL: the two aging boundaries to the microsecond for every anchor, the
 * delivery-load order, the cap of fifty people at a fixed statement cost, a read held past the socket timeout
 * (IT-48-08b) and reconfigured boundaries after a restart.
 * Times are set in SQL; the exact boundary rows run in one rolled-back transaction
 * ({@link WorkQueueTestApi#atBoundary}). Every test closes its Orders, so each starts with empty queues; the restart
 * test runs last. The other work-queue contracts are in {@code WorkQueueIT}.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-48-04 work-queue boundaries, delivery load and cap")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkQueueAgingIT {
    private static final DispatchTestApi.Kind PLAIN = DispatchTestApi.Kind.PLAIN;
    private static final String BOUNDARIES = "app.work-queues.aging-boundaries";
    private static final String DEFAULT_BOUNDARIES = "PT24H,PT72H";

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

    // IT-48-04b, c and g: exact equality, one microsecond younger, a tie and the future, each in one transaction
    @Test
    @Order(1)
    @DisplayName("IT-48-04c an age of exactly a boundary is in the older bucket, one microsecond younger in the newer, "
            + "for every anchor; equal times count twice and a future placement is in bucket 1 (IT-48-04a, b, f, g)")
    void exactBoundariesInOneTransaction() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var placed = stack.review().plain(null);
            opened.add(placed);
            var pending = stack.refunds().pendingRequest(null, moderator, stack.assignee()).order();
            opened.add(pending);
            var approved = stack.refunds().approvedRequest(null, moderator, stack.assignee(), "1.00").order();
            opened.add(approved);
            // Ten days older, so that moving one anchor keeps the time CHECKs true.
            work.ageBy(pending.id(), Duration.ofDays(10));
            work.ageBy(approved.id(), Duration.ofDays(10));
            var before = work.verified(moderator, admin);
            // Each of these queues holds one Order, so its oldestSince is the anchor the row moves.
            for (String queue : List.of("PLACED", "REFUNDS", "REFUNDS_TO_SEND")) {
                assertThat(WorkQueueTestApi.count(before, queue)).as("environment: one Order in %s", queue).isOne();
            }
            Instant placement = placedAt(placed.id());
            var day = Duration.ofHours(24);
            var three = Duration.ofHours(72);
            var hour = Duration.ofHours(1);
            var micro = Duration.ofNanos(1_000);
            var moves = List.of(
                    new Move("placed_at 24 h", "PLACED", 0, 1, day,
                            WorkQueueTestApi.anchorAtNow(placed.id(), "PLACED", day, false)),
                    new Move("placed_at 24 h less 1 us", "PLACED", 0, 0, day.minus(micro),
                            WorkQueueTestApi.anchorAtNow(placed.id(), "PLACED", day, micro)),
                    new Move("placed_at 72 h", "PLACED", 0, 2, three,
                            WorkQueueTestApi.anchorAtNow(placed.id(), "PLACED", three, false)),
                    new Move("placed_at 72 h less 1 us", "PLACED", 0, 1, three.minus(micro),
                            WorkQueueTestApi.anchorAtNow(placed.id(), "PLACED", three, micro)),
                    new Move("placed_at 1 h in the future", "PLACED", 0, 0, hour.negated(),
                            WorkQueueTestApi.anchorAtNow(placed.id(), "PLACED", hour, true)),
                    new Move("requested_at 24 h", "REFUNDS", 2, 1, day,
                            WorkQueueTestApi.anchorAtNow(pending.id(), "REFUNDS", day, false)),
                    new Move("requested_at 24 h less 1 us", "REFUNDS", 2, 0, day.minus(micro),
                            WorkQueueTestApi.anchorAtNow(pending.id(), "REFUNDS", day, micro)),
                    new Move("decided_at 24 h", "REFUNDS_TO_SEND", 2, 1, day,
                            WorkQueueTestApi.anchorAtNow(approved.id(), "REFUNDS_TO_SEND", day, false)),
                    new Move("decided_at 24 h less 1 us", "REFUNDS_TO_SEND", 2, 0, day.minus(micro),
                            WorkQueueTestApi.anchorAtNow(approved.id(), "REFUNDS_TO_SEND", day, micro)));
            var soft = new SoftAssertions();
            for (var move : moves) {
                var body = work.atBoundary(move.statement());
                WorkQueueTestApi.expectWorkQueues(body);
                soft.assertThat(WorkQueueTestApi.count(body, move.queue())).as("%s: count", move.name())
                        .isEqualTo(WorkQueueTestApi.count(before, move.queue()));
                soft.assertThat(WorkQueueTestApi.aging(body, move.queue())).as("%s: buckets", move.name())
                        .isEqualTo(moved(WorkQueueTestApi.aging(before, move.queue()), move.from(), move.to()));
                soft.assertThat(WorkQueueTestApi.oldest(body, move.queue())).as("%s: oldestSince", move.name())
                        .isEqualTo(WorkQueueTestApi.asOf(body).minus(move.age()));
            }
            soft.assertAll();
            assertThat(placedAt(placed.id())).as("every read was rolled back").isEqualTo(placement);

            var second = stack.review().plain(null);
            opened.add(second);
            var tenDays = Duration.ofDays(10);
            var tied = work.atBoundary(WorkQueueTestApi.anchorAtNow(placed.id(), "PLACED", tenDays, false),
                    WorkQueueTestApi.anchorAtNow(second.id(), "PLACED", tenDays, false));
            assertThat(WorkQueueTestApi.count(tied, "PLACED")).as("a tie: both Orders count").isEqualTo(2);
            assertThat(WorkQueueTestApi.aging(tied, "PLACED")).as("a tie: buckets").containsExactly(0L, 0L, 2L);
            assertThat(WorkQueueTestApi.oldest(tied, "PLACED")).as("both share the instant")
                    .isEqualTo(WorkQueueTestApi.asOf(tied).minus(tenDays));
        } finally {
            closeAll(opened);
        }
    }

    /** One anchor moved to {@code age} before the read, taking its Order from bucket {@code from} to {@code to}. */
    private record Move(String name, String queue, int from, int to, Duration age, String statement) {}

    private static List<Long> moved(List<Long> buckets, int from, int to) {
        var after = new ArrayList<>(buckets);
        after.set(from, after.get(from) - 1);
        after.set(to, after.get(to) + 1);
        return after;
    }

    // IT-48-04h: delivery load order
    @Test
    @Order(2)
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

    // IT-48-04i and IT-48-10a to c: the cap and the statement cost
    @Test
    @Order(3)
    @Tag("performance")
    @DisplayName("IT-48-10 a read costs authentication plus two statements whatever the queues and the load hold; "
            + "sixty people with a Ready Order each: 50 are listed, totalPeople counts all, under 6 KB "
            + "(IT-48-04i, 05c, 06c)")
    void theLoadIsCappedAtFifty() throws Exception {
        // The first bulk calls build the template Orders once (they stay); count after that.
        work.deleteBulkPeople(work.bulkDeliveryPeople(1));
        work.bulkOpenOrders(1);
        work.deleteBulkOrders();
        // A refusal after authorization runs the authentication statements and neither work-queue statement.
        var refused = work.statements(() -> work.raw(moderator, "?period=TODAY", "GET"));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        long authentication = refused.statements();
        assertThat(bareQueryCost()).as("a bare ? runs no queue statement either").isEqualTo(authentication);
        long cost = authentication + 2;
        expectCost(cost, "few Orders");

        var few = work.verified(moderator, admin);
        try {
            work.bulkOpenOrders(50);
            expectCost(cost, "50 more Orders in every queue");
            var response = work.read(admin);
            var many = WorkQueueTestApi.expectWorkQueues(response);
            var growth = new LinkedHashMap<String, Long>();
            for (String queue : WorkQueueTestApi.QUEUES) growth.put(queue, queue.equals("CASH_TO_RECORD") ? 100L : 50L);
            assertThat(WorkQueueTestApi.delta(few, many)).as("each queue grows by its clones").isEqualTo(growth);
            work.expectOracle(many);
            assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).as("the body does not grow")
                    .isLessThan(6 * 1024);
        } finally {
            work.deleteBulkOrders();
        }

        var before = work.verified(moderator, admin);
        var people = work.bulkDeliveryPeople(60);
        try {
            expectCost(cost, "60 loaded people");
            var response = work.read(moderator);
            var after = WorkQueueTestApi.expectWorkQueues(response);
            assertThat(WorkQueueTestApi.people(after)).hasSize(50);
            assertThat(WorkQueueTestApi.totalPeople(after)).isEqualTo(WorkQueueTestApi.totalPeople(before) + 60);
            assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).as("payload at the cap")
                    .isLessThan(6 * 1024);
            long listedReady = WorkQueueTestApi.people(after).stream()
                    .mapToLong(p -> ((Number) p.get("ready")).longValue()).sum();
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

    private void expectCost(long statements, String state) throws Exception {
        assertThat(work.statementCount(() -> work.read(moderator))).as("statements, %s, Moderator", state)
                .isEqualTo(statements);
        assertThat(work.statementCount(() -> work.read(admin))).as("statements, %s, Admin", state)
                .isEqualTo(statements);
    }

    /** The statements of a request whose target ends in a bare {@code ?}, which only a socket can send; {@code 400}. */
    private long bareQueryCost() throws Exception {
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var answer = work.socket("GET", WorkQueueTestApi.ROUTE + "?", moderator);
        long statements = statistics.getPrepareStatementCount();
        assertThat(answer.status()).as("a bare ?").isEqualTo(400);
        assertThat(answer.body()).contains("\"code\":\"INVALID_REQUEST\"");
        return statements;
    }

    // IT-48-08b: the read ends at the data source's socket timeout, not when the lock is released
    @Test
    @Order(4)
    @Tag("recovery")
    @DisplayName("IT-48-08b a read held past the 3 s socket timeout is a bounded 500 and the retry is 200")
    void aReadHeldPastTheSocketTimeoutIsABounded500AndTheRetrySucceeds() throws Exception {
        assertThat(api.application().bean(Environment.class).getRequiredProperty("spring.datasource.url"))
                .containsPattern("[?&]socketTimeout=3(&|$)");
        var baseline = work.body(moderator);

        HttpResponse<String> timedOut;
        long elapsed;
        try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.createStatement()) {
                statement.execute("LOCK TABLE orders IN ACCESS EXCLUSIVE MODE");
            }
            int blockerPid = CodCollectionTestApi.pid(blocker);
            long started = System.nanoTime();
            var pending = executor.submit(() -> work.read(moderator));
            try {
                ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                // The lock is held until the answer has arrived: the bound is the socket timeout, not the release.
                timedOut = pending.get(30, TimeUnit.SECONDS);
                elapsed = System.nanoTime() - started;
            } finally {
                blocker.rollback();
            }
        }
        assertError(timedOut, 500, "INTERNAL_ERROR");
        assertThat(timedOut.body()).as("no figures and no internals").doesNotContain("asOf", "queues", "deliveryLoad",
                "count\"", "SQL", "Exception", "orders");
        assertThat(Duration.ofNanos(elapsed)).as("bounded by the 3 s socket timeout")
                .isBetween(Duration.ofMillis(2_500), Duration.ofSeconds(12));

        // The pool replaces the dead connection.
        var retried = work.read(moderator);
        for (long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
             retried.statusCode() != 200 && System.nanoTime() < deadline; retried = work.read(moderator)) {
            Thread.sleep(100);
        }
        assertThat(WorkQueueTestApi.counts(WorkQueueTestApi.expectWorkQueues(retried)))
                .isEqualTo(WorkQueueTestApi.counts(baseline));
    }

    // IT-48-04d, 04e and 08c: reconfigured boundaries (restarts the application; runs last)
    @Test
    @Order(5)
    @Tag("recovery")
    @DisplayName("IT-48-04d a restart with PT12H,PT48H shows the same work under the new boundaries, and decreasing "
            + "boundaries stop the start (IT-48-04e, 08c)")
    void reconfiguredBoundaries() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            // One Order in every queue, 30 hours old, and one new Placed Order for the two boundary moves.
            var assignee = stack.assignee();
            opened.add(work.failedPlacedMessage());
            opened.add(stack.review().flagged(null));
            opened.add(stack.dispatch().confirmed(PLAIN, null, moderator));
            opened.add(stack.dispatch().readyOrder(PLAIN, null, moderator, assignee).order());
            opened.add(stack.outcomes().outOrder(PLAIN, null, moderator, assignee));
            opened.add(stack.outcomes().failedOrder(PLAIN, null, moderator, assignee));
            opened.add(stack.collections().deliveredOrder(PLAIN, null, moderator, assignee));
            opened.add(stack.refunds().pendingRequest(null, moderator, assignee).order());
            opened.add(stack.refunds().approvedRequest(null, moderator, assignee, "1.00").order());
            stack.notifications().drain();
            for (var order : opened) work.ageBy(order.id(), Duration.ofHours(30));
            var fresh = stack.review().plain(null);
            opened.add(fresh);
            var before = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.counts(before).values()).as("every queue holds work")
                    .allSatisfy(count -> assertThat(count).isPositive());
            assertThat(WorkQueueTestApi.people(before)).isNotEmpty();

            restart("PT12H,PT48H");
            var after = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.boundaries(after)).containsExactly(12, 48);
            // 30 h is in the second bucket under both settings, so only the boundaries themselves differ.
            assertThat(withoutBoundaries(after)).as("counts, buckets, oldest instants and load")
                    .isEqualTo(withoutBoundaries(before));
            var expected = moved(WorkQueueTestApi.aging(after, "PLACED"), 0, 1);
            var twelve = work.atBoundary(WorkQueueTestApi.anchorAtNow(fresh.id(), "PLACED", Duration.ofHours(12),
                    false));
            assertThat(WorkQueueTestApi.aging(twelve, "PLACED")).as("12 h is in bucket 2").isEqualTo(expected);
            var almost = work.atBoundary(WorkQueueTestApi.anchorAtNow(fresh.id(), "PLACED", Duration.ofHours(48),
                    Duration.ofNanos(1_000)));
            assertThat(WorkQueueTestApi.aging(almost, "PLACED")).as("48 h less 1 us is in bucket 2")
                    .isEqualTo(expected);
            var twoDays = work.atBoundary(WorkQueueTestApi.anchorAtNow(fresh.id(), "PLACED", Duration.ofHours(48),
                    false));
            assertThat(WorkQueueTestApi.aging(twoDays, "PLACED")).as("48 h is in bucket 3")
                    .isEqualTo(moved(WorkQueueTestApi.aging(after, "PLACED"), 0, 2));

            assertThatThrownBy(() -> api.application().restart(Map.of(BOUNDARIES, "PT72H,PT24H")))
                    .as("decreasing boundaries").isInstanceOf(RuntimeException.class)
                    .hasStackTraceContaining("app.work-queues");
        } finally {
            try {
                restart(DEFAULT_BOUNDARIES);
            } finally {
                closeAll(opened);
            }
        }
        assertThat(WorkQueueTestApi.boundaries(work.body(moderator))).as("restored").containsExactly(24, 72);
    }

    private static Map<String, Object> withoutBoundaries(Map<String, Object> body) {
        var rest = new LinkedHashMap<>(WorkQueueTestApi.withoutAsOf(body));
        rest.remove("agingBoundaryHours");
        return rest;
    }

    // ---- Fixtures ----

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

    private Instant placedAt(String orderId) throws Exception {
        return api.database().single("SELECT placed_at FROM orders WHERE id = ?::uuid", OffsetDateTime.class, orderId)
                .toInstant();
    }
}
