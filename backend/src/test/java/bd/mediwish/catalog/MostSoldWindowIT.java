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
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.W_END;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-12 (D3, OQ1: the window is anchored on the Order's placed time) on real PostgreSQL 18: the edges of
 * {@code [D-30 00:00, D 00:00)} Dhaka, the proof that Delivered and collection times are not the anchor, the Orders
 * that qualify only at a later run, the run day being outside the window and inside it the next day, and the recorded
 * consequence for an Order placed at the first window instant and delivered after the last run that holds it. Every
 * row has its own Product and is read through its stored units, since the lists cut at ten. Every time is measured from
 * {@code T0}, never the real clock. One schema, a fixed method order, the window-moving method last. Written test-first.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("E2E-49-12 the window is anchored on the placed time (D3, OQ1)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldWindowIT {
    private static final Duration DAY = Duration.ofDays(1);

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    // rows that later methods return to
    private String lateDelivered;
    private String lastEdge;
    private String firstEdge;
    private String runDay;
    private String outAtFirstInstant;
    private ManualReviewTestApi.Placed outAtFirstInstantOrder;

    @BeforeAll
    void start() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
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

    /** A paid Order of {@code quantity} of a fresh Product placed at {@code placed} (Delivered +1 h, collected +2 h). */
    private String paidAt(Instant placed, int quantity) throws Exception {
        String product = most.plain();
        most.paid(customer, placed, item(product, quantity));
        return product;
    }

    @Test
    @Order(1)
    @DisplayName("E2E-49-12a the first window instant is in, one millisecond earlier is out; D-1 23:59:59.999 is in, D 00:00 is out")
    void theEdgesOfThePlacedWindow() throws Exception {
        firstEdge = paidAt(W_START, 2);
        String before = paidAt(W_START.minusMillis(1), 3);
        lastEdge = paidAt(W_END.minusMillis(1), 4);
        runDay = paidAt(W_END, 5);

        most.runAt(at(1));

        assertThat(most.stored(firstEdge)).as("placed at D-30 00:00").isEqualTo(2);
        assertThat(most.stored(before)).as("placed 1 ms before").isZero();
        assertThat(most.stored(lastEdge)).as("placed at D-1 23:59:59.999").isEqualTo(4);
        assertThat(most.stored(runDay)).as("placed at D 00:00 (the run day is outside)").isZero();
    }

    @Test
    @Order(2)
    @DisplayName("E2E-49-12b the Delivered and collection times are not the anchor")
    void deliveredAndCollectedTimesAreNotTheAnchor() throws Exception {
        String insideDeliveredButPlacedBefore = most.plain();
        most.paid(customer, T0.minus(Duration.ofDays(40)), T0.minus(Duration.ofDays(10)), T0.minus(Duration.ofDays(9)),
                item(insideDeliveredButPlacedBefore, 6));
        String justBefore = most.plain();
        most.paid(customer, T0.minus(Duration.ofDays(31)), T0.minus(Duration.ofDays(3)), T0.minus(Duration.ofDays(2)),
                item(justBefore, 7));
        lateDelivered = most.plain();
        most.paid(customer, T0.minus(Duration.ofDays(5)), T0.minus(Duration.ofHours(1)), T0.minus(Duration.ofMinutes(30)),
                item(lateDelivered, 8));

        most.runAt(at(2));

        assertThat(most.stored(insideDeliveredButPlacedBefore)).as("placed T0-40d, Delivered inside").isZero();
        assertThat(most.stored(justBefore)).as("placed T0-31d").isZero();
        assertThat(most.stored(lateDelivered)).as("placed inside, Delivered after W_end, day D").isEqualTo(8);
    }

    @Test
    @Order(3)
    @DisplayName("E2E-49-12c an Order Out for delivery counts 0 and counts at the run after it is Delivered and paid")
    void anOutOrderCountsOnceItIsDeliveredAndPaid() throws Exception {
        String product = most.plain();
        var order = most.outAt(customer, T0.minus(Duration.ofDays(6)), item(product, 9));

        most.runAt(at(3));
        assertThat(most.stored(product)).as("Out for delivery").isZero();

        most.deliver(order);
        stack.reports().moveDeliveredTo(order.id(), T0.minus(Duration.ofHours(1)));
        most.collect(order, T0.minus(Duration.ofMinutes(30)));
        most.runAt(at(4));
        assertThat(most.stored(product)).as("Delivered and paid").isEqualTo(9);
    }

    @Test
    @Order(4)
    @DisplayName("E2E-49-12d a Delivered unpaid Order counts 0 and counts at the run after its collection is recorded")
    void aDeliveredUnpaidOrderCountsOnceItIsPaid() throws Exception {
        String product = most.plain();
        var order = most.delivered(customer, item(product, 10));
        most.moveTo(order, T0.minus(Duration.ofDays(8)), T0.minus(Duration.ofDays(5)));

        most.runAt(at(5));
        assertThat(most.stored(product)).as("Delivered, unpaid").isZero();

        most.collect(order, T0.minus(Duration.ofDays(4)));
        most.runAt(at(6));
        assertThat(most.stored(product)).as("Delivered and paid").isEqualTo(10);
    }

    @Test
    @Order(5)
    @DisplayName("E2E-49-12e a day later the oldest placed Order leaves and the run day's Orders are inside; the recorded consequence")
    void aDayLaterTheWindowMovesWithThePlacedTime() throws Exception {
        // the recorded consequence: placed at D-30 00:00, Out at every run that holds it, Delivered only afterwards
        outAtFirstInstant = most.plain();
        outAtFirstInstantOrder = most.outAt(customer, W_START, item(outAtFirstInstant, 11));
        most.runAt(at(7));
        assertThat(most.stored(outAtFirstInstant)).as("Out for delivery at the last run that holds it").isZero();
        most.deliver(outAtFirstInstantOrder);
        stack.reports().moveDeliveredTo(outAtFirstInstantOrder.id(), T0.minus(Duration.ofHours(1)));
        most.collect(outAtFirstInstantOrder, T0.minus(Duration.ofMinutes(30)));

        most.runAt(T0.plus(DAY));

        assertThat(most.runRow().windowStart()).isEqualTo(Instant.parse("2026-11-13T18:00:00Z"));
        assertThat(most.stored(lateDelivered)).as("placed T0-5d, Delivered after W_end: still counts").isEqualTo(8);
        assertThat(most.stored(firstEdge)).as("placed at the old first instant: leaves").isZero();
        assertThat(most.stored(runDay)).as("placed at D 00:00: inside the next day").isEqualTo(5);
        assertThat(most.stored(lastEdge)).as("placed at D-1 23:59:59.999: still counts").isEqualTo(4);
        assertThat(most.stored(outAtFirstInstant)).as("placed at D-30 00:00, delivered after its last window: never counts")
                .isZero();
    }
}
