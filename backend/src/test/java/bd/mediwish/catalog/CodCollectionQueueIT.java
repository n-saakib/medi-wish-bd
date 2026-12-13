package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.ArrayList;
import java.util.List;

import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-03 (K10; OD9) on real PostgreSQL: the Cash to record queue {@code GET /api/staff/orders?collection=DUE}
 * lists Delivered Orders with no active collection, oldest first, 20 a page. A record removes an Order from it, a void
 * returns it; the filter is exclusive with {@code status} and {@code review}, accepts only {@code DUE}, and the queue
 * stays Moderator and Admin only. Position checks use relative order only, since the queue is shared by the schema.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-42-03 Cash to record queue (@cross-34-42)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionQueueIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-42-03: a Membership, order, and the move after record and void
    @Test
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
    }

    // IT-42-03: b Paging
    @Test
    void twentyOneDueOrdersSpanTwoPagesInOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var created = new ArrayList<String>();
        for (int i = 0; i < 21; i++) created.add(collections.deliveredOrder(PLAIN, null, moderator, d1).id());

        var firstPage = pageIds(0);
        assertThat(firstPage).as("at least 21 are due, so the first page is full").hasSize(20);
        var everything = dueIds(moderator);
        assertThat(everything.subList(0, firstPage.size())).isEqualTo(firstPage);
        assertThat(everything).containsAll(created);
        var positions = created.stream().map(everything::indexOf).toList();
        assertThat(positions).as("placement order").isSorted();
        var answer = json(due("?collection=DUE&page=0"));
        assertThat(answer.keySet()).containsExactly("items", "page", "size", "totalItems");
        assertThat(((Number) answer.get("size")).intValue()).isEqualTo(20);
        assertThat(((Number) answer.get("totalItems")).intValue()).isGreaterThanOrEqualTo(21);
    }

    // IT-42-03: c Filter rules
    @Test
    void theFilterTakesOnlyDueAndNothingElse() throws Exception {
        for (String query : List.of("?collection=DUE&status=PLACED", "?collection=DUE&status=DELIVERED",
                "?collection=DUE&review=PENDING", "?collection=DUE&collection=DUE", "?collection=",
                "?collection=PAID", "?collection=due", "?collection=COLLECTED", "?collection=DUE&page=-1", "?collection=DUE&page=01",
                "?collection=DUE&size=20", "?collection=DUE&extra=1")) {
            assertError(due(query), 400, "INVALID_REQUEST");
        }
        StaffOrderIT.queue(due("?collection=DUE")); // positive control: 200 with the queue shape
    }

    // IT-42-03: d Access
    @Test
    void onlyStaffMayReadTheQueue() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false).actor();
        assertError(collections.due(customer, "?collection=DUE"), 403, "ACCESS_DENIED");
        assertError(collections.due(d1.session(), "?collection=DUE"), 403, "ACCESS_DENIED");
        assertError(collections.due(null, "?collection=DUE"), 401, "AUTHENTICATION_REQUIRED");
        StaffOrderIT.queue(collections.due(moderator, "?collection=DUE")); // positive control: 200 for a Moderator
    }

    // IT-42-03: e Items keep the queue shape
    @Test
    void itemsKeepTheQueueKeySet() throws Exception {
        var d1 = dispatch.deliveryPerson();
        collections.deliveredOrder(PLAIN, null, moderator, d1);
        var answer = StaffOrderIT.queue(due("?collection=DUE"));
        assertThat(items(answer, "items")).isNotEmpty().allSatisfy(item ->
                assertThat(item).containsEntry("status", "DELIVERED").containsEntry("paymentMethod", "COD"));
    }

    private java.net.http.HttpResponse<String> due(String query) throws Exception {
        return collections.due(moderator, query);
    }

    private List<String> pageIds(int page) throws Exception {
        return items(StaffOrderIT.queue(due("?collection=DUE&page=" + page)), "items").stream()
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
}
