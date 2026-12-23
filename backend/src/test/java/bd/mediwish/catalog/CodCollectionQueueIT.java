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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-03 (K10; OD9) and IT-42-09 (AC6; no SLA) on real PostgreSQL: the Cash to record queue
 * {@code GET /api/staff/orders?collection=DUE} lists Delivered Orders with no active collection, oldest first, 20 a
 * page; a record removes an Order from it and a void returns it. Whole-request prepared-statement counts: a page of one
 * item costs as a page of 20, and the staff detail costs the same for no, one and three collection entries.
 */
@Tag("integration")
@DisplayName("IT-42-03 Cash to record queue and IT-42-09 statement counts (@cross-34-42)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class CodCollectionQueueIT {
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

    // IT-42-03 b, IT-42-09: paging and its cost. First: the queue of one item needs a schema with one Delivered Order.
    @Test
    @Order(1)
    @Tag("contract")
    @Tag("performance")
    void twentyOneDueOrdersSpanTwoPagesInOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        collections.deliveredOrder(PLAIN, null, moderator, d1);
        assertThat(pageIds(0)).hasSize(1);
        statements("warm-up", () -> collections.due(moderator, "?collection=DUE"));
        long one = statements("Cash to record of 1", () -> collections.due(moderator, "?collection=DUE"));

        for (int i = 0; i < 20; i++) collections.deliveredOrder(PLAIN, null, moderator, d1);
        var sorted = api.database().query("SELECT o.id::text FROM orders o WHERE o.status = 'DELIVERED' AND NOT EXISTS "
                + "(SELECT 1 FROM cod_collections c WHERE c.order_id = o.id AND c.voided_at IS NULL) "
                + "ORDER BY o.placed_at, o.id", row -> row.getString(1));
        assertThat(sorted).hasSize(21);
        var answer = StaffOrderIT.queue(collections.due(moderator, "?collection=DUE&page=0"));
        assertThat(((Number) answer.get("size")).intValue()).isEqualTo(20);
        assertThat(((Number) answer.get("totalItems")).intValue()).isEqualTo(21);
        assertThat(pageIds(0)).as("placement order").containsExactlyElementsOf(sorted.subList(0, 20));
        assertThat(pageIds(1)).containsExactlyElementsOf(sorted.subList(20, 21));
        assertThat(statements("Cash to record of 21 (page 0)", () -> collections.due(moderator, "?collection=DUE")))
                .as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(statements("Cash to record of 21 (page 1)",
                () -> collections.due(moderator, "?collection=DUE&page=1"))).isEqualTo(one);
    }

    // IT-42-03 a, c, e: membership, order, the move after record and void, item shape and filter
    @Test
    @Tag("contract")
    void theQueueHoldsDeliveredOrdersWithoutAnActiveCollectionOldestFirst() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String p1 = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        String p2 = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        String p3 = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        String p4 = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var returned = outcomes.failedOrder(PLAIN, null, moderator, d1);
        assertThat(outcomes.returned(moderator, returned.id(), review.version(returned.id())).statusCode())
                .isEqualTo(200);
        String p5 = returned.id();

        var due = dueIds(moderator);
        assertThat(due).contains(p1, p2).doesNotContain(p3, p4, p5);
        assertThat(due.indexOf(p1)).as("oldest first").isLessThan(due.indexOf(p2));
        assertThat(dueIds(admin)).as("Admin sees the same queue").isEqualTo(due);

        collections.recorded(moderator, p1, null, null);
        assertThat(dueIds(moderator)).doesNotContain(p1).contains(p2);

        assertThat(collections.voidCollection(admin, p1, review.version(p1), REASON).statusCode()).isEqualTo(200);
        var back = dueIds(moderator);
        assertThat(back).as("a void returns it to the queue").contains(p1, p2);
        assertThat(back.indexOf(p1)).as("at its place by placement time").isLessThan(back.indexOf(p2));
        assertThat(collections.activeRows(p3)).hasSize(1);

        // StaffOrderIT.queue checks the exact answer and item keys.
        assertThat(items(StaffOrderIT.queue(collections.due(moderator, "?collection=DUE")), "items")).isNotEmpty()
                .allSatisfy(item -> assertThat(item).containsEntry("status", DELIVERED)
                        .containsEntry("paymentMethod", "COD"));
        assertError(collections.due(moderator, "?collection=DUE&status=PLACED"), 400, "INVALID_REQUEST");
    }

    // IT-42-09: the staff detail
    @Test
    @Tag("performance")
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

    private List<String> pageIds(int page) throws Exception {
        return items(StaffOrderIT.queue(collections.due(moderator, "?collection=DUE&page=" + page)), "items").stream()
                .map(item -> (String) item.get("id")).toList();
    }

    /** Every Order id of the queue, in queue order, across all pages. */
    private List<String> dueIds(CatalogTestApi.Actor actor) throws Exception {
        var ids = new ArrayList<String>();
        for (int page = 0; ; page++) {
            var answer = StaffOrderIT.queue(collections.due(actor, "?collection=DUE&page=" + page));
            items(answer, "items").forEach(item -> ids.add((String) item.get("id")));
            if ((page + 1) * 20 >= ((Number) answer.get("totalItems")).intValue()) return ids;
        }
    }

    /** Statements prepared while one request is answered {@code 200}, or {@code 404} for the unknown Order. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        var response = request.call();
        assertThat(response.statusCode()).as(label).isEqualTo(label.contains("not found") ? 404 : 200);
        return statistics.getPrepareStatementCount();
    }
}
