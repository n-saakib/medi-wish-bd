package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * The delivery projection {@code GET /api/delivery/orders} (Tickets 40, 41 and 43) on real PostgreSQL. A
 * DeliveryPerson lists only their own Ready and Out Orders with exactly the delivery keys, {@code cashToCollect} the
 * Order total and a pending review shown only as {@code pickupAllowed: false}; failed, delivered and returned Orders
 * leave the lists; a retried Order carries {@code previousAttempt} with its latest failed attempt; 20 per page, oldest
 * first, at the same statement count for one item and a full page; other DeliveryPeople, Moderators and Admins see
 * none; an ineligible caller lists nothing and gets {@code 404} until restored; {@code cancellationRequested} is true
 * only at Out with a Cancellation Request.
 */
@Tag("integration")
@DisplayName("IT-40-03 delivery projection (@cross-40-41)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOrderViewIT {
    private static final String LATER_NOTE = "Second attempt: customer asked for evening.";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationRequestTestApi requests;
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
        requests = new CancellationRequestTestApi(new CancellationTestApi(outcomes));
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

    // IT-40-03: membership, projection, other callers
    @Test
    @Tag("contract")
    void theCallerSeesOnlyTheirOwnOrdersWithExactlyTheDeliveryKeys() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true).actor();
        String p = dispatch.readyOrder(PLAIN, customer, moderator, d1).id();
        String p2 = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        dispatch.pickedUp(d1, p2);
        String f = dispatch.readyOrder(FLAGGED, null, moderator, d1).id();
        dispatch.confirmed(PLAIN, null, moderator);                          // confirmed, never ready: not listed

        assertThat(dispatch.listed(d1.session(), READY)).containsExactly(p, f);
        assertThat(dispatch.listed(d1.session(), OUT)).containsExactly(p2);
        for (String id : List.of(p, p2, f)) {
            var item = dispatch.item(d1.session(), id.equals(p2) ? OUT : READY, id);
            var row = api.database().query("SELECT tracking_number, recipient_name, mobile, address_line, city, "
                    + "original_total::text, version FROM orders WHERE id = ?::uuid", r -> List.of(r.getString(1),
                    r.getString(2), r.getString(3), r.getString(4), r.getString(5), r.getString(6),
                    String.valueOf(r.getLong(7))), id).getFirst();
            assertThat(List.of(item.get("trackingNumber"), item.get("recipientName"), item.get("mobile"),
                    item.get("addressLine"), item.get("city"), item.get("cashToCollect"),
                    String.valueOf(item.get("version")))).as("D14 values").isEqualTo(row);
            var lines = api.database().query("SELECT name, sale_unit, quantity FROM order_lines WHERE order_id = "
                    + "?::uuid ORDER BY line_number", r -> List.<Object>of(r.getString(1), r.getString(2), r.getInt(3)), id);
            assertThat(items(item, "lines")).extracting(line -> List.of(line.get("name"), line.get("saleUnit"),
                    line.get("quantity"))).isEqualTo(lines);
        }
        assertThat(dispatch.item(d1.session(), READY, p)).containsEntry("pickupAllowed", true);
        assertThat(dispatch.item(d1.session(), READY, f)).containsEntry("pickupAllowed", false);

        for (var other : List.of(d2.session(), moderator, admin)) {
            for (String status : List.of(READY, OUT)) {
                var body = deliveryPage(dispatch.deliveryOrders(other, "?status=" + status));
                if (other != d2.session()) {
                    assertThat(items(body, "items")).as("Moderator and Admin are never assigned").isEmpty();
                    assertThat(body.get("totalItems")).isEqualTo(0);
                }
                assertThat(items(body, "items")).extracting(item -> item.get("id")).doesNotContain(p, p2, f);
            }
        }
    }

    // IT-41-03: membership and previousAttempt (OD8, OD9)
    @Test
    @Tag("contract")
    void outcomesLeaveTheListsAndARetriedOrderCarriesItsLatestAttempt() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String p = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        String p2 = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        String p3 = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), p3, review.version(p3)));
        String p4 = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        StaffOrderIT.detail(outcomes.returned(moderator, p4, review.version(p4)));
        String p5 = dispatch.readyOrder(PLAIN, null, moderator, d1).id();

        assertThat(dispatch.listed(d1.session(), OUT)).containsExactly(p);
        assertThat(dispatch.listed(d1.session(), READY)).containsExactly(p5);
        assertThat(DeliveryOutcomeTestApi.expectOutcomeItem(dispatch.item(d1.session(), OUT, p)))
                .containsEntry("previousAttempt", null);
        assertThat(dispatch.item(d1.session(), READY, p5)).containsEntry("previousAttempt", null);

        // P fails twice around a retry: the card shows the latest failure only.
        outcomes.markFailed(d1, p, NOTE);
        outcomes.retried(moderator, p, d1);
        outcomes.markFailed(d1, p, LATER_NOTE);
        outcomes.retried(moderator, p, d1);
        var item = DeliveryOutcomeTestApi.expectOutcomeItem(dispatch.item(d1.session(), OUT, p));
        var latest = outcomes.statusEvents(p).stream().filter(event -> event.note() != null).toList().getLast();
        assertThat(object(item.get("previousAttempt"))).containsEntry("note", LATER_NOTE);
        assertThat(Instant.parse((String) object(item.get("previousAttempt")).get("at"))).isEqualTo(latest.at());

        // P2 retried: listed again with its note.
        outcomes.retried(moderator, p2, d1);
        assertThat(object(dispatch.item(d1.session(), OUT, p2).get("previousAttempt"))).containsEntry("note", NOTE);
        assertThat(dispatch.listed(d1.session(), OUT)).containsExactlyInAnyOrder(p, p2);

        for (var other : List.of(d2.session(), moderator, admin)) {
            for (String status : List.of(READY, OUT)) {
                assertThat(dispatch.listed(other, status)).doesNotContain(p, p2, p3, p4, p5);
            }
        }
        assertThat(items(deliveryPage(dispatch.deliveryOrders(moderator, "?status=" + OUT)), "items")).isEmpty();
    }

    // IT-40-03, IT-41-07: paging, order and statement count (and one refused query over HTTP)
    @Test
    @Tag("contract")
    @Tag("performance")
    void twentyPerPageOldestFirst() throws Exception {
        var single = dispatch.deliveryPerson();
        var busy = dispatch.deliveryPerson();
        outcomes.outOrder(PLAIN, null, moderator, single);
        var ids = new ArrayList<String>();
        for (int i = 0; i < 21; i++) {
            String id = outcomes.failedOrder(PLAIN, null, moderator, busy).id();
            outcomes.retried(moderator, id, busy);
            ids.add(id);
        }
        var expected = api.database().query("SELECT id::text FROM orders WHERE id::text = ANY(string_to_array(?, ',')) "
                + "ORDER BY placed_at ASC, id ASC", r -> r.getString(1), String.join(",", ids));

        String query = "?status=" + OUT;
        var first = deliveryPage(dispatch.deliveryOrders(busy.session(), query));
        var second = deliveryPage(dispatch.deliveryOrders(busy.session(), query + "&page=1"));
        var past = deliveryPage(dispatch.deliveryOrders(busy.session(), query + "&page=5"));
        assertThat(first).containsEntry("page", 0).containsEntry("size", 20).containsEntry("totalItems", 21);
        assertThat(second).containsEntry("page", 1).containsEntry("totalItems", 21);
        assertThat(items(first, "items")).hasSize(20);
        assertThat(items(second, "items")).hasSize(1);
        assertThat(items(past, "items")).isEmpty();
        var listed = new ArrayList<Object>();
        items(first, "items").forEach(item -> listed.add(item.get("id")));
        items(second, "items").forEach(item -> listed.add(item.get("id")));
        assertThat(listed).isEqualTo(expected);
        for (var page : List.of(first, second)) {
            assertThat(items(page, "items")).allSatisfy(item -> assertThat(object(item.get("previousAttempt")))
                    .containsEntry("note", NOTE));
        }
        assertThat(items(deliveryPage(dispatch.deliveryOrders(single.session(), query)), "items")).singleElement()
                .satisfies(item -> assertThat(item).containsEntry("previousAttempt", null));

        long one = statements(() -> dispatch.deliveryOrders(single.session(), query));
        long full = statements(() -> dispatch.deliveryOrders(busy.session(), query));
        assertThat(full).as("a full page of retried items costs as a page of 1").isEqualTo(one);

        assertError(dispatch.deliveryOrders(busy.session(), "?status=DELIVERED"), 400, "INVALID_REQUEST");
    }

    // IT-40-03, IT-41-03: ineligible caller (D6, K6, K11)
    @Test
    @Tag("contract")
    void anIneligibleCallerSeesNothingUntilRestored() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        assertThat(dispatch.listed(d1.session(), READY)).containsExactly(ready);
        assertThat(dispatch.listed(d1.session(), OUT)).containsExactly(out);
        var readyBefore = dispatch.written(ready);
        var outBefore = outcomes.written(out);

        dispatch.changeRole(admin, d1.id(), "MODERATOR");
        var promoted = dispatch.signIn(d1);
        refusedToIneligible(promoted, ready, out);
        assertThat(dispatch.written(ready)).isEqualTo(readyBefore);
        assertThat(outcomes.written(out)).isEqualTo(outBefore);

        dispatch.changeRole(admin, d1.id(), "DELIVERY_PERSON");
        var restored = dispatch.signIn(d1);
        assertThat(dispatch.listed(restored, READY)).containsExactly(ready);
        assertThat(dispatch.listed(restored, OUT)).containsExactly(out);
        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        refusedToIneligible(restored, ready, out);
        assertThat(dispatch.written(ready)).as("nothing written").isEqualTo(readyBefore);
        assertThat(outcomes.written(out)).as("nothing written").isEqualTo(outBefore);

        dispatch.accountState(d1.id(), "ACTIVE");
        assertThat(dispatch.listed(restored, READY)).as("positive control").containsExactly(ready);
        assertThat(dispatch.listed(restored, OUT)).as("positive control").containsExactly(out);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(restored, out, review.version(out)));
    }

    // IT-43-10: the flag in list items and outcome answers, and a staff Returned (K11, D11; @cross-41-43)
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-43-10 cancellationRequested is true only at Out with a request (@cross-41-43)")
    void theListItemsCarryTheCancellationFlagOnlyAtOutWithARequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(PLAIN, null, moderator, d1);
        String plain = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var asked = outcomes.outOrder(PLAIN, null, moderator, d1);
        var failingOrder = outcomes.outOrder(PLAIN, null, moderator, d1);
        var deliveringOrder = outcomes.outOrder(PLAIN, null, moderator, d1);
        String failing = failingOrder.id();
        String delivering = deliveringOrder.id();

        String readyId = ready.order().id();
        assertThat(dispatch.item(d1.session(), READY, readyId)).containsEntry("cancellationRequested", false);
        for (String id : List.of(plain, asked.id(), failing, delivering)) {
            assertThat(dispatch.item(d1.session(), OUT, id)).as("no request yet").containsEntry(
                    "cancellationRequested", false);
        }

        requests.requestedOrder(moderator, asked, CancellationRequestTestApi.CUSTOMER_REQUEST);
        requests.requestedOrder(moderator, failingOrder, CancellationRequestTestApi.STORE_CAUSED);
        requests.requestedOrder(moderator, deliveringOrder, CancellationRequestTestApi.CUSTOMER_REQUEST);
        assertThat(dispatch.item(d1.session(), OUT, asked.id())).containsEntry("cancellationRequested", true);
        assertThat(dispatch.item(d1.session(), OUT, plain)).containsEntry("cancellationRequested", false);
        assertThat(dispatch.item(d1.session(), READY, readyId)).containsEntry("cancellationRequested", false);
        assertThat(DispatchTestApi.keys(deliveryPage(dispatch.deliveryOrders(d1.session(), "?status=" + OUT))))
                .doesNotContainAnyElementsOf(CancellationRequestTestApi.NON_STAFF_FORBIDDEN_KEYS);

        // The pickup answer, and the Failed and Delivered answers of an Order that has a request, carry false.
        assertThat(DispatchTestApi.deliveryItem(dispatch.pickup(d1.session(), readyId, ready.version())))
                .containsEntry("cancellationRequested", false);
        assertThat(DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), failing, review.version(failing),
                NOTE))).containsEntry("cancellationRequested", false);
        assertThat(DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivering,
                review.version(delivering)))).containsEntry("cancellationRequested", false);
        assertThat(dispatch.listed(d1.session(), OUT)).as("only the Out Orders remain").containsExactlyInAnyOrder(
                plain, asked.id(), readyId);

        // Staff take the requested Out Order back: it leaves the list and the assignee can no longer deliver it.
        long stale = review.version(asked.id());
        StaffOrderIT.detail(outcomes.returned(moderator, asked.id(), stale));
        assertThat(dispatch.listed(d1.session(), OUT)).as("the returned Order leaves the list")
                .containsExactlyInAnyOrder(plain, readyId);
        assertThat(dispatch.item(d1.session(), OUT, plain)).containsEntry("cancellationRequested", false);
        var before = outcomes.written(asked.id());
        long current = review.version(asked.id());
        assertError(outcomes.delivered(d1.session(), asked.id(), stale), 409, "STALE_UPDATE");
        assertError(outcomes.delivered(d1.session(), asked.id(), current), 409, "STALE_UPDATE");
        assertThat(outcomes.written(asked.id())).as("nothing written by the stale Delivered").isEqualTo(before);
        assertThat(review.detail(moderator, asked.id())).containsEntry("status", RETURNED);
        assertThat(collections.collectionRows(asked.id())).isEmpty();
    }

    /** Both lists are empty and pickup, Delivered and failed are {@code 404} for {@code actor}. */
    private void refusedToIneligible(CatalogTestApi.Actor actor, String ready, String out) throws Exception {
        assertThat(dispatch.listed(actor, READY)).isEmpty();
        assertThat(dispatch.listed(actor, OUT)).isEmpty();
        assertError(dispatch.pickup(actor, ready, review.version(ready)), 404, "NOT_FOUND");
        assertError(outcomes.delivered(actor, out, review.version(out)), 404, "NOT_FOUND");
        assertError(outcomes.failed(actor, out, review.version(out), NOTE), 404, "NOT_FOUND");
    }

    /** Statements prepared while one request is answered {@code 200}. */
    private long statements(Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        var response = request.call();
        assertThat(response.statusCode()).isEqualTo(200);
        return statistics.getPrepareStatementCount();
    }
}
