package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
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
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.instant;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.junit.jupiter.api.Assertions.assertAll;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 IT-52-01, IT-52-02, IT-52-03 and the list count of IT-52-07 (AC1, AC2, AC3, AC6): each stored state has one
 * staff status on {@code GET /api/staff/orders/{orderId}/customer-messages} and one membership of
 * {@code ?messages=FAILED}; Moderator and Admin bodies are byte-identical and reads change no table; a failed customer
 * message leaves the Order, its History, money and access as they were; bodies and logs carry no payload, contact or
 * secret. The paging test asserts absolute counts, so it runs first on the class's fresh schema. Who may call the two
 * reads is {@code RouteAccessIT}'s; the follow-up command is {@code NotificationFailureFollowUpIT}'s.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class NotificationFailureViewIT {
    /** The production {@code ck_outbox_events_type} list, restored after the unsupported-type row. */
    private static final String EVENT_TYPES = bd.mediwish.notification.NotificationEventTypes.sqlList();
    private static final String OUT = "ORDER_OUT_FOR_DELIVERY";
    private static final String FAILED_ATTEMPT = "ORDER_DELIVERY_FAILED";
    private static final String REASON = "Synthetic: not suitable";
    private static final String NOTE = "Lost password; caller confirmed address and items.";
    private static final List<String> FAILURE_WORDS = List.of("RETRIES_USED", "REFUSED", "NOT_SENT", "NO_CONTACT",
            "UNCERTAIN", "followedUp", "customer-messages", "PROVIDER_UNAVAILABLE", "PROVIDER_UNKNOWN");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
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
        moderator = api.actor("MODERATOR");
        admin = api.actor("ADMIN");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    /** Scripts are per channel and shared: no earlier test's open work may consume this test's steps. */
    @BeforeEach
    void isolate() throws Exception { notifications.drain(); }

    @AfterEach
    void drainAfter() throws Exception { notifications.drain(); }

    // IT-52-01m, IT-52-07
    @Test
    @Order(1)
    @Tag("performance")
    @DisplayName("IT-52-01m/07 the failed list pages 20 per page by placed_at desc then id desc at a fixed cost")
    void theFailedListPages() throws Exception {
        Instant base = t0().minus(Duration.ofDays(1));
        var affected = new ArrayList<String>();
        var unaffected = new ArrayList<String>();
        try (var connection = api.database().connect()) {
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
        notifications.drain();                                                          // every delivery SENT

        notifications.seedOutcome(affected.getFirst(), "ORDER_PLACED", "SMS", "FAILED", "REJECTED");
        assertThat(notifications.affectedPage(moderator, 0)).containsEntry("totalItems", 1);
        listStatements("warm-up", 0);
        long one = listStatements("a list of 1", 0);
        for (String tracking : affected.subList(1, affected.size())) {
            notifications.seedOutcome(tracking, "ORDER_PLACED", "SMS", "FAILED", "REJECTED");
        }
        assertThat(listStatements("page 0 of 21", 0)).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(listStatements("the last page", 1)).as("the last page").isEqualTo(one);
        assertThat(listStatements("past the end", 9)).as("past the end is bounded").isLessThanOrEqualTo(one);

        var expected = api.database().query("SELECT tracking_number FROM orders WHERE tracking_number = ANY (?) "
                + "ORDER BY placed_at DESC, id DESC", row -> row.getString(1),
                (Object) affected.toArray(String[]::new));
        var pages = new ArrayList<Map<String, Object>>();
        for (int page = 0; page <= 2; page++) {
            var moderatorPage = notifications.affectedResponse(moderator, "?messages=FAILED&page=" + page);
            var adminPage = notifications.affectedResponse(admin, "?messages=FAILED&page=" + page);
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

        String marker = "zz" + PublicCatalogIT.token().toLowerCase(Locale.ROOT);
        var refused = notifications.affectedResponse(moderator, "?messages=" + marker);
        assertError(refused, 400, "INVALID_REQUEST");
        assertOmits(refused, List.of(marker));
    }

    // IT-52-01a, b, d, f, h, k, l
    @Test
    @DisplayName("IT-52-01a-l @cross-26-52 every stored state has one staff status, reason and list membership")
    void everyDeliveryStateHasOneStaffStatusAndListing() throws Exception {
        record Row(String name, String tracking, String state, String outcome, String status, String reason,
                   boolean listed) {}
        var customer = notifications.customer(true);
        var sent = notifications.accountOrder(customer.actor());
        var retrying = notifications.guestOrder();
        var refused = notifications.guestOrder();
        var interrupted = notifications.guestOrder();
        notifications.runOnce(t0());                                        // every row sends for real first

        var rows = List.of(
                new Row("sent", sent.tracking(), null, null, "SENT", null, false),
                new Row("retrying", retrying.tracking(), "PENDING", "PROVIDER_UNAVAILABLE", "PENDING", null, false),
                new Row("refused", refused.tracking(), "FAILED", "REJECTED", "FAILED", "REFUSED", true),
                new Row("interrupted", interrupted.tracking(), "UNKNOWN", "INTERRUPTED", "UNCERTAIN", null, true));
        var softly = new SoftAssertions();
        for (var row : rows) {
            if (row.state() != null) {
                notifications.seedOutcome(row.tracking(), "ORDER_PLACED", "SMS", row.state(), row.outcome());
            }
            var body = read(row.tracking());
            var item = message(body, "ORDER_PLACED", "SMS");
            softly.assertThat(item.get("status")).as("%s status", row.name()).isEqualTo(row.status());
            softly.assertThat(item.get("reason")).as("%s reason", row.name()).isEqualTo(row.reason());
            softly.assertThat(item.get("followedUp")).as("%s followedUp", row.name()).isNull();
            softly.assertThat(listed(row.tracking())).as("%s listed", row.name()).isEqualTo(row.listed());
            softly.assertThat(body.toString()).as("%s carries no next attempt time", row.name())
                    .doesNotContain("nextAttempt");
            if (!row.name().equals("interrupted")) {
                softly.assertThat(item.get("attempts")).as("%s attempts", row.name()).isEqualTo(1);
            }
        }
        var sentBody = read(sent.tracking());
        softly.assertThat(pairs(sentBody)).as("sent: both channels")
                .containsExactlyInAnyOrder("ORDER_PLACED/SMS", "ORDER_PLACED/EMAIL");
        softly.assertThat(message(sentBody, "ORDER_PLACED", "EMAIL")).as("sent email")
                .containsEntry("status", "SENT").containsEntry("reason", null).containsEntry("attempts", 1)
                .containsEntry("followedUp", null);

        // An event no pass has processed: one item with no channel, at the event time.
        var queued = notifications.guestOrder();
        Instant created = createdAt(queued.tracking(), "ORDER_PLACED");
        softly.assertThat(items(read(queued.tracking()), "items")).as("queued").singleElement().satisfies(item -> {
            assertThat(item).containsEntry("event", "ORDER_PLACED").containsEntry("channel", null)
                    .containsEntry("status", "PENDING").containsEntry("reason", null).containsEntry("attempts", 0)
                    .containsEntry("followedUp", null);
            assertThat(instant(item.get("updatedAt"))).isEqualTo(created);
        });
        softly.assertThat(listed(queued.tracking())).as("queued listed").isFalse();

        // An Order without events.
        String silent;
        try (var connection = api.database().connect()) {
            connection.setAutoCommit(false);
            silent = NotificationTestApi.seedOrder(connection, null, t0());
            try (var delete = connection.prepareStatement("DELETE FROM outbox_events WHERE order_id = "
                    + "(SELECT id FROM orders WHERE tracking_number = ?)")) {
                delete.setString(1, silent);
                assertThat(delete.executeUpdate()).isOne();
            }
            connection.commit();
        }
        read(silent);
        softly.assertThat(notifications.messagesResponse(moderator, notifications.orderId(silent)).body())
                .as("no event").isEqualTo("{\"items\":[],\"totalItems\":0}");
        softly.assertThat(listed(silent)).as("no event listed").isFalse();

        // An event type without a label passes through as a queued item, never a 500.
        api.database().update("ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_events_type, ADD CONSTRAINT "
                + "ck_outbox_events_type CHECK (event_type IN (" + EVENT_TYPES + ", 'TEST_UNSUPPORTED'))");
        UUID event = UUID.randomUUID();
        try {
            api.database().update("INSERT INTO outbox_events(id, event_type, order_id, created_at) "
                    + "VALUES (?, 'TEST_UNSUPPORTED', ?, now())", event, notifications.orderId(sent.tracking()));
            var body = read(sent.tracking());
            softly.assertThat(message(body, "TEST_UNSUPPORTED", null)).as("unsupported type")
                    .containsEntry("status", "PENDING").containsEntry("reason", null).containsEntry("attempts", 0);
            softly.assertThat(message(body, "ORDER_PLACED", "SMS")).as("unsupported type: the sent message")
                    .containsEntry("status", "SENT");
            softly.assertThat(listed(sent.tracking())).as("unsupported type listed").isFalse();
        } finally {
            // The shared schema gets its latest constraint back, so later tests see production rules.
            api.database().update("DELETE FROM notification_deliveries WHERE outbox_event_id = ?", event);
            api.database().update("DELETE FROM outbox_events WHERE id = ?", event);
            api.database().update("ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_events_type, ADD CONSTRAINT "
                    + "ck_outbox_events_type CHECK (event_type IN (" + EVENT_TYPES + "))");
        }
        softly.assertAll();

        // Unknown, malformed and upper-case Order ids answer as the Order detail does.
        String id = notifications.orderId(sent.tracking()).toString();
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid", id.toUpperCase(Locale.ROOT))) {
            var missing = notifications.messagesResponse(moderator, path);
            assertError(missing, 404, "NOT_FOUND");
            assertOmits(missing, List.of(path));
            assertThat(withoutRequestId(missing)).as("as the detail 404")
                    .isEqualTo(withoutRequestId(checkout.staffDetail(moderator, path)));
        }
        assertThat(notifications.staffMessages(moderator, id)).isNotNull();             // positive control
    }

    // IT-52-01j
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
            assertThat(((Number) body.get("totalItems")).intValue()).isEqualTo(items(body, "items").size());
            assertThat(items(body, "items")).extracting(item -> item.get("occurrence")).containsOnly(1);
        }
    }

    // IT-52-01p, IT-52-01q
    @Test
    @DisplayName("IT-52-01p/q @cross-41-52 repeated events are numbered per type; Ticket 41 events pass through")
    void repeatedEventsCarryOccurrences() throws Exception {
        var assignee = dispatch.deliveryPerson();
        var r = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, r.id());
        refuseSms(r.tracking(), OUT, 1);
        outcomes.markFailed(assignee, r.id(), DeliveryOutcomeTestApi.NOTE);
        refuseSms(r.tracking(), FAILED_ATTEMPT, 1);
        outcomes.retried(moderator, r.id(), assignee);

        var beforePass = read(r.tracking());
        assertThat(message(beforePass, OUT, null, 2)).as("events, not deliveries, are counted")
                .containsEntry("status", "PENDING").containsEntry("reason", null).containsEntry("attempts", 0);
        refuseSms(r.tracking(), OUT, 2);
        notifications.assertEventTimesAdvance(r.tracking());

        var body = read(r.tracking());
        assertThat(NotificationTestApi.tripleNames(body)).containsExactlyInAnyOrder("ORDER_PLACED/SMS#1",
                "ORDER_PLACED/EMAIL#1", "ORDER_CONFIRMED/EMAIL#1", OUT + "/SMS#1", OUT + "/EMAIL#1",
                FAILED_ATTEMPT + "/SMS#1", FAILED_ATTEMPT + "/EMAIL#1", OUT + "/SMS#2", OUT + "/EMAIL#2");
        for (var refused : List.of(Map.entry(OUT, 1), Map.entry(FAILED_ATTEMPT, 1), Map.entry(OUT, 2))) {
            assertThat(message(body, refused.getKey(), "SMS", refused.getValue())).containsEntry("status", "FAILED")
                    .containsEntry("reason", "REFUSED");
            assertThat(notifications.delivery(r.tracking(), refused.getKey(), refused.getValue(), "SMS").outcome())
                    .isEqualTo("REJECTED");
            assertThat(message(body, refused.getKey(), "EMAIL", refused.getValue())).containsEntry("status", "SENT");
        }
        assertThat(body.toString()).doesNotContain(DeliveryOutcomeTestApi.NOTE);
        assertThat(listed(r.tracking())).isTrue();

        var before = statuses(body);
        outcomes.markFailed(assignee, r.id(), DeliveryOutcomeTestApi.NOTE);
        notifications.runOnce(t0());
        var after = statuses(read(r.tracking()));
        assertThat(after).as("existing numbers never shift").containsAllEntriesOf(before)
                .containsEntry(FAILED_ATTEMPT + "/SMS#2", "SENT").containsEntry(FAILED_ATTEMPT + "/EMAIL#2", "SENT")
                .hasSize(11);

        // Order R-prime: occurrences 1 and 2 of one event and channel share updatedAt; event created_at desc decides.
        var tied = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, tied.id());
        outcomes.markFailed(assignee, tied.id(), DeliveryOutcomeTestApi.NOTE);
        outcomes.retried(moderator, tied.id(), assignee);
        notifications.drain();
        notifications.assertEventTimesAdvance(tied.tracking());
        // drain() records its passes a day or more ahead, so the tie lies beyond every pass time.
        Instant tie = t0().plus(Duration.ofDays(30));
        notifications.setUpdatedAt(tied.tracking(), OUT, 1, "SMS", tie);
        notifications.setUpdatedAt(tied.tracking(), OUT, 2, "SMS", tie);
        assertThat(NotificationTestApi.tripleNames(read(tied.tracking())).subList(0, 2))
                .containsExactly(OUT + "/SMS#2", OUT + "/SMS#1");

        // Order R-triple-prime: the email is removed before the second Out fans out and restored before the third.
        var k = notifications.customer(true);
        var third = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, k.actor(), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, third.id());
        notifications.runOnce(t0());
        outcomes.markFailed(assignee, third.id(), DeliveryOutcomeTestApi.NOTE);
        notifications.runOnce(t0());
        notifications.changeContacts(k, null, k.mobile());
        outcomes.retried(moderator, third.id(), assignee);
        notifications.runOnce(t0());
        outcomes.markFailed(assignee, third.id(), DeliveryOutcomeTestApi.NOTE);
        notifications.changeContacts(k, k.email(), k.mobile());
        outcomes.retried(moderator, third.id(), assignee);
        notifications.runOnce(t0());
        notifications.assertEventTimesAdvance(third.tracking());
        var thirdBody = read(third.tracking());
        assertThat(occurrences(thirdBody, OUT, "EMAIL")).containsExactlyInAnyOrder(1, 3);
        assertThat(occurrences(thirdBody, OUT, "SMS")).containsExactlyInAnyOrder(1, 2, 3);

        // IT-52-01q: Delivered and Returned Orders, then a guest Delivered Order (SMS only).
        notifications.drain();
        var delivered = outcomes.outOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        assertThat(outcomes.delivered(assignee.session(), delivered.id(), review.version(delivered.id()))
                .statusCode()).isEqualTo(200);
        ControlledNotificationProviders.script("SMS", REJECT);
        assertThat(notifications.driveToTerminal(delivered.tracking(), "ORDER_DELIVERED", "SMS", t0()).getLast()
                .state()).isEqualTo("FAILED");
        var deliveredBody = read(delivered.tracking());
        assertThat(message(deliveredBody, "ORDER_DELIVERED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED").containsEntry("occurrence", 1);
        assertThat(message(deliveredBody, "ORDER_DELIVERED", "EMAIL")).containsEntry("status", "SENT");
        assertThat(listed(delivered.tracking())).isTrue();
        notifications.drain();

        var returned = outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, api.actor("CUSTOMER"), moderator, assignee);
        notifications.drain();
        assertThat(outcomes.returned(moderator, returned.id(), review.version(returned.id())).statusCode())
                .isEqualTo(200);
        ControlledNotificationProviders.script("SMS", UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN);
        assertThat(notifications.driveToTerminal(returned.tracking(), "ORDER_RETURNED", "SMS", t0()).getLast()
                .state()).isEqualTo("UNKNOWN");
        assertThat(message(read(returned.tracking()), "ORDER_RETURNED", "SMS")).containsEntry("status", "UNCERTAIN")
                .containsEntry("reason", null);
        assertThat(listed(returned.tracking())).isTrue();
        notifications.drain();

        var guest = outcomes.outOrder(DispatchTestApi.Kind.PLAIN, null, moderator, assignee);
        notifications.drain();
        assertThat(outcomes.delivered(assignee.session(), guest.id(), review.version(guest.id())).statusCode())
                .isEqualTo(200);
        notifications.drain();
        assertThat(NotificationTestApi.tripleNames(read(guest.tracking()))).as("a guest Delivered Order: SMS only")
                .contains("ORDER_DELIVERED/SMS#1").doesNotContain("ORDER_DELIVERED/EMAIL#1");
    }

    // IT-52-02a, b, f, g: one journey of one Order.
    @Test
    @DisplayName("IT-52-02a/b/f/g @cross-25-52 retries used up on a placed Order: failure shown, Order and money unchanged")
    void retriesUsedUpKeepThePlacedOrder() throws Exception {
        var customer = notifications.customer(true);
        var placed = notifications.accountOrder(customer.actor());
        UUID placedId = notifications.orderId(placed.tracking());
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

        // Staff confirm the affected Order; the failure stays shown and listed.
        version = version(placedId);
        var confirmed = StaffOrderIT.detail(checkout.staffConfirm(moderator, placedId, Map.of("version", version)));
        assertThat(confirmed).containsEntry("status", "CONFIRMED");
        notifications.runOnce(t0());
        assertThat(notifications.delivery(placed.tracking(), "ORDER_CONFIRMED", "EMAIL").state()).isEqualTo("SENT");

        body = notifications.staffMessages(moderator, placedId);
        assertThat(message(body, "ORDER_CONFIRMED", "EMAIL")).containsEntry("status", "SENT");
        assertThat(message(body, "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "RETRIES_USED");
        assertThat(notifications.listed(moderator, placed.tracking())).isTrue();

        // A terminal delivery stays terminal: a later pass makes no call and changes no row.
        var terminal = notifications.delivery(placed.tracking(), "SMS");
        int calls = ControlledNotificationProviders.calls(terminal.dedupeKey()).size();
        var rows = notifications.deliveryFingerprint(placed.tracking());

        notifications.runOnce(t0().plus(Duration.ofDays(1)));

        assertThat(ControlledNotificationProviders.calls(terminal.dedupeKey())).hasSize(calls);
        assertThat(notifications.deliveryFingerprint(placed.tracking())).isEqualTo(rows);

        // A follow-up keeps the Order: same version, no History line, delivery unchanged.
        before = notifications.orderSide(placedId);
        version = version(placedId);
        var deliveries = notifications.deliveryFingerprint(placed.tracking(), false);
        calls = ControlledNotificationProviders.calls().size();

        body = notifications.followUp(moderator, placedId, triples("ORDER_PLACED/SMS"));

        assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        assertThat(notifications.orderSide(placedId)).isEqualTo(before);
        assertThat(version(placedId)).isEqualTo(version);
        assertThat(notifications.deliveryFingerprint(placed.tracking(), false)).isEqualTo(deliveries);
        assertThat(ControlledNotificationProviders.calls()).as("a follow-up never sends").hasSize(calls);
        assertThat(notifications.listed(moderator, placed.tracking())).isFalse();
    }

    // IT-52-02c, d, e
    @Test
    @DisplayName("IT-52-02c/d/e @cross-37-52 @cross-40-52 @cross-30-52 a failed message leaves the Order as it was")
    void aFailedMessageLeavesTheOrderAsItWas() throws Exception {
        assertAll(this::aRejectedOrderKeepsItsReview, this::aDispatchedOrderKeepsItsSnapshot,
                this::aGuestOrderKeepsItsAccess);
    }

    /** A rejected Order stays {@code CANCELLED} with its review when its message fails. */
    private void aRejectedOrderKeepsItsReview() throws Exception {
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
    }

    /** A dispatched Order keeps its revision, time, assignment and delivery item when its message fails. */
    private void aDispatchedOrderKeepsItsSnapshot() throws Exception {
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
    }

    /** A guest Order's failed message is not shown to the guest; access unchanged. */
    private void aGuestOrderKeepsItsAccess() throws Exception {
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
    }

    // IT-52-03
    @Test
    @Tag("security")
    @DisplayName("IT-52-03 @cross-13-52 @cross-32-52 @cross-45-52 bodies and logs carry no payload, contact or secret")
    void bodiesAndLogsCarryNoSecret(CapturedOutput output) throws Exception {
        checkout.setPasswordEmail(true);
        String product = checkout.product("12.00");

        // G: Ticket 32 password email sent, Ticket 45 password regenerated, then its SMS refused.
        var guest = GuestPasswordEmailIT.place(checkout, product, GuestPasswordEmailIT.email());
        UUID guestId = notifications.orderId(guest.tracking());
        assertThat(GuestPasswordEmailIT.send(checkout, guest, UUID.randomUUID()).statusCode()).isEqualTo(200);
        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(moderator, guestId,
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), 1, List.of("PRODUCTS", "ADDRESS"), "VERIFIED",
                        NOTE)));
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(guest.tracking(), "SMS").state()).isEqualTo("FAILED");

        // H: its password email refused by the provider; its SMS sent. A password email never lists an Order.
        var quiet = GuestPasswordEmailIT.place(checkout, product, GuestPasswordEmailIT.email());
        // reset() clears the recorded calls: keep each batch so G's SMS and the password emails are scanned too.
        var calls = new ArrayList<>(ControlledNotificationProviders.calls());
        ControlledNotificationProviders.reset();
        ControlledNotificationProviders.script("EMAIL", REJECT);
        assertThat(GuestPasswordEmailIT.send(checkout, quiet, UUID.randomUUID()).statusCode()).isEqualTo(200);
        calls.addAll(ControlledNotificationProviders.calls());
        ControlledNotificationProviders.reset();
        notifications.runOnce(t0());

        // K: an account Order with email: SMS uncertain, EMAIL refused.
        var customer = notifications.customer(true);
        var account = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("SMS", UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN);
        ControlledNotificationProviders.script("EMAIL", REJECT);
        notifications.driveToTerminal(account.tracking(), "SMS", t0());
        UUID accountId = notifications.orderId(account.tracking());

        // F: a followed-up refusal. R: a delivery still waiting for its retry.
        var followed = notifications.guestOrder();
        UUID followedId = notifications.orderId(followed.tracking());
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertThat(message(notifications.followUp(moderator, followedId, triples("ORDER_PLACED/SMS")),
                "ORDER_PLACED", "SMS").get("followedUp")).as("F is followed up").isNotNull();
        var retrying = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(retrying.tracking(), "SMS").state()).isEqualTo("PENDING");

        calls.addAll(ControlledNotificationProviders.calls());
        assertThat(calls).as("G's SMS and both password emails are among the scanned calls")
                .filteredOn(call -> call.channel().equals("EMAIL")).hasSizeGreaterThanOrEqualTo(2);
        var secrets = new ArrayList<String>();
        for (var call : calls) {
            secrets.add(call.dedupeKey());
            secrets.add(call.recipient());
            if (call.subject() != null) secrets.add(call.subject());
            call.text().lines().filter(line -> line.length() >= 12).forEach(secrets::add);
        }
        secrets.addAll(secretForms(guest.password()));
        secrets.addAll(secretForms(regenerated.password()));
        secrets.addAll(List.of(guest.email(), quiet.email(), customer.email(), customer.mobile(),
                "880" + customer.mobile().substring(1), customer.actor().userId().toString(), customer.actor().username(), account.tracking(),
                guest.tracking(), quiet.tracking(), followed.tracking(), retrying.tracking(), NOTE));

        var guestBody = notifications.messagesResponse(moderator, guestId);
        assertThat(NotificationTestApi.messagesBody(guestBody)).containsEntry("totalItems", 1);
        var quietBody = notifications.messagesResponse(moderator, notifications.orderId(quiet.tracking()));
        assertThat(message(NotificationTestApi.messagesBody(quietBody), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "SENT");
        var accountBody = notifications.messagesResponse(admin, accountId);
        assertThat(message(NotificationTestApi.messagesBody(accountBody), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "UNCERTAIN");
        var followedBody = notifications.messagesResponse(moderator, followedId);
        assertThat(message(NotificationTestApi.messagesBody(followedBody), "ORDER_PLACED", "SMS").get("followedUp"))
                .isNotNull();
        var retryingBody = notifications.messagesResponse(moderator, notifications.orderId(retrying.tracking()));
        assertThat(message(NotificationTestApi.messagesBody(retryingBody), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "PENDING").containsEntry("attempts", 1);
        // A query string on the per-Order read is ignored: the same body, no extra field.
        var withQuery = api.send("GET", NotificationTestApi.messagesPath(guestId) + "?include=payload", moderator, null);
        NotificationTestApi.messagesBody(withQuery);
        assertThat(withQuery.body()).as("?include=payload").isEqualTo(guestBody.body());
        var list = notifications.affectedResponse(moderator, "?messages=FAILED&page=0");
        for (var response : List.of(guestBody, quietBody, accountBody, followedBody, retryingBody)) {
            assertOmits(response, secrets);
            assertThat(response.body()).doesNotContainIgnoringCase("exception").doesNotContain("provider");
        }
        assertOmits("failed list", list.body(), secrets.stream().filter(secret -> !secret.startsWith("MW-")).toList());
        assertThat(notifications.listed(moderator, guest.tracking())).isTrue();
        assertThat(notifications.listed(moderator, quiet.tracking())).as("a password email never lists").isFalse();
        assertThat(notifications.listed(moderator, account.tracking())).isTrue();

        String logs = output.getAll();
        assertThat(logs).contains("\"message\":\"HTTP response status=");
        var logSecrets = new ArrayList<>(secrets);
        logSecrets.addAll(List.of(moderator.username(), admin.username(), quiet.tracking()));
        assertOmits("logs", logs, logSecrets);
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

    /** Drives the {@code occurrence}-th {@code event} SMS to {@code FAILED}/{@code REJECTED}; EMAIL is accepted. */
    private void refuseSms(String tracking, String event, int occurrence) throws Exception {
        ControlledNotificationProviders.script("SMS", REJECT);
        assertThat(notifications.driveToTerminal(tracking, event, occurrence, "SMS", t0()).getLast().state())
                .isEqualTo("FAILED");
    }

    private static Map<String, Object> statuses(Map<String, Object> body) {
        var statuses = new java.util.LinkedHashMap<String, Object>();
        for (var item : items(body, "items")) {
            statuses.put(item.get("event") + "/" + item.get("channel") + "#" + item.get("occurrence"),
                    item.get("status"));
        }
        return statuses;
    }

    private static List<Object> occurrences(Map<String, Object> body, String event, String channel) {
        return items(body, "items").stream().filter(item -> event.equals(item.get("event"))
                && channel.equals(item.get("channel"))).map(item -> item.get("occurrence")).toList();
    }

    private static List<String> pairs(Map<String, Object> body) {
        return items(body, "items").stream().map(item -> item.get("event") + "/" + item.get("channel")).toList();
    }

    private Instant createdAt(String tracking, String eventType) throws Exception {
        return api.database().single("SELECT e.created_at FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND e.event_type = ?", OffsetDateTime.class, tracking, eventType)
                .toInstant();
    }

    private static List<String> trackings(Map<String, Object> page) {
        return items(page, "items").stream().map(item -> (String) item.get("trackingNumber")).toList();
    }

    /** The prepared statements of one failed-list request, which must answer {@code 200}. */
    private long listStatements(String label, int page) throws Exception {
        statistics.clear();
        var response = notifications.affectedResponse(moderator, "?messages=FAILED&page=" + page);
        long count = statistics.getPrepareStatementCount();
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        assertThat(count).as("%s: statements are counted by Hibernate Statistics", label).isPositive();
        return count;
    }

    private static String withoutRequestId(HttpResponse<String> response) {
        return response.body().replaceAll("\"requestId\":\"[^\"]*\"", "\"requestId\":\"\"");
    }

    private long version(UUID id) throws Exception { return review.version(id.toString()); }

    /** The Customer's or guest's own view answers as before and carries no message failure. */
    private void assertNoFailureShownToTheCustomer(ManualReviewTestApi.Placed order) throws Exception {
        var view = review.customerView(order);
        assertThat(view.statusCode()).isEqualTo(200);
        for (String word : FAILURE_WORDS) assertThat(view.body()).doesNotContain(word);
    }
}
