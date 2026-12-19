package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-05 R1 (implementation plan D4, I1; ACCEPTANCE "older order pending approval outside the reporting
 * period"; Tickets 35, 36, 37, 41, 42, 52 and 50) on real PostgreSQL: a date window can never hide outstanding work. A
 * Flagged Order under review for 400 days, and an Order in every other queue for 35 to 100 days, are all still counted
 * (in the oldest bucket) by the work queues, while Ticket 50's last-30-days and 366-day custom reports exclude the old
 * Order; the route takes no date parameter; and each Order leaves its queue the moment its own terminal step is made.
 * Ages are moved in SQL ({@link WorkQueueTestApi#ageBy}); the failed message is made by the section 4 routine. Every row
 * reads the route first, asserts deltas against that baseline and closes its Orders in {@code finally}. The JVM zone is
 * pinned to UTC. Written test-first.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-48-05 old outstanding work is never hidden by a date filter (@cross-50-48)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class WorkQueueRegressionIT {
    private static final ZoneId DHAKA = ZoneId.of("Asia/Dhaka");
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

    // IT-48-05a: a flagged Order under review for 400 days
    @Test
    @DisplayName("IT-48-05a an old pending review is counted by the work queues and excluded by both reports")
    void anOldPendingReviewIsStillCounted() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var month = reportOrders(ReportTestApi.period("LAST_30_DAYS"));
            var year = reportOrders(wholeYear());

            var o1 = oldReview();
            opened.add(o1);
            var anchor = placedAt(o1.id());

            assertThat(reportOrders(ReportTestApi.period("LAST_30_DAYS"))).as("the last 30 days exclude the Order")
                    .isEqualTo(month);
            assertThat(reportOrders(wholeYear())).as("a 366-day range ending today excludes the Order").isEqualTo(year);

            var after = work.verified(moderator, admin);
            expect(before, after, "CONFIRMED", 1, 3);
            expect(before, after, "REVIEW", 1, 3);
            for (String queue : List.of("CONFIRMED", "REVIEW")) {
                assertThat(WorkQueueTestApi.oldest(after, queue)).as(queue + " oldestSince is the Order's placement")
                        .isEqualTo(anchor);
            }
            assertThat(WorkQueueTestApi.counts(after)).as("no other queue moved")
                    .containsEntry("PLACED", WorkQueueTestApi.count(before, "PLACED"))
                    .containsEntry("MESSAGES", WorkQueueTestApi.count(before, "MESSAGES"));
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-05b: an old Order in every queue
    @Test
    @DisplayName("IT-48-05b an Order that waited 35 to 100 days in every queue is still counted in the oldest bucket")
    void everyQueueKeepsItsOldWork() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var rest = oldRest(opened);
            var after = work.verified(moderator, admin);

            expect(before, after, "FAILED_DELIVERY", 1, 3);
            expect(before, after, "CASH_TO_RECORD", 1, 3);
            expect(before, after, "REFUNDS", 1, 3);
            expect(before, after, "REFUNDS_TO_SEND", 1, 3);
            expect(before, after, "PLACED", 1, 3);
            assertThat(WorkQueueTestApi.count(after, "MESSAGES") - WorkQueueTestApi.count(before, "MESSAGES"))
                    .as("MESSAGES").isEqualTo(1);
            expectOldestNotAfter(after, "FAILED_DELIVERY", anchor("FAILED_DELIVERY", rest.o2().id()));
            expectOldestNotAfter(after, "CASH_TO_RECORD", anchor("CASH_TO_RECORD", rest.o3().id()));
            expectOldestNotAfter(after, "REFUNDS", anchor("REFUNDS", rest.o4().id()));
            expectOldestNotAfter(after, "REFUNDS_TO_SEND", anchor("REFUNDS_TO_SEND", rest.o5().id()));
            expectOldestNotAfter(after, "PLACED", anchor("PLACED", rest.o6().id()));
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-05c: the route takes no date parameter
    @Test
    @DisplayName("IT-48-05c a date parameter, a page or a tab is refused and the plain read still counts the old Orders")
    void noDateParameterIsAccepted() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        try {
            var before = work.verified(moderator, admin);
            var o1 = oldReview();
            opened.add(o1);
            var rest = oldRest(opened);
            for (String query : List.of("?period=TODAY", "?from=2026-01-01&to=2026-01-31", "?since=2026-01-01",
                    "?page=0", "?tab=REVIEW")) {
                for (var actor : List.of(moderator, admin)) {
                    assertError(api.send("GET", WorkQueueTestApi.ROUTE + query, actor, null), 400, "INVALID_REQUEST");
                }
            }
            // Positive control: the same actors, no query, count all six Orders.
            var after = work.verified(moderator, admin);
            expect(before, after, "CONFIRMED", 1, 3);
            expect(before, after, "REVIEW", 1, 3);
            expect(before, after, "FAILED_DELIVERY", 1, 3);
            expect(before, after, "CASH_TO_RECORD", 1, 3);
            expect(before, after, "REFUNDS", 1, 3);
            expect(before, after, "REFUNDS_TO_SEND", 1, 3);
            assertThat(WorkQueueTestApi.count(after, "MESSAGES") - WorkQueueTestApi.count(before, "MESSAGES"))
                    .as("MESSAGES").isEqualTo(1);
        } finally {
            closeAll(opened);
        }
    }

    // IT-48-05d: each terminal step takes the Order out of its queue
    @Test
    @DisplayName("IT-48-05d a rejected review, a return, a collection, a rejected request, a recorded refund and a "
            + "follow-up each leave their queue at the next read")
    void terminalStepsLeaveTheirQueues() throws Exception {
        var opened = new ArrayList<ManualReviewTestApi.Placed>();
        var before = work.verified(moderator, admin);
        try {
            var o1 = oldReview();
            opened.add(o1);
            var rest = oldRest(opened);
            var full = work.verified(moderator, admin);
            expect(before, full, "CONFIRMED", 1, 3);
            expect(before, full, "REVIEW", 1, 3);
            expect(before, full, "FAILED_DELIVERY", 1, 3);
            expect(before, full, "CASH_TO_RECORD", 1, 3);
            expect(before, full, "REFUNDS", 1, 3);
            expect(before, full, "REFUNDS_TO_SEND", 1, 3);
            assertThat(WorkQueueTestApi.count(full, "MESSAGES") - WorkQueueTestApi.count(before, "MESSAGES")).isOne();

            // O1: the review is rejected (the Order is cancelled), so it leaves CONFIRMED and REVIEW.
            assertThat(stack.review().reject(moderator, o1.id(), stack.review().version(o1.id()), "Synthetic reason")
                    .statusCode()).as("review reject").isEqualTo(200);
            var afterO1 = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.count(afterO1, "CONFIRMED")).isEqualTo(WorkQueueTestApi.count(before, "CONFIRMED"));
            assertThat(WorkQueueTestApi.count(afterO1, "REVIEW")).isEqualTo(WorkQueueTestApi.count(before, "REVIEW"));
            assertThat(WorkQueueTestApi.count(afterO1, "FAILED_DELIVERY")).as("O2 is still counted")
                    .isEqualTo(WorkQueueTestApi.count(before, "FAILED_DELIVERY") + 1);

            // O2: returned.
            assertThat(stack.outcomes().returned(moderator, rest.o2().id(), stack.review().version(rest.o2().id()))
                    .statusCode()).as("returned").isEqualTo(200);
            var afterO2 = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.count(afterO2, "FAILED_DELIVERY"))
                    .isEqualTo(WorkQueueTestApi.count(before, "FAILED_DELIVERY"));

            // O3: the collection is recorded.
            stack.collections().recorded(moderator, rest.o3().id(), null, null);
            var afterO3 = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.count(afterO3, "CASH_TO_RECORD"))
                    .isEqualTo(WorkQueueTestApi.count(before, "CASH_TO_RECORD"));

            // O4: the refund request is rejected.
            stack.refunds().rejected(moderator, rest.o4().id(), RefundTestApi.REJECTION);
            var afterO4 = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.count(afterO4, "REFUNDS")).isEqualTo(WorkQueueTestApi.count(before, "REFUNDS"));
            assertThat(WorkQueueTestApi.count(afterO4, "REFUNDS_TO_SEND")).as("O5 is still counted")
                    .isEqualTo(WorkQueueTestApi.count(before, "REFUNDS_TO_SEND") + 1);

            // O5: the refund is recorded.
            String amount = stack.refunds().refundRows(rest.o5().id()).getLast().approvedAmount();
            stack.refunds().recordedRefund(moderator, rest.o5().id(), amount, null);
            var afterO5 = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.count(afterO5, "REFUNDS_TO_SEND"))
                    .isEqualTo(WorkQueueTestApi.count(before, "REFUNDS_TO_SEND"));

            // O6: the failed message is followed up (the Order itself stays Placed).
            work.closeMessages(rest.o6());
            var afterO6 = work.verified(moderator, admin);
            assertThat(WorkQueueTestApi.count(afterO6, "MESSAGES")).isEqualTo(WorkQueueTestApi.count(before, "MESSAGES"));
            assertThat(WorkQueueTestApi.count(afterO6, "PLACED")).as("O6 is still Placed")
                    .isEqualTo(WorkQueueTestApi.count(before, "PLACED") + 1);
        } finally {
            closeAll(opened);
        }
        var closed = work.verified(moderator, admin);
        assertThat(WorkQueueTestApi.counts(closed)).as("every Order of the row is closed")
                .isEqualTo(WorkQueueTestApi.counts(before));
    }

    // ---- Builders ----

    /** O2 to O6 of the plan, each in its own queue, aged 100, 45, 40, 35 and 50 days. */
    private record Rest(ManualReviewTestApi.Placed o2, ManualReviewTestApi.Placed o3, ManualReviewTestApi.Placed o4,
                        ManualReviewTestApi.Placed o5, ManualReviewTestApi.Placed o6) {}

    /** O1: a Flagged Order placed and confirmed, then aged 400 days; the review stays pending. */
    private ManualReviewTestApi.Placed oldReview() throws Exception {
        var order = stack.dispatch().confirmed(DispatchTestApi.Kind.FLAGGED, null, moderator);
        work.ageBy(order.id(), Duration.ofDays(400));
        return order;
    }

    /**
     * O6 first (the section 4 failed-message routine drains before and after, so it must not run between another
     * fixture's creation and drive), then O2 to O5. Each is added to {@code opened} as soon as it exists.
     */
    private Rest oldRest(List<ManualReviewTestApi.Placed> opened) throws Exception {
        var o6 = work.failedPlacedMessage();
        opened.add(o6);
        work.ageBy(o6.id(), Duration.ofDays(50));
        var o2 = stack.outcomes().failedOrder(PLAIN, null, moderator, stack.assignee());
        opened.add(o2);
        work.ageBy(o2.id(), Duration.ofDays(100));
        var o3 = stack.collections().deliveredOrder(PLAIN, null, moderator, stack.assignee());
        opened.add(o3);
        work.ageBy(o3.id(), Duration.ofDays(45));
        var o4 = stack.refunds().pendingRequest(null, moderator, stack.assignee()).order();
        opened.add(o4);
        work.ageBy(o4.id(), Duration.ofDays(40));
        var o5 = stack.refunds().approvedRequest(null, moderator, stack.assignee(), "1.00").order();
        opened.add(o5);
        work.ageBy(o5.id(), Duration.ofDays(35));
        return new Rest(o2, o3, o4, o5, o6);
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
        if (failure != null) throw failure;
    }

    // ---- Reads ----

    /**
     * {@code queue} grew by {@code delta} Orders against {@code before}, and the bucket of index {@code bucket} (1 to 3)
     * grew by the same amount while the other two did not move.
     */
    private static void expect(Map<String, Object> before, Map<String, Object> after, String queue, long delta,
                               int bucket) {
        assertThat(WorkQueueTestApi.count(after, queue) - WorkQueueTestApi.count(before, queue)).as(queue + " count")
                .isEqualTo(delta);
        var was = WorkQueueTestApi.aging(before, queue);
        var is = WorkQueueTestApi.aging(after, queue);
        for (int i = 0; i < 3; i++) {
            assertThat(is.get(i) - was.get(i)).as(queue + " bucket " + (i + 1)).isEqualTo(i + 1 == bucket ? delta : 0L);
        }
    }

    private static void expectOldestNotAfter(Map<String, Object> body, String queue, Instant anchor) {
        assertThat(WorkQueueTestApi.oldest(body, queue)).as(queue + " oldestSince").isNotNull()
                .isBeforeOrEqualTo(anchor);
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

    /** A 366-day range (the longest Ticket 50 allows) ending today in Dhaka. */
    private static String wholeYear() {
        LocalDate today = LocalDate.now(DHAKA);
        return ReportTestApi.range(today.minusDays(365), today);
    }

    /** {@code ordersPlaced} of the Ticket 50 summary for {@code query}, as Moderator. */
    private long reportOrders(String query) throws Exception {
        var response = api.send("GET", ReportTestApi.ROUTE + query, moderator, null);
        return ReportTestApi.expectReport(response).ordersPlaced();
    }
}
