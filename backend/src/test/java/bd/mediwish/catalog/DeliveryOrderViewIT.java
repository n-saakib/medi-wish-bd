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

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.FLAGGED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-03 (K11, K12; AC4): the delivery projection on real PostgreSQL. A DeliveryPerson lists only their
 * own {@code READY_FOR_DELIVERY} and {@code OUT_FOR_DELIVERY} Orders with exactly the D14 keys, {@code cashToCollect}
 * the Order total, a pending review shown only as {@code pickupAllowed: false}; 20 per page, oldest first; other
 * DeliveryPeople, Moderators and Admins see none of them; bad queries are {@code 400}; an ineligible caller (promoted
 * or closure-requested) sees an empty list and gets {@code 404} on pickup until restored.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-40-03 delivery projection")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOrderViewIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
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

    // IT-40-03: membership, projection, other callers
    @Test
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

    // IT-40-03: paging and order
    @Test
    void twentyPerPageOldestFirst() throws Exception {
        var d3 = dispatch.deliveryPerson();
        var ids = new ArrayList<String>();
        for (int i = 0; i < 21; i++) ids.add(dispatch.readyOrder(PLAIN, null, moderator, d3).id());
        var expected = api.database().query("SELECT id::text FROM orders WHERE id::text = ANY(string_to_array(?, ',')) "
                + "ORDER BY placed_at ASC, id ASC", r -> r.getString(1), String.join(",", ids));

        var first = deliveryPage(dispatch.deliveryOrders(d3.session(), "?status=" + READY));
        var second = deliveryPage(dispatch.deliveryOrders(d3.session(), "?status=" + READY + "&page=1"));
        var past = deliveryPage(dispatch.deliveryOrders(d3.session(), "?status=" + READY + "&page=5"));
        assertThat(first).containsEntry("page", 0).containsEntry("size", 20).containsEntry("totalItems", 21);
        assertThat(second).containsEntry("page", 1).containsEntry("totalItems", 21);
        assertThat(items(first, "items")).hasSize(20);
        assertThat(items(second, "items")).hasSize(1);
        assertThat(items(past, "items")).isEmpty();
        var listed = new ArrayList<Object>();
        items(first, "items").forEach(item -> listed.add(item.get("id")));
        items(second, "items").forEach(item -> listed.add(item.get("id")));
        assertThat(listed).isEqualTo(expected);
    }

    // IT-40-03: query rules (4.5)
    @Test
    void badQueriesAreRefused() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (String query : List.of("", "?page=0", "?status=", "?status=PLACED", "?status=CONFIRMED",
                "?status=CANCELLED", "?status=ready_for_delivery", "?status=READY_FOR_DELIVERY&page=-1",
                "?status=READY_FOR_DELIVERY&page=abc", "?status=READY_FOR_DELIVERY&page=1000000000",
                "?status=READY_FOR_DELIVERY&status=OUT_FOR_DELIVERY", "?status=READY_FOR_DELIVERY&page=0&page=1",
                "?status=READY_FOR_DELIVERY&size=50", "?status=READY_FOR_DELIVERY&review=PENDING")) {
            assertError(dispatch.deliveryOrders(d1.session(), query), 400, "INVALID_REQUEST");
        }
        deliveryPage(dispatch.deliveryOrders(d1.session(), "?status=OUT_FOR_DELIVERY&page=0"));   // positive control
    }

    // IT-40-03: ineligible caller (K6, K11)
    @Test
    void anIneligibleCallerSeesNothingUntilRestored() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String p = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        assertThat(dispatch.listed(d1.session(), READY)).containsExactly(p);
        var before = dispatch.written(p);

        dispatch.changeRole(admin, d1.id(), "MODERATOR");
        var promoted = dispatch.signIn(d1);
        assertThat(dispatch.listed(promoted, READY)).isEmpty();
        assertError(dispatch.pickup(promoted, p, review.version(p)), 404, "NOT_FOUND");
        assertThat(dispatch.written(p)).isEqualTo(before);

        dispatch.changeRole(admin, d1.id(), "DELIVERY_PERSON");
        var restored = dispatch.signIn(d1);
        assertThat(dispatch.listed(restored, READY)).containsExactly(p);
        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        assertThat(dispatch.listed(restored, READY)).isEmpty();
        assertThat(dispatch.listed(restored, OUT)).isEmpty();
        assertError(dispatch.pickup(restored, p, review.version(p)), 404, "NOT_FOUND");
        assertThat(dispatch.written(p)).as("nothing written").isEqualTo(before);

        dispatch.accountState(d1.id(), "ACTIVE");
        assertThat(dispatch.listed(restored, READY)).as("positive control").containsExactly(p);
    }
}
