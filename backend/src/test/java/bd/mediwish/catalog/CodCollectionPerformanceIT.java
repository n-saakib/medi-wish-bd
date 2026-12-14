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

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-09 (AC6; no SLA): whole-request prepared-statement counts, as {@code StaffOrderPerformanceIT} and
 * {@code DeliveryOutcomePerformanceIT}. The staff detail costs the same for an uncollected Order, one with an active
 * collection and one with three collection entries, and exactly one statement more than Ticket 41 (the collections
 * read, which a missing Order skips with the lines, history, reviews and assignments reads); the
 * {@code collection=DUE} queue costs the same for a page of one item and a page of 20.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-42-09 collection statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class CodCollectionPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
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

    // IT-42-09 (first: the queue of one item needs a schema with one Delivered Order)
    @Test
    @Order(1)
    void theDueQueueCostsTheSameForOneItemAndTwentyItems() throws Exception {
        var d1 = dispatch.deliveryPerson();
        collections.deliveredOrder(PLAIN, null, moderator, d1);
        assertThat(items(StaffOrderIT.queue(collections.due(moderator, "?collection=DUE")), "items")).hasSize(1);
        statements("warm-up", () -> collections.due(moderator, "?collection=DUE"));
        long one = statements("Cash to record of 1", () -> collections.due(moderator, "?collection=DUE"));

        for (int i = 1; i < 25; i++) collections.deliveredOrder(PLAIN, null, moderator, d1);
        assertThat(items(StaffOrderIT.queue(collections.due(moderator, "?collection=DUE")), "items")).hasSize(20);
        long twenty = statements("Cash to record of 25 (page 0)", () -> collections.due(moderator, "?collection=DUE"));
        long second = statements("Cash to record of 25 (page 1)",
                () -> collections.due(moderator, "?collection=DUE&page=1"));
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(second).isEqualTo(one);
    }

    // IT-42-09: the staff detail
    @Test
    @Order(2)
    void theStaffDetailCostsOneStatementMoreAndTheSameForAnyNumberOfEntries() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        statements("warm-up", () -> checkout.staffDetail(moderator, id));
        long uncollected = statements("detail, not collected", () -> checkout.staffDetail(moderator, id));

        collections.recorded(moderator, id, null, null);
        long collected = statements("detail, one entry", () -> checkout.staffDetail(moderator, id));

        BigDecimal other = collections.payable(id).add(new BigDecimal("4.00"));
        for (int i = 0; i < 2; i++) {
            assertThat(collections.voidCollection(admin, id, review.version(id), REASON).statusCode()).isEqualTo(200);
            collections.recorded(moderator, id, other, NOTE);
        }
        assertThat(CodCollectionTestApi.entries(collections.detail(moderator, id))).hasSize(3);
        long three = statements("detail, three entries", () -> checkout.staffDetail(moderator, id));

        assertThat(collected).as("one entry costs as none").isEqualTo(uncollected);
        assertThat(three).as("three entries cost as one").isEqualTo(uncollected);
        String unknown = UUID.randomUUID().toString();
        long missing = statements("detail not found", () -> checkout.staffDetail(moderator, unknown));
        // Exact, not a range: StaffOrderPerformanceIT pins detailOne - 4 through Ticket 41, and plan K18/W17 move that
        // pin to detailOne - 5 because Ticket 42 adds exactly one collections read, which a missing Order skips too;
        // Ticket 39 moves it to - 7 with its REVISIONS and REVISION_CHANGES reads, also skipped; Ticket 35 adds exactly
        // one refund requests read (W21), so detailOne - 8.
        assertThat(missing).as("not found skips the lines, history, reviews, assignments, collections, revisions and "
                + "refunds reads").isEqualTo(uncollected - 8);
    }

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        boolean notFound = label.contains("not found");
        assertThat(response.statusCode()).as(label).isEqualTo(notFound ? 404 : 200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 42 IT-42-09 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
