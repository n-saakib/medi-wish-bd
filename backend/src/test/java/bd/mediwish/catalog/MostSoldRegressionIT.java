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

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 49 E2E-49-13 and E2E-49-14 (AC2, R1; Tickets 35, 36, 39, 41, 42, 43, 48, 50) on real PostgreSQL 18: what must
 * never change the kept units. Refund requests and Refunds of every shape, a reduction, duplicate collection and
 * Refund commands and a void then re-record leave a paid Delivered Order at its kept units; Returned, Failed and Out
 * Orders count 0 and an Order Delivered despite a Cancellation Request counts; no path moves a Delivered Order to
 * Returned (the OQ2 limitation, recorded, not claimed); an Order that loses its collection leaves at the next run; and
 * the Reports, work-queue, collection and Refund paths never run the job. Each shape has its own Product and is read
 * through its stored units; runs use {@code T0 + k min}, k = 1 to 19 for case 13 and 20 and up for case 14. Written
 * test-first.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("E2E-49-13/14 money events never change kept units (@cross-35-49 @cross-36-49 @cross-39-49 @cross-41-49 "
        + "@cross-42-49 @cross-43-49 @cross-48-49 @cross-50-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldRegressionIT {
    private static final int PACKS = 2;

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    private CatalogTestApi.Actor moderator;
    private int next;
    private int run = 20;

    @BeforeAll
    void start() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        customer = stack.notifications().customer(false).actor();
        moderator = stack.moderator();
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

    private Instant nextPlaced() { return placed(next++); }

    private static LocalDate collectedOn(Instant placed) { return ReportTestApi.dhakaDate(placed.plus(Duration.ofHours(2))); }

    /** A run at the next k of case 14. */
    private void runNext() throws Exception { most.runAt(at(run++)); }

    // E2E-49-13
    @Test
    @Order(1)
    @DisplayName("E2E-49-13 Refund requests, Refunds, a reduction, duplicate commands and a void leave kept units alone")
    void moneyEventsNeverChangeKeptUnits() throws Exception {
        int k = 1;
        var refunds = stack.refunds();
        // requested, rejected, approved: not Refunds
        String requested = most.plain();
        refunds.pending(most.paid(customer, nextPlaced(), item(requested, PACKS)), moderator);
        String rejected = most.plain();
        var rejectedOrder = most.paid(customer, nextPlaced(), item(rejected, PACKS));
        refunds.pending(rejectedOrder, moderator);
        refunds.rejected(moderator, rejectedOrder.id(), RefundTestApi.REJECTION);
        String approved = most.plain();
        var approvedOrder = most.paid(customer, nextPlaced(), item(approved, PACKS));
        refunds.pending(approvedOrder, moderator);
        refunds.approved(moderator, approvedOrder.id(), "19.50");
        most.runAt(at(k++));
        assertThat(most.stored(requested)).as("refund requested").isEqualTo(PACKS);
        assertThat(most.stored(rejected)).as("refund request rejected").isEqualTo(PACKS);
        assertThat(most.stored(approved)).as("refund request approved").isEqualTo(PACKS);

        // a partial Refund and a full Refund recorded
        String partial = most.plain();
        var partialPlaced = nextPlaced();
        most.refund(most.paid(customer, partialPlaced, item(partial, PACKS)), "19.50", collectedOn(partialPlaced));
        String full = most.plain();
        var fullPlaced = nextPlaced();
        var fullOrder = most.paid(customer, fullPlaced, item(full, PACKS));
        most.refund(fullOrder, stack.collections().payable(fullOrder.id()).toPlainString(), collectedOn(fullPlaced));
        most.runAt(at(k++));
        assertThat(most.stored(partial)).as("partial Refund recorded").isEqualTo(PACKS);
        assertThat(most.stored(full)).as("full Refund recorded").isEqualTo(PACKS);

        // a collection excess Refunded
        String excess = most.plain();
        var excessPlaced = nextPlaced();
        var excessOrder = most.unpaid(customer, excessPlaced, item(excess, PACKS));
        stack.reports().collectOverAndRefundExcess(excessOrder, "10.50", excessPlaced.plus(Duration.ofHours(2)),
                collectedOn(excessPlaced));
        most.runAt(at(k++));
        assertThat(most.stored(excess)).as("collection-excess Refund").isEqualTo(PACKS);

        // a reduction 3 -> 2 before dispatch with a Refund of the removed pack
        String reduced = most.plain();
        var reducedPlaced = nextPlaced();
        var reducedOrder = most.revisedPaid(customer, reducedPlaced, item(reduced, 3), PACKS);
        most.refund(reducedOrder, "23.50", collectedOn(reducedPlaced));
        most.runAt(at(k++));
        assertThat(most.stored(reduced)).as("reduction 3 to 2").isEqualTo(PACKS);

        // COD analog of repeated callbacks: the same collection body twice, the same Refund record twice
        String duplicate = most.plain();
        var duplicatePlaced = nextPlaced();
        var duplicateOrder = most.unpaid(customer, duplicatePlaced, item(duplicate, PACKS));
        var collections = stack.collections();
        long version = stack.review().version(duplicateOrder.id());
        var payable = collections.payable(duplicateOrder.id());
        Instant collectedAt = duplicatePlaced.plus(Duration.ofHours(2));
        assertThat(collections.recordCollection(moderator, duplicateOrder.id(), version, payable, collectedAt, null)
                .statusCode()).isEqualTo(200);
        assertError(collections.recordCollection(moderator, duplicateOrder.id(), version, payable, collectedAt, null), 409,
                "STALE_UPDATE");
        assertThat(api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid "
                + "AND voided_at IS NULL", Long.class, duplicateOrder.id())).as("one active collection").isOne();
        var pending = refunds.pending(duplicateOrder, moderator);
        refunds.approve(pending, moderator, "19.50");
        long refundVersion = refunds.version(duplicateOrder.id());
        var body = RefundTestApi.recordBody(refundVersion, "19.50", collectedOn(duplicatePlaced).toString(),
                RefundTestApi.syntheticRefundReference(), null);
        assertThat(refunds.recordRefund(moderator, duplicateOrder.id(), body).statusCode()).isEqualTo(200);
        assertThat(refunds.recordRefund(moderator, duplicateOrder.id(), body).statusCode()).as("double submit refused")
                .isEqualTo(409);
        assertThat(api.database().single("SELECT count(*) FROM refunds WHERE order_id = ?::uuid", Long.class,
                duplicateOrder.id())).isOne();

        // void then re-record, on an Order with no Refund
        String voided = most.plain();
        var voidedPlaced = nextPlaced();
        var voidedOrder = most.paid(customer, voidedPlaced, item(voided, PACKS));
        most.voidCollection(voidedOrder);
        most.collect(voidedOrder, voidedPlaced.plus(Duration.ofHours(3)));
        most.runAt(at(k));
        assertThat(most.stored(duplicate)).as("duplicate collection and Refund commands").isEqualTo(PACKS);
        assertThat(most.stored(voided)).as("void then re-record").isEqualTo(PACKS);
    }

    // E2E-49-14a
    @Test
    @Order(2)
    @DisplayName("E2E-49-14a Returned, Failed and Out Orders count 0; an Order Delivered despite a request counts")
    void returnedFailedAndOutCountZeroAndDeliveredDespiteARequestCounts() throws Exception {
        String afterRequest = most.plain();
        var returnedAfterRequest = most.returnedAt(customer, nextPlaced(), true, item(afterRequest, 3));
        String afterFailure = most.plain();
        var returnedAfterFailure = most.returnedAt(customer, nextPlaced(), false, item(afterFailure, 4));
        String failed = most.plain();
        most.failedAt(customer, nextPlaced(), item(failed, 5));
        String stillOut = most.plain();
        most.outWithRequestAt(customer, nextPlaced(), item(stillOut, 6));
        String despite = most.plain();
        var order = most.outWithRequestAt(customer, nextPlaced(), item(despite, 7));
        most.deliver(order);
        stack.reports().moveDeliveredTo(order.id(), T0.minus(Duration.ofHours(1)));
        most.collect(order, T0.minus(Duration.ofMinutes(30)));

        runNext();

        assertThat(most.stored(afterRequest)).as("Out then Returned after a request").isZero();
        assertThat(most.stored(afterFailure)).as("Failed then Returned").isZero();
        assertThat(most.stored(failed)).isZero();
        assertThat(most.stored(stillOut)).as("Out with a request").isZero();
        assertThat(most.stored(despite)).as("Delivered despite a Cancellation Request").isEqualTo(7);
        for (var untouched : List.of(returnedAfterRequest, returnedAfterFailure, order)) {
            assertThat(api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid", Long.class,
                    untouched.id())).as("no Refund request for %s", untouched.tracking()).isZero();
        }
    }

    // E2E-49-14b
    @Test
    @Order(3)
    @DisplayName("E2E-49-14b a full money-only Refund does not reduce the units")
    void aFullRefundStillCounts() throws Exception {
        String product = most.plain();
        var placed = nextPlaced();
        var order = most.paid(customer, placed, item(product, 6));
        most.refund(order, stack.collections().payable(order.id()).toPlainString(), collectedOn(placed));

        runNext();

        assertThat(most.stored(product)).isEqualTo(6);
    }

    // E2E-49-14c
    @Test
    @Order(4)
    @DisplayName("E2E-49-14c no path returns a Delivered Order; losing the collection removes it at the next run")
    void noPathMovesADeliveredOrderToReturned() throws Exception {
        String product = most.plain();
        var placed = nextPlaced();
        var order = most.paid(customer, placed, item(product, 5));
        long version = stack.review().version(order.id());
        var outcomes = stack.outcomes();
        var cancels = stack.cancels();
        assertThat(outcomes.returned(moderator, order.id(), version).statusCode()).isIn(403, 409);
        assertThat(outcomes.staffFailed(moderator, order.id(), version, DeliveryOutcomeTestApi.NOTE).statusCode())
                .isIn(403, 404, 409);
        assertThat(cancels.staffCancel(moderator, order.id(), version, CancellationTestApi.REASON).statusCode())
                .isIn(403, 409);
        assertThat(cancels.customerCancel(customer, order.id()).statusCode()).isIn(403, 404, 409);
        assertThatThrownBy(() -> api.database().update("INSERT INTO order_status_changes SELECT r.* "
                + "FROM order_status_changes o CROSS JOIN LATERAL jsonb_populate_record(o, jsonb_build_object("
                + "'id', gen_random_uuid(), 'from_status', 'DELIVERED', 'to_status', 'RETURNED', "
                + "'order_version', 99999)) r WHERE o.order_id = ?::uuid AND o.to_status = 'DELIVERED'", order.id()))
                .hasMessageContaining("ck_order_status_changes_transition");
        assertThat(api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, order.id()))
                .isEqualTo("DELIVERED");
        runNext();
        assertThat(most.stored(product)).as("still counted").isEqualTo(5);

        // eligibility loss: the collection is voided and not re-recorded
        most.voidCollection(order);
        runNext();
        assertThat(most.stored(product)).as("the voided collection leaves the Order out").isZero();
    }

    // E2E-49-14e
    @Test
    @Order(5)
    @DisplayName("E2E-49-14e a Refund request alone leaves the units unchanged")
    void aRefundRequestAloneChangesNothing() throws Exception {
        String product = most.plain();
        var order = most.paid(customer, nextPlaced(), item(product, 4));
        runNext();
        assertThat(most.stored(product)).isEqualTo(4);

        stack.refunds().pending(order, moderator);
        runNext();

        assertThat(most.stored(product)).isEqualTo(4);
    }

    // E2E-49-14d
    @Test
    @Order(6)
    @DisplayName("E2E-49-14d Reports, work-queue, collection and Refund paths never run the job (real clock)")
    void financialRefreshNeverRecalculates() throws Exception {
        // run-at 00:00 makes a run due at any time of day; the worker stays off, so only a wrong trigger could run it
        try {
            api.application().restart(Map.of("app.most-sold.run-at", "00:00"));
            api.today(DiscountTestApi.TODAY);
            stack.reports().today(ReportTestApi.FUTURE);
            most.undoDateForRealClock();
            var before = most.runRow();
            var ranking = most.ranking();
            assertThat(before.calculated()).isTrue();

            for (int i = 0; i < 50; i++) {
                for (String period : List.of("TODAY", "LAST_7_DAYS", "LAST_30_DAYS")) {
                    assertThat(stack.reports().read(moderator, ReportTestApi.period(period)).statusCode()).isEqualTo(200);
                }
                assertThat(api.send("GET", WorkQueueTestApi.ROUTE, moderator, null).statusCode()).isEqualTo(200);
            }
            String product = most.plain();
            var placed = nextPlaced();
            var order = most.unpaid(customer, placed, item(product, 3));
            most.collect(order, placed.plus(Duration.ofHours(2)));
            most.refund(order, "11.50", collectedOn(placed));

            assertThat(most.runRow()).as("nothing recalculated").isEqualTo(before);
            assertThat(most.ranking()).isEqualTo(ranking);

            // positive control: the job really was due, so a call now runs and the computed time changes
            assertThat(most.runIfDueRaw(Instant.now())).isTrue();
            assertThat(most.runRow().computedAt()).isNotEqualTo(before.computedAt());
            assertThat(most.runRow().businessDate()).isEqualTo(ReportTestApi.dhakaDate(Instant.now()));
        } finally {
            api.application().restart(Map.of("app.most-sold.run-at", "03:00"));
            api.today(DiscountTestApi.TODAY);
            stack.reports().today(ReportTestApi.FUTURE);
        }
    }
}
