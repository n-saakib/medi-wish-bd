package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 IT-52-02 (I1, AC2; C1, C9): a customer message exhausts its retries on real PostgreSQL and the business
 * record is unchanged. Each row compares the Order-side fingerprint ({@link NotificationTestApi#orderSide}) taken before
 * the first pass with the one after the terminal state, after a staff read, after a follow-up and after a restart (row
 * h). The rows run in order: a, b, f and g build on one Order; c, d and e are independent; h restarts last.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class NotificationFailureExhaustionIT {
    private static final String REASON = "Synthetic: not suitable";
    private static final List<String> FAILURE_WORDS = List.of("RETRIES_USED", "REFUSED", "NOT_SENT", "NO_CONTACT",
            "UNCERTAIN", "followedUp", "customer-messages", "PROVIDER_UNAVAILABLE", "PROVIDER_UNKNOWN");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    /** Row a's Order, shared by b, f, g and h. */
    private NotificationTestApi.Placed placed;
    private UUID placedId;
    /** Per Tracking Number: the Order side, the projection and the delivery rows as last asserted (row h). */
    private final Map<String, List<String>> orderSides = new LinkedHashMap<>();
    private final Map<String, String> projections = new LinkedHashMap<>();
    private final Map<String, List<String>> deliveryRows = new LinkedHashMap<>();

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        moderator = api.actor("MODERATOR");
        admin = api.actor("ADMIN");
        notifications.drain();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @Order(1)
    @DisplayName("IT-52-02a @cross-25-52 retries used up on a placed Order: failure shown, Order and money unchanged")
    void retriesUsedUpKeepThePlacedOrder() throws Exception {
        var customer = notifications.customer(true);
        placed = notifications.accountOrder(customer.actor());
        placedId = notifications.orderId(placed.tracking());
        var before = notifications.orderSide(placedId);
        long version = version(placedId);
        var detailBefore = StaffOrderIT.detail(checkout.staffDetail(moderator, placedId));

        ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE);
        ControlledNotificationProviders.script("EMAIL", ACCEPT);
        var sms = notifications.driveToTerminal(placed.tracking(), "SMS", t0()).getLast();
        assertThat(sms.state()).isEqualTo("FAILED");
        assertThat(sms.outcome()).isEqualTo("PROVIDER_UNAVAILABLE");
        assertThat(sms.attempts()).isEqualTo(notifications.properties().maxAttempts());
        assertThat(notifications.delivery(placed.tracking(), "EMAIL").state()).isEqualTo("SENT");
        assertThat(notifications.orderSide(placedId)).as("after the terminal state").isEqualTo(before);

        var body = notifications.staffMessages(moderator, placedId);
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "RETRIES_USED").containsEntry("attempts", sms.attempts());
        assertThat(message(body, "ORDER_PLACED", "EMAIL")).containsEntry("status", "SENT");
        assertThat(notifications.listed(moderator, placed.tracking())).isTrue();
        assertThat(notifications.orderSide(placedId)).as("after the staff reads").isEqualTo(before);

        var detail = StaffOrderIT.detail(checkout.staffDetail(moderator, placedId));
        assertThat(detail).containsEntry("status", "PLACED").containsEntry("version", (int) version);
        assertThat(detail.get("history")).as("no History line for a failed message").isEqualTo(detailBefore.get("history"));
        assertThat(detail.get("payment")).isEqualTo(detailBefore.get("payment"));
        assertThat(detail.get("summary")).isEqualTo(detailBefore.get("summary"));
        assertThat(version(placedId)).isEqualTo(version);
        assertNoFailureShownToTheCustomer(new ManualReviewTestApi.Placed(placedId.toString(), placed.tracking(), null,
                customer.actor()));
    }

    @Test
    @Order(2)
    @DisplayName("IT-52-02b @cross-34-52 staff confirm the affected Order; the failure stays shown and listed")
    void staffWorkContinues() throws Exception {
        long version = version(placedId);
        var confirmed = StaffOrderIT.detail(checkout.staffConfirm(moderator, placedId, Map.of("version", version)));
        assertThat(confirmed).containsEntry("status", "CONFIRMED");
        notifications.runOnce(t0());
        assertThat(notifications.delivery(placed.tracking(), "ORDER_CONFIRMED", "EMAIL").state()).isEqualTo("SENT");

        var body = notifications.staffMessages(moderator, placedId);
        assertThat(message(body, "ORDER_CONFIRMED", "EMAIL")).containsEntry("status", "SENT");
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "RETRIES_USED");
        assertThat(notifications.listed(moderator, placed.tracking())).isTrue();
    }

    @Test
    @Order(3)
    @DisplayName("IT-52-02f a terminal delivery stays terminal: a later pass makes no call and changes no row")
    void terminalStaysTerminal() throws Exception {
        var sms = notifications.delivery(placed.tracking(), "SMS");
        int calls = ControlledNotificationProviders.calls(sms.dedupeKey()).size();
        var rows = notifications.deliveryFingerprint(placed.tracking());

        notifications.runOnce(t0().plus(Duration.ofDays(1)));

        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).hasSize(calls);
        assertThat(notifications.deliveryFingerprint(placed.tracking())).isEqualTo(rows);
    }

    @Test
    @Order(4)
    @DisplayName("IT-52-02g a follow-up keeps the Order: same version, no History line, delivery unchanged")
    void aFollowUpKeepsTheOrder() throws Exception {
        var before = notifications.orderSide(placedId);
        long version = version(placedId);
        var deliveries = notifications.deliveryFingerprint(placed.tracking(), false);
        int calls = ControlledNotificationProviders.calls().size();

        var body = notifications.followUp(moderator, placedId, triples("ORDER_PLACED/SMS"));

        assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        assertThat(notifications.orderSide(placedId)).isEqualTo(before);
        assertThat(version(placedId)).isEqualTo(version);
        assertThat(notifications.deliveryFingerprint(placed.tracking(), false)).isEqualTo(deliveries);
        assertThat(ControlledNotificationProviders.calls()).as("a follow-up never sends").hasSize(calls);
        assertThat(notifications.listed(moderator, placed.tracking())).isFalse();
        remember(placed.tracking(), placedId);
    }

    @Test
    @Order(5)
    @DisplayName("IT-52-02c @cross-37-52 a rejected Order stays CANCELLED with its review when its message fails")
    void aRejectedOrderKeepsItsReview() throws Exception {
        var flagged = review.flagged(null);
        notifications.drain();                                       // ORDER_PLACED sent before scripting SMS
        assertThat(review.reject(admin, flagged.id(), review.version(flagged.id()), REASON).statusCode())
                .isEqualTo(200);
        var before = notifications.orderSide(flagged.id());

        ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE);
        var last = notifications.driveToTerminal(flagged.tracking(), "ORDER_REJECTED", "SMS", t0()).getLast();
        assertThat(last.state()).isEqualTo("FAILED");

        assertThat(notifications.orderSide(flagged.id())).isEqualTo(before);
        var detail = review.detail(moderator, flagged.id());
        assertThat(detail).containsEntry("status", "CANCELLED");
        assertThat(ManualReviewTestApi.latestReview(detail)).containsEntry("decision", "REJECTED")
                .containsEntry("reason", REASON);
        var body = notifications.staffMessages(moderator, flagged.id());
        assertThat(message(body, "ORDER_REJECTED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "RETRIES_USED");
        assertThat(notifications.listed(moderator, flagged.tracking())).isTrue();
        assertThat(notifications.orderSide(flagged.id())).isEqualTo(before);

        int calls = ControlledNotificationProviders.calls(last.dedupeKey()).size();
        notifications.runOnce(t0().plus(Duration.ofDays(1)));
        assertThat(ControlledNotificationProviders.calls(last.dedupeKey())).as("no further calls").hasSize(calls);

        notifications.followUp(moderator, flagged.id(), triples("ORDER_REJECTED/SMS"));
        assertThat(notifications.orderSide(flagged.id())).as("after the follow-up").isEqualTo(before);
        remember(flagged.tracking(), UUID.fromString(flagged.id()));
    }

    @Test
    @Order(6)
    @DisplayName("IT-52-02d @cross-40-52 a dispatched Order keeps its snapshot and delivery view when its message fails")
    void aDispatchedOrderKeepsItsSnapshot() throws Exception {
        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();                                       // ORDER_PLACED and ORDER_CONFIRMED sent
        dispatch.pickedUp(assignee, ready.id());
        var before = notifications.orderSide(ready.id());
        var revision = dispatch.dispatchedRevision(ready.id());
        var dispatchedAt = dispatch.dispatchedAt(ready.id());
        var assignments = dispatch.assignmentRows(ready.id());
        var item = dispatch.item(assignee.session(), DispatchTestApi.OUT, ready.id());

        ControlledNotificationProviders.script("SMS", UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN);
        var last = notifications.driveToTerminal(ready.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS", t0()).getLast();
        assertThat(last.state()).isEqualTo("UNKNOWN");

        var body = notifications.staffMessages(moderator, ready.id());
        assertThat(message(body, "ORDER_OUT_FOR_DELIVERY", "SMS")).containsEntry("status", "UNCERTAIN")
                .containsEntry("reason", null);
        assertThat(notifications.listed(moderator, ready.tracking())).isTrue();
        assertThat(notifications.orderSide(ready.id())).isEqualTo(before);
        assertThat(dispatch.dispatchedRevision(ready.id())).isEqualTo(revision);
        assertThat(dispatch.dispatchedAt(ready.id())).isEqualTo(dispatchedAt);
        assertThat(dispatch.assignmentRows(ready.id())).isEqualTo(assignments);
        assertThat(review.detail(moderator, ready.id())).containsEntry("status", DispatchTestApi.OUT);
        var after = dispatch.item(assignee.session(), DispatchTestApi.OUT, ready.id());
        assertThat(after).as("D14 delivery item unchanged").isEqualTo(item);
        assertThat(after.keySet()).containsExactlyElementsOf(DispatchTestApi.ITEM_KEYS);

        notifications.followUp(moderator, ready.id(), triples("ORDER_OUT_FOR_DELIVERY/SMS"));
        assertThat(notifications.orderSide(ready.id())).as("after the follow-up").isEqualTo(before);
        remember(ready.tracking(), UUID.fromString(ready.id()));
    }

    @Test
    @Order(7)
    @DisplayName("IT-52-02e @cross-30-52 a guest Order's failed message is not shown to the guest; access unchanged")
    void aGuestOrderKeepsItsAccess() throws Exception {
        var order = notifications.guestOrder();
        UUID id = notifications.orderId(order.tracking());
        var before = notifications.orderSide(id);
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("FAILED");

        assertThat(message(notifications.staffMessages(moderator, id), "ORDER_PLACED", "SMS"))
                .containsEntry("reason", "REFUSED");
        assertThat(notifications.orderSide(id)).as("credential version and Order unchanged").isEqualTo(before);
        var placed = new ManualReviewTestApi.Placed(id.toString(), order.tracking(), order.password(), null);
        assertNoFailureShownToTheCustomer(placed);
        notifications.followUp(moderator, id, triples("ORDER_PLACED/SMS"));
        assertThat(notifications.orderSide(id)).as("after the follow-up").isEqualTo(before);
        assertNoFailureShownToTheCustomer(placed);
        remember(order.tracking(), id);
    }

    @Test
    @Order(8)
    @DisplayName("IT-52-02h after a restart the projections, follow-ups and Order fingerprints are the same")
    void aRestartKeepsEverything() throws Exception {
        api.restart(TODAY);
        for (var tracking : orderSides.keySet()) {
            UUID id = notifications.orderId(tracking);
            assertThat(notifications.orderSide(id)).as(tracking).isEqualTo(orderSides.get(tracking));
            assertThat(notifications.messagesResponse(moderator, id).body()).as("projection of %s", tracking)
                    .isEqualTo(projections.get(tracking));
            assertThat(notifications.deliveryFingerprint(tracking)).isEqualTo(deliveryRows.get(tracking));
        }
        assertThat(orderSides).hasSize(4);
    }

    // ---- helpers ----

    private void remember(String tracking, UUID id) throws Exception {
        orderSides.put(tracking, notifications.orderSide(id));
        var response = notifications.messagesResponse(moderator, id);
        NotificationTestApi.messagesBody(response);
        projections.put(tracking, response.body());
        deliveryRows.put(tracking, notifications.deliveryFingerprint(tracking));
    }

    private long version(UUID id) throws Exception { return review.version(id.toString()); }

    /** The Customer's or guest's own view answers as before and carries no message failure. */
    private void assertNoFailureShownToTheCustomer(ManualReviewTestApi.Placed order) throws Exception {
        var view = review.customerView(order);
        assertThat(view.statusCode()).isEqualTo(200);
        for (String word : FAILURE_WORDS) assertThat(view.body()).doesNotContain(word);
    }
}
