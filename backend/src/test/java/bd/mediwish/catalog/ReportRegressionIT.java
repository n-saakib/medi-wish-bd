package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-04 (AC1 to AC3; implementation plan D4, I1, R1, R5; Tickets 35, 36, 37, 38, 39, 41, 42, 43) on real
 * PostgreSQL 18: what must never move the figures. Pending, approved, rejected and withdrawn Refund requests are not
 * Refunds; an Order that is Delivered, Out, Failed, Returned, Cancelled or rejected for review has collected 0.00 until a
 * collection is recorded; the day a collection or Refund was processed is not its money date; a replayed command writes
 * nothing; a voided collection is not money; the Delivered time alone is not a collection; a revision keeps the
 * placement value. Rows use weeks 0, 3, 6, 12, 15, 18 and 21 (row c's late processing dates land in the unused weeks 9 and 10). The JVM zone is pinned to UTC. Written test-first.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-50-04 what must not move the figures (@cross-35-50, @cross-36-50, @cross-37-50, @cross-38-50, "
        + "@cross-39-50, @cross-41-50, @cross-42-50, @cross-43-50)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportRegressionIT {
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private ReportTestApi reports;
    private RefundTestApi refunds;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private CatalogTestApi.Actor customer;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        reports = stack.reports();
        refunds = stack.refunds();
        collections = stack.collections();
        moderator = stack.moderator();
        admin = stack.admin();
        customer = stack.notifications().customer(false).actor();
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

    // IT-50-04a: a request is not a Refund until it is recorded
    @Test
    @DisplayName("IT-50-04a pending, approved, rejected and withdrawn requests are not refunded money")
    void requestsThatAreNotRecordedAreNotMoney() throws Exception {
        LocalDate mon = week(0);
        LocalDate tue = mon.plusDays(1);
        reports.expect(moderator, mon, mon.plusDays(6), Figures.none());
        var pending = collectedP(mon);
        var approved = collectedP(mon);
        var rejected = collectedP(mon);
        var withdrawn = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));

        refunds.pending(pending, moderator);
        refunds.pending(approved, moderator);
        refunds.approved(moderator, approved.id(), P);
        refunds.pending(rejected, moderator);
        refunds.rejected(moderator, rejected.id(), RefundTestApi.REJECTION);
        reports.collect(withdrawn, "1044.00", dhaka(tue, 14, 0));
        assertThat(state(withdrawn.id())).as("the excess request is open").isEqualTo(RefundTestApi.PENDING);
        var money = new BigDecimal("4160.00");
        reports.expect(moderator, mon, mon.plusDays(6),
                new Figures(4, money, money.add(new BigDecimal("4.00")), BigDecimal.ZERO));
        refunds.voided(moderator, withdrawn.id());
        assertThat(state(withdrawn.id())).as("a void withdraws the excess request").isEqualTo(RefundTestApi.WITHDRAWN);
        // the void alone: exactly the voided amount leaves, the other three stay
        reports.expect(moderator, mon, mon.plusDays(6), new Figures(4, money, new BigDecimal("3120.00"), BigDecimal.ZERO));
        reports.collect(withdrawn, null, dhaka(tue, 14, 0));

        assertThat(List.of(state(pending.id()), state(approved.id()), state(rejected.id())))
                .containsExactly(RefundTestApi.PENDING, RefundTestApi.APPROVED, RefundTestApi.REJECTED);
        assertThat(api.database().single("SELECT count(*) FROM refunds WHERE order_id IN (?::uuid, ?::uuid, ?::uuid, "
                + "?::uuid)", Long.class, pending.id(), approved.id(), rejected.id(), withdrawn.id())).as("no Refund row")
                .isZero();
        for (var actor : List.of(moderator, admin)) {
            reports.expect(actor, mon, mon.plusDays(6), new Figures(4, money, money, BigDecimal.ZERO));
        }
        reports.expect(moderator, mon.plusDays(2), mon.plusDays(6), Figures.none());
    }

    // IT-50-04b: unpaid Orders are placed, not collected
    @Test
    @DisplayName("IT-50-04b Delivered-not-collected, Out, Failed, Returned, Cancelled and rejected Orders are placed "
            + "with collected 0.00")
    void unpaidOrdersAreCountedAsPlacedOnly() throws Exception {
        LocalDate mon = week(3);
        var unpaid = new ArrayList<ManualReviewTestApi.Placed>();
        unpaid.add(reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(mon.plusDays(1), 13, 0)));
        var out = stack.outcomes().outOrder(PLAIN, customer, moderator, stack.assignee());
        var failed = stack.outcomes().failedOrder(PLAIN, customer, moderator, stack.assignee());
        reports.shiftOrderTo(out.id(), dhaka(mon, 11, 0));
        reports.shiftOrderTo(failed.id(), dhaka(mon, 12, 0));
        unpaid.add(out);
        unpaid.add(failed);
        unpaid.add(reports.cancelledAfterDispatchAndReturned(customer, dhaka(mon, 13, 0)));
        unpaid.add(reports.cancelledBeforeDispatch(customer, dhaka(mon, 14, 0)));
        var flagged = stack.cancels().rejected(customer, moderator);
        reports.shiftOrderTo(flagged.id(), dhaka(mon, 15, 0));
        unpaid.add(flagged);
        BigDecimal original = BigDecimal.ZERO;
        for (var order : unpaid) {
            original = original.add(reports.originalTotal(order.id()));
            assertThat(api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid", Long.class,
                    order.id())).as("nothing collected so far").isZero();
        }

        reports.expect(moderator, mon, mon, new Figures(6, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(admin, mon, mon.plusDays(6), new Figures(6, original, BigDecimal.ZERO, BigDecimal.ZERO));

        // positive control: the Delivered Order collected becomes money on the collection day only
        reports.collect(unpaid.getFirst(), null, dhaka(mon.plusDays(1), 14, 0));
        reports.expect(moderator, mon, mon.plusDays(6), new Figures(6, original, new BigDecimal(P), BigDecimal.ZERO));
        reports.expect(moderator, mon, mon, new Figures(6, original, BigDecimal.ZERO, BigDecimal.ZERO));
    }

    // IT-50-04c: the processing day is not the money day
    @Test
    @DisplayName("IT-50-04c a collection processed 31 days late and a Refund processed 21 days late stay on their dates")
    void delayedProcessingDoesNotMoveMoney() throws Exception {
        LocalDate mon = week(6);
        LocalDate tue = mon.plusDays(1);
        LocalDate fri = mon.plusDays(4);
        var order = reports.collectedP(customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        reports.refund(order, P, fri);
        reports.processedAt(order.id(), dhaka(tue, 14, 0).plusSeconds(31L * 24 * 3600),
                dhaka(fri, 12, 0).plusSeconds(21L * 24 * 3600));
        assertThat(api.database().single("SELECT (recorded_at - collected_at) >= interval '30 days' FROM cod_collections "
                + "WHERE order_id = ?::uuid AND voided_at IS NULL", Boolean.class, order.id())).isTrue();

        reports.expect(moderator, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        reports.expect(moderator, fri, fri, Figures.of(0, "0.00", "0.00", P));
        reports.expect(admin, mon, mon.plusDays(6), Figures.of(1, P, P, P));
        LocalDate processedCollection = ReportTestApi.dhakaDate(dhaka(tue, 14, 0).plusSeconds(31L * 24 * 3600));
        LocalDate processedRefund = ReportTestApi.dhakaDate(dhaka(fri, 12, 0).plusSeconds(21L * 24 * 3600));
        reports.expect(moderator, processedCollection, processedCollection, Figures.none());
        reports.expect(moderator, processedRefund, processedRefund, Figures.none());
    }

    // IT-50-04d: a replay counts nothing twice
    @Test
    @DisplayName("IT-50-04d a replayed collection or Refund command is refused and counts nothing twice")
    void aReplayDoesNotCountTwice() throws Exception {
        LocalDate mon = week(12);
        LocalDate tue = mon.plusDays(1);
        LocalDate fri = mon.plusDays(4);
        var order = reports.delivered(P, customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0));
        var collectBody = CodCollectionTestApi.recordBody(stack.review().version(order.id()), P,
                CodCollectionTestApi.minuteText(dhaka(tue, 14, 0)), null);
        assertThat(collections.recordCollection(moderator, order.id(), collectBody).statusCode()).isEqualTo(200);
        assertError(collections.recordCollection(moderator, order.id(), collectBody), 409, "STALE_UPDATE");

        refunds.pending(order, moderator);
        refunds.approved(moderator, order.id(), P);
        var recordBody = RefundTestApi.recordBody(stack.review().version(order.id()), P, fri.toString(),
                RefundTestApi.syntheticRefundReference(), null);
        assertThat(refunds.recordRefund(moderator, order.id(), recordBody).statusCode()).isEqualTo(200);
        assertError(refunds.recordRefund(moderator, order.id(), recordBody), 409, "STALE_UPDATE");

        reports.expect(moderator, mon, mon.plusDays(6), Figures.of(1, P, P, P));
        reports.expect(admin, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        reports.expect(admin, fri, fri, Figures.of(0, "0.00", "0.00", P));
    }

    // IT-50-04e: a voided collection is nothing
    @Test
    @DisplayName("IT-50-04e a voided collection is 0.00 on every day")
    void aVoidedCollectionIsNotMoney() throws Exception {
        LocalDate mon = week(15);
        LocalDate tue = mon.plusDays(1);
        var order = reports.collectedP(customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        reports.expect(moderator, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        refunds.voided(moderator, order.id());
        assertThat(api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid "
                + "AND voided_at IS NOT NULL", Long.class, order.id())).as("the voided row stays").isOne();
        for (int day = 0; day < 7; day++) {
            LocalDate date = mon.plusDays(day);
            reports.expect(moderator, date, date, day == 0 ? Figures.of(1, P, "0.00", "0.00") : Figures.none());
        }
        reports.expect(admin, mon, mon.plusDays(6), Figures.of(1, P, "0.00", "0.00"));
    }

    // IT-50-04f: Delivered alone is not a collection
    @Test
    @DisplayName("IT-50-04f moving the Delivered time to Wednesday leaves the Tuesday collection on Tuesday")
    void theDeliveredTimeIsNotAMoneyDate() throws Exception {
        LocalDate mon = week(18);
        LocalDate tue = mon.plusDays(1);
        LocalDate wed = mon.plusDays(2);
        var order = reports.collectedP(customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        reports.expect(moderator, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        reports.moveDeliveredTo(order.id(), dhaka(wed, 9, 0));
        reports.expect(moderator, tue, tue, Figures.of(0, "0.00", P, "0.00"));
        reports.expect(admin, wed, wed, Figures.none());
        reports.expect(admin, mon, mon, Figures.of(1, P, "0.00", "0.00"));
    }

    // IT-50-04g: a revision keeps the placement value
    @Test
    @DisplayName("IT-50-04g a revised Order is counted at its placement value on the placement day")
    void aRevisionDoesNotRewriteThePlacementValue() throws Exception {
        LocalDate mon = week(21);
        LocalDate tue = mon.plusDays(1);
        var order = reports.revisedCollected(customer, dhaka(mon, 10, 0), dhaka(tue, 13, 0), dhaka(tue, 14, 0));
        BigDecimal original = reports.originalTotal(order.id());
        BigDecimal revised = collections.payable(order.id());
        assertThat(api.database().single("SELECT count(*) FROM order_revisions WHERE order_id = ?::uuid", Long.class,
                order.id())).as("a stored revision").isPositive();
        assertThat(revised).isLessThan(original);
        reports.expect(moderator, mon, mon, new Figures(1, original, BigDecimal.ZERO, BigDecimal.ZERO));
        reports.expect(admin, tue, tue, new Figures(0, BigDecimal.ZERO, revised, BigDecimal.ZERO));
        reports.expect(moderator, mon.plusDays(2), mon.plusDays(6), Figures.none());
    }

    // ---- Fixtures ----

    private ManualReviewTestApi.Placed collectedP(LocalDate monday) throws Exception {
        return reports.collectedP(customer, dhaka(monday, 10, 0), dhaka(monday.plusDays(1), 13, 0),
                dhaka(monday.plusDays(1), 14, 0));
    }

    /** The state of the Order's newest Refund request. */
    private String state(String orderId) throws Exception {
        return refunds.refundRows(orderId).getLast().state();
    }
}
