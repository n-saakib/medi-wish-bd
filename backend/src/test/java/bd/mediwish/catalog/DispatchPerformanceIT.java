package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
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

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.Map;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-09 and Ticket 40 IT-40-07 (V2, AC6; no SLA): whole-request prepared-statement counts, as
 * {@code StaffOrderPerformanceIT} (they include the per-request authentication reads). An approve costs its detail
 * plus 4 statements (lock, review inputs, version bump, review row) and a reject its detail plus 6 (lock, review
 * inputs, cancel, review row, status change, outbox), for 1 or 50 lines and whatever reviews other Orders have; a
 * refused command stops after the lock or the review inputs. A Review-queue page costs the same for 1 and 20 items
 * and skips the page query past the end; a detail costs the same for 1 and 50 lines. {@code ready},
 * {@code assignment} and pickup cost the same for 1 and 50 lines and whatever other Orders hold; the staff detail of
 * an assigned Order costs as that of an unassigned one.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class DispatchPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor customer;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        moderator = api.actor("MODERATOR");
        customer = api.actor("CUSTOMER");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-37-09 (first: the Review queue of one item needs a schema with one flagged Order)
    @Test
    @Order(1)
    @DisplayName("IT-37-09 review statement counts")
    void reviewCommandsQueueAndDetailCostAFixedNumberOfStatements() throws Exception {
        var one = review.flagged(customer);
        assertThat(queue(checkout.staffQueue(moderator, REVIEW_QUEUE)).get("totalItems")).isEqualTo(1);
        statements("warm-up", 200, () -> checkout.staffQueue(moderator, REVIEW_QUEUE));
        long queueOne = statements("Review queue of 1", 200, () -> checkout.staffQueue(moderator, REVIEW_QUEUE));

        var lines = new ArrayList<Map<String, Object>>();
        lines.add(line(review.flaggedProduct().get("id"), 1));
        for (int i = 1; i < MAX_LINES; i++) lines.add(line(checkout.product("3.00"), 1));
        @SuppressWarnings("unchecked")
        var fifty = review.place(customer, lines.toArray(new Map[0]));
        var others = new ArrayList<ManualReviewTestApi.Placed>();
        for (int i = 2; i < 25; i++) others.add(review.flagged(customer));
        review.plain(customer);
        assertThat(items(queue(checkout.staffQueue(moderator, REVIEW_QUEUE)), "items")).hasSize(20);
        long queueTwenty = statements("Review queue of 25 (page 0)", 200,
                () -> checkout.staffQueue(moderator, REVIEW_QUEUE));
        long queueLast = statements("Review queue page 1", 200,
                () -> checkout.staffQueue(moderator, REVIEW_QUEUE + "&page=1"));
        long queuePast = statements("Review queue past the end", 200,
                () -> checkout.staffQueue(moderator, REVIEW_QUEUE + "&page=9"));
        assertThat(queueTwenty).as("a page of 20 costs as a page of 1").isEqualTo(queueOne);
        assertThat(queueLast).isEqualTo(queueOne);
        assertThat(queuePast).as("past the end skips the page query").isEqualTo(queueOne - 1);

        long detailOne = statements("detail of 1 line", 200, () -> checkout.staffDetail(moderator, one.id()));
        long detailFifty = statements("detail of 50 lines", 200, () -> checkout.staffDetail(moderator, fifty.id()));
        assertThat(items(review.detail(moderator, fifty.id()), "lines")).hasSize(MAX_LINES);
        assertThat(detailFifty).as("fifty lines cost as one").isEqualTo(detailOne);

        // Reviews on other Orders do not change a command's cost.
        long approveOne = statements("approve, 1 line", 200, () -> review.approve(moderator, one.id(), 0));
        long approveFifty = statements("approve, 50 lines", 200, () -> review.approve(moderator, fifty.id(), 0));
        long rejectAccount = statements("reject, account", 200, () -> review.reject(moderator, others.get(0).id(), 0,
                "Synthetic reason"));
        var guest = review.mixed(null);
        long rejectGuest = statements("reject, guest", 200, () -> review.reject(moderator, guest.id(), 0,
                "Synthetic reason"));
        assertThat(approveOne).as("lock, review inputs, version, review row, then the detail")
                .isEqualTo(detailOne + 4);
        assertThat(approveFifty).isEqualTo(approveOne);
        assertThat(rejectAccount).as("lock, review inputs, cancel, review row, status change, outbox, then the detail")
                .isEqualTo(detailOne + 6);
        assertThat(rejectGuest).as("the outbox row is written for a guest too").isEqualTo(rejectAccount);

        long staleVersion = statements("approve refused (stale version)", 409,
                () -> review.approve(moderator, others.get(1).id(), 7));
        long staleState = statements("approve refused (already approved)", 409,
                () -> review.approve(moderator, one.id(), 1));
        long missing = statements("approve refused (not found)", 404,
                () -> review.approve(moderator, java.util.UUID.randomUUID(), 0));
        assertThat(staleState).as("the refusal reads the review inputs, writes nothing").isEqualTo(staleVersion + 1);
        assertThat(missing).isEqualTo(staleVersion);
        assertThat(staleState).isLessThan(approveOne);
        System.out.printf("Ticket 37 IT-37-09 queue %d, detail %d, approve %d, reject %d statements%n", queueOne,
                detailOne, approveOne, rejectAccount);
    }

    // IT-40-07: commands and the detail
    @Test
    @Order(2)
    @DisplayName("IT-40-07 dispatch statement counts")
    void commandsAndTheDetailCostAFixedNumberOfStatements() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String one = dispatch.confirmed(PLAIN, null, moderator).id();
        var lines = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < MAX_LINES; i++) lines.add(line(checkout.product("3.00"), 1));
        @SuppressWarnings("unchecked")
        var fiftyOrder = review.place(null, lines.toArray(new Map[0]));
        String fifty = fiftyOrder.id();
        assertThat(checkout.staffConfirm(moderator, fifty, Map.of("version", review.version(fifty))).statusCode())
                .isEqualTo(200);

        long detailUnassigned = statements("detail, unassigned", 200, () -> checkout.staffDetail(moderator, one));
        long readyOne = statements("ready, 1 line", 200, () -> dispatch.ready(moderator, one, review.version(one),
                d1.id()));
        long readyFifty = statements("ready, 50 lines", 200, () -> dispatch.ready(moderator, fifty,
                review.version(fifty), d1.id()));
        for (int i = 0; i < 3; i++) dispatch.readyOrder(PLAIN, null, moderator, d2);      // other Orders' rows
        long assignOne = statements("assignment, 1 line", 200, () -> dispatch.assignment(moderator, one,
                review.version(one), d2.id()));
        long assignFifty = statements("assignment, 50 lines", 200, () -> dispatch.assignment(moderator, fifty,
                review.version(fifty), d2.id()));
        long detailAssigned = statements("detail, two assignments", 200, () -> checkout.staffDetail(moderator, one));
        long pickupOne = statements("pickup, 1 line", 200, () -> dispatch.pickup(d2.session(), one,
                review.version(one)));
        long pickupFifty = statements("pickup, 50 lines", 200, () -> dispatch.pickup(d2.session(), fifty,
                review.version(fifty)));

        assertThat(readyFifty).as("ready: fifty lines cost as one").isEqualTo(readyOne);
        assertThat(assignFifty).as("assignment: fifty lines cost as one").isEqualTo(assignOne);
        assertThat(pickupFifty).as("pickup: fifty lines cost as one").isEqualTo(pickupOne);
        assertThat(detailAssigned).as("assignments are one read whatever their number").isEqualTo(detailUnassigned);
        System.out.printf("Ticket 40 IT-40-07 ready %d, assignment %d, pickup %d, detail %d statements%n", readyOne,
                assignOne, pickupOne, detailAssigned);
    }

    /** Statements prepared while one request is answered with {@code status}. */
    private long statements(String label, int status, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        var response = request.call();
        assertThat(response.statusCode()).as(label).isEqualTo(status);
        return statistics.getPrepareStatementCount();
    }
}
