package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationWorker;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.instant;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 52 IT-52-01 (AC1, AC3; C1 to C8, C16): one projection per stored delivery state on
 * {@code GET /api/staff/orders/{orderId}/customer-messages}, and membership of {@code ?messages=FAILED}. Moderator and
 * Admin bodies are byte-identical; reads change no table. Row m runs on its own schema (nested class) because it
 * asserts absolute list counts.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureViewIT {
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
        admin = api.actor("ADMIN");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    /** Scripts are per channel and shared: no earlier row's open work may consume this row's steps. */
    @BeforeEach
    void isolate() throws Exception { notifications.drain(); }

    @AfterEach
    void drainAfter() throws Exception { notifications.drain(); }

    @Test
    @DisplayName("IT-52-01a @cross-26-52 sent deliveries read SENT with no reason and are not listed")
    void sentDeliveriesReadSent() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("SMS", ACCEPT);
        ControlledNotificationProviders.script("EMAIL", ACCEPT);
        notifications.runOnce(t0());

        var body = read(order.tracking());
        assertThat(pairs(body)).containsExactlyInAnyOrder("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL");
        for (var item : items(body, "items")) {
            assertThat(item).containsEntry("status", "SENT").containsEntry("reason", null)
                    .containsEntry("attempts", 1).containsEntry("followedUp", null);
        }
        assertThat(listed(order.tracking())).isFalse();
    }

    @Test
    @DisplayName("IT-52-01b a queued event reads as one PENDING item with no channel at the event time")
    void aQueuedEventReadsPending() throws Exception {
        var order = notifications.guestOrder();
        Instant created = createdAt(order.tracking(), "ORDER_PLACED");

        var body = read(order.tracking());
        assertThat(items(body, "items")).singleElement().satisfies(item -> {
            assertThat(item).containsEntry("event", "ORDER_PLACED").containsEntry("channel", null)
                    .containsEntry("status", "PENDING").containsEntry("reason", null).containsEntry("attempts", 0)
                    .containsEntry("followedUp", null);
            assertThat(instant(item.get("updatedAt"))).isEqualTo(created);
        });
        assertThat(listed(order.tracking())).isFalse();
    }

    @Test
    @DisplayName("IT-52-01c a delivery being sent reads PENDING, then SENT after the held call returns")
    void aSendingDeliveryReadsPending() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", HOLD);
        var worker = api.application().bean(NotificationWorker.class);
        Instant t0 = t0();
        var held = CompletableFuture.runAsync(() -> worker.runOnce(t0));
        try {
            assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
            assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("SENDING");
            assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "PENDING")
                    .containsEntry("reason", null).containsEntry("attempts", 1);
        } finally {
            ControlledNotificationProviders.release();
            catchThrowable(() -> held.get(30, TimeUnit.SECONDS));
        }
        assertThat(held).succeedsWithin(Duration.ofSeconds(30));
        assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "SENT");
    }

    @Test
    @DisplayName("IT-52-01d a retrying delivery reads as a sending one, with no next-attempt time, and is not listed")
    void aRetryingDeliveryReadsPending() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, ACCEPT);
        Instant t0 = t0();
        notifications.runOnce(t0);
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isEqualTo("PENDING");

        var body = read(order.tracking());
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "PENDING")
                .containsEntry("reason", null).containsEntry("attempts", 1);
        assertThat(listed(order.tracking())).isFalse();

        notifications.runOnce(t0.plus(notifications.backoff(1)));
        assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "SENT")
                .containsEntry("attempts", 2);
    }

    @Test
    @DisplayName("IT-52-01e @cross-26-52 retries used up read FAILED/RETRIES_USED and are listed")
    void exhaustedRetriesAreListed() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE);
        var last = notifications.driveToTerminal(order.tracking(), "SMS", t0()).getLast();
        assertThat(last.state()).isEqualTo("FAILED");

        assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "RETRIES_USED").containsEntry("attempts", notifications.properties()
                        .maxAttempts());
        assertThat(listed(order.tracking())).isTrue();
    }

    @Test
    @DisplayName("IT-52-01f a refused delivery reads FAILED/REFUSED and is listed")
    void aRefusedDeliveryIsListed() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());

        assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED").containsEntry("attempts", 1);
        assertThat(listed(order.tracking())).isTrue();
    }

    @Test
    @DisplayName("IT-52-01g @cross-13-52 an email removed after fan-out reads FAILED/NO_CONTACT without a call")
    void aRemovedEmailReadsNoContact() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE);
        Instant t0 = t0();
        notifications.runOnce(t0);
        notifications.changeContacts(customer, null, customer.mobile());
        notifications.runOnce(t0.plus(notifications.backoff(1)));
        var email = notifications.delivery(order.tracking(), "EMAIL");
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).as("no call without a recipient")
                .hasSize(1);

        var body = read(order.tracking());
        assertThat(message(body, "ORDER_PLACED", "EMAIL")).containsEntry("status", "FAILED")
                .containsEntry("reason", "NO_CONTACT");
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "SENT");
        assertThat(body.toString()).doesNotContain(customer.email());
        assertThat(listed(order.tracking())).isTrue();
    }

    @Test
    @DisplayName("IT-52-01h unknown results and an interrupted send both read UNCERTAIN with no reason and are listed")
    void uncertainDeliveriesAreListed() throws Exception {
        var unknown = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN);
        assertThat(notifications.driveToTerminal(unknown.tracking(), "SMS", t0()).getLast().state())
                .isEqualTo("UNKNOWN");
        notifications.drain();

        var interrupted = notifications.guestOrder();
        try (var second = notifications.secondProcess(Map.of("app.notifications.max-attempts", "1"))) {
            ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.holdThen(UNKNOWN));
            var worker = api.application().bean(NotificationWorker.class);
            Instant t0 = t0();
            var held = CompletableFuture.runAsync(() -> worker.runOnce(t0));
            try {
                assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(10))).isTrue();
                NotificationTestApi.runOnce(second, notifications.afterLease(t0));
            } finally {
                ControlledNotificationProviders.release();
                catchThrowable(() -> held.get(30, TimeUnit.SECONDS));
            }
        }
        var stored = notifications.delivery(interrupted.tracking(), "SMS");
        assertThat(stored.state()).isEqualTo("UNKNOWN");
        assertThat(stored.outcome()).isEqualTo("INTERRUPTED");

        for (var order : List.of(unknown, interrupted)) {
            assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "UNCERTAIN")
                    .containsEntry("reason", null);
            assertThat(listed(order.tracking())).isTrue();
        }
    }

    @Test
    @DisplayName("IT-52-01i a local failure (seeded) reads FAILED/NOT_SENT and is listed")
    void aLocalFailureReadsNotSent() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", ACCEPT);
        notifications.runOnce(t0());
        notifications.seedOutcome(order.tracking(), "ORDER_PLACED", "SMS", "FAILED", "LOCAL_FAILURE");

        assertThat(message(read(order.tracking()), "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "NOT_SENT").containsEntry("attempts", 1);
        assertThat(listed(order.tracking())).isTrue();
    }

    @Test
    @DisplayName("IT-52-01j @cross-34-52 @cross-37-52 @cross-40-52 items sort by time, event time, SMS first")
    void itemsAreOrderedAndEventsPassThrough() throws Exception {
        var customer = api.actor("CUSTOMER");
        var confirmed = dispatch.confirmed(DispatchTestApi.Kind.PLAIN, customer, moderator);
        notifications.drain();
        Instant tie = t0().minus(Duration.ofMinutes(10));
        for (String pair : List.of("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL", "ORDER_CONFIRMED/EMAIL")) {
            String[] parts = pair.split("/");
            notifications.setUpdatedAt(confirmed.tracking(), parts[0], parts[1], tie);
        }
        var tied = read(confirmed.tracking());
        assertThat(pairs(tied)).as("event created_at desc, then SMS before EMAIL")
                .containsExactly("ORDER_CONFIRMED/EMAIL", "ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL");
        notifications.setUpdatedAt(confirmed.tracking(), "ORDER_PLACED", "EMAIL", tie.plusSeconds(1));
        assertThat(pairs(read(confirmed.tracking()))).as("updatedAt desc first")
                .containsExactly("ORDER_PLACED/EMAIL", "ORDER_CONFIRMED/EMAIL", "ORDER_PLACED/SMS");

        var rejected = review.flagged(null);
        notifications.drain();
        assertThat(review.reject(admin, rejected.id(), review.version(rejected.id()), "Synthetic: not suitable")
                .statusCode()).isEqualTo(200);
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        var rejectedBody = read(rejected.tracking());
        assertThat(message(rejectedBody, "ORDER_REJECTED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED");
        assertThat(pairs(rejectedBody)).containsExactlyInAnyOrder("ORDER_REJECTED/SMS", "ORDER_PLACED/SMS");
        assertThat(rejectedBody.toString()).doesNotContain("Synthetic: not suitable");

        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, null, moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, ready.id());
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        var dispatchedBody = read(ready.tracking());
        assertThat(message(dispatchedBody, "ORDER_OUT_FOR_DELIVERY", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED");
        for (var body : List.of(tied, rejectedBody, dispatchedBody)) {
            assertThat(((Number) body.get("totalItems")).intValue()).isEqualTo(items(body, "items").size())
                    .isLessThanOrEqualTo(8);
        }
    }

    @Test
    @DisplayName("IT-52-01k an event type without a label passes through as a queued item, never a 500")
    void anUnsupportedEventTypePassesThrough() throws Exception {
        var order = notifications.guestOrder();
        notifications.drain();
        api.database().update("ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_events_type, ADD CONSTRAINT "
                + "ck_outbox_events_type CHECK (event_type IN ('ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', "
                + "'ORDER_OUT_FOR_DELIVERY', 'TEST_UNSUPPORTED'))");
        UUID event = UUID.randomUUID();
        try {
            api.database().update("INSERT INTO outbox_events(id, event_type, order_id, created_at) "
                    + "VALUES (?, 'TEST_UNSUPPORTED', ?, now())", event, notifications.orderId(order.tracking()));

            var body = read(order.tracking());
            assertThat(message(body, "TEST_UNSUPPORTED", null)).containsEntry("status", "PENDING")
                    .containsEntry("reason", null).containsEntry("attempts", 0);
            assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "SENT");
            assertThat(listed(order.tracking())).isFalse();
        } finally {
            // The shared schema gets its Ticket 40 constraint back, so later tests and classes see production rules.
            api.database().update("DELETE FROM notification_deliveries WHERE outbox_event_id = ?", event);
            api.database().update("DELETE FROM outbox_events WHERE id = ?", event);
            api.database().update("ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_events_type, ADD CONSTRAINT "
                    + "ck_outbox_events_type CHECK (event_type IN ('ORDER_PLACED', 'ORDER_CONFIRMED', "
                    + "'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY'))");
        }
    }

    @Test
    @DisplayName("IT-52-01l an Order without events reads an empty list")
    void anOrderWithoutEventsReadsEmpty() throws Exception {
        String tracking;
        try (var connection = api.database().connect()) {
            connection.setAutoCommit(false);
            tracking = NotificationTestApi.seedOrder(connection, null, t0());
            try (var delete = connection.prepareStatement("DELETE FROM outbox_events WHERE order_id = "
                    + "(SELECT id FROM orders WHERE tracking_number = ?)")) {
                delete.setString(1, tracking);
                assertThat(delete.executeUpdate()).isOne();
            }
            connection.commit();
        }
        var response = notifications.messagesResponse(moderator, notifications.orderId(tracking));
        NotificationTestApi.messagesBody(response);
        assertThat(response.body()).isEqualTo("{\"items\":[],\"totalItems\":0}");
        assertThat(listed(tracking)).isFalse();
    }

    /**
     * IT-52-01m on its own application and schema: the failed list is global, so absolute counts and page contents
     * are asserted only here.
     */
    @Nested
    @TestInstance(TestInstance.Lifecycle.PER_CLASS)
    class Paging {
        private DiscountTestApi own;
        private NotificationTestApi ownNotifications;
        private CatalogTestApi.Actor ownModerator;
        private CatalogTestApi.Actor ownAdmin;

        @BeforeAll
        void start() throws Exception {
            own = DiscountTestApi.start(3, ControlledNotificationProviders.class);
            ownNotifications = new NotificationTestApi(new CheckoutApi(own));
            ownModerator = own.actor("MODERATOR");
            ownAdmin = own.actor("ADMIN");
        }

        @AfterAll
        void stop() throws Exception {
            if (own != null) own.close();
        }

        @Test
        @DisplayName("IT-52-01m the failed list pages 20 per page by placed_at desc then id desc")
        void theFailedListPages() throws Exception {
            Instant base = t0().minus(Duration.ofDays(1));
            var affected = new ArrayList<String>();
            var unaffected = new ArrayList<String>();
            try (var connection = own.database().connect()) {
                connection.setAutoCommit(false);
                for (int i = 0; i < 21; i++) {
                    // Orders 19 and 20 share placed_at, so the id breaks the tie.
                    affected.add(NotificationTestApi.seedOrder(connection, null, base.plusSeconds(Math.min(i, 19))));
                }
                for (int i = 0; i < 3; i++) {
                    unaffected.add(NotificationTestApi.seedOrder(connection, null, base.plusSeconds(100 + i)));
                }
                connection.commit();
            }
            ControlledNotificationProviders.reset();
            ownNotifications.drain();                                                   // every delivery SENT
            for (String tracking : affected) {
                ownNotifications.seedOutcome(tracking, "ORDER_PLACED", "SMS", "FAILED", "REJECTED");
            }

            var expected = own.database().query("SELECT tracking_number FROM orders WHERE tracking_number = ANY (?) "
                    + "ORDER BY placed_at DESC, id DESC", row -> row.getString(1),
                    (Object) affected.toArray(String[]::new));
            var pages = new ArrayList<Map<String, Object>>();
            for (int page = 0; page <= 2; page++) {
                var moderatorPage = ownNotifications.affectedResponse(ownModerator, "?messages=FAILED&page=" + page);
                var adminPage = ownNotifications.affectedResponse(ownAdmin, "?messages=FAILED&page=" + page);
                assertThat(adminPage.body()).as("byte-identical page %d", page).isEqualTo(moderatorPage.body());
                var body = StaffOrderIT.queue(moderatorPage);
                assertThat(body).containsEntry("page", page).containsEntry("size", 20).containsEntry("totalItems", 21);
                pages.add(body);
            }
            assertThat(trackings(pages.get(0))).containsExactlyElementsOf(expected.subList(0, 20));
            assertThat(trackings(pages.get(1))).containsExactly(expected.get(20));
            assertThat(items(pages.get(2), "items")).isEmpty();
            assertThat(trackings(pages.get(0))).doesNotContainAnyElementsOf(unaffected);
            var placed = items(pages.get(0), "items").stream().map(item -> instant(item.get("placedAt"))).toList();
            assertThat(placed).isSortedAccordingTo(Comparator.reverseOrder());
        }

        private List<String> trackings(Map<String, Object> page) {
            return items(page, "items").stream().map(item -> (String) item.get("trackingNumber")).toList();
        }
    }

    // ---- helpers ----

    /**
     * The Moderator read, asserted byte-identical to the Admin read, with no Tracking Number and no table change.
     */
    private Map<String, Object> read(String tracking) throws Exception {
        UUID id = notifications.orderId(tracking);
        var deliveries = notifications.deliveryFingerprint(tracking);
        var business = checkout.fingerprint();
        var asModerator = notifications.messagesResponse(moderator, id);
        var asAdmin = notifications.messagesResponse(admin, id);
        var body = NotificationTestApi.messagesBody(asModerator);
        NotificationTestApi.messagesBody(asAdmin);
        assertThat(asAdmin.body()).as("Admin and Moderator bodies").isEqualTo(asModerator.body());
        assertThat(asModerator.body()).doesNotContain(tracking).doesNotContain(id.toString());
        assertThat(notifications.deliveryFingerprint(tracking)).as("a read writes no delivery").isEqualTo(deliveries);
        assertThat(checkout.fingerprint()).as("a read writes no Order").isEqualTo(business);
        return body;
    }

    private boolean listed(String tracking) throws Exception { return notifications.listed(moderator, tracking); }

    private static List<String> pairs(Map<String, Object> body) {
        return items(body, "items").stream().map(item -> item.get("event") + "/" + item.get("channel")).toList();
    }

    private Instant createdAt(String tracking, String eventType) throws Exception {
        return api.database().single("SELECT e.created_at FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND e.event_type = ?", OffsetDateTime.class, tracking, eventType)
                .toInstant();
    }
}
