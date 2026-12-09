package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/**
 * Ticket 37 IT-37-07 (C10; AC3) on real PostgreSQL, worker off: a rejection writes one {@code ORDER_REJECTED} outbox
 * row and nothing else does (a, b); Ticket 26's worker sends it on the {@code ORDER_PLACED} channels (c) with the
 * exact texts and the reason read at send time from {@code order_reviews} (d); one notice per Order (e). Each case
 * delivers the fixture's placement notices first, then rejects, then runs one worker pass and asserts only the
 * {@code ORDER_REJECTED} deliveries.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-37-07 durable rejection notice (@cross-26-37)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewNotificationIT {
    private static final String REASON = "Synthetic: prescription missing";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi reviews;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        reviews = new ManualReviewTestApi(checkout);
        moderator = api.actor("MODERATOR");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-37-07: row a
    @Test
    void aRejectionWritesOneIntentWhoseReasonIsReadAtSendTime() throws Exception {
        assertThat(api.database().query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = 'outbox_events'", row -> row.getString(1), api.database().schema()))
                .as("the outbox row carries no reason").doesNotContain("reason");
        var customer = notifications.customer(true);
        var order = reviews.flagged(customer.actor());
        notifications.drain();
        reject(order, REASON);
        assertThat(reviews.outboxEvents(order.id())).containsExactly("ORDER_PLACED", "ORDER_REJECTED");
        // Test-only: change the stored reason after the intent is written; the notice must carry the new text.
        String updated = REASON + " (updated)";
        assertThat(api.database().update("UPDATE order_reviews SET reason = ? WHERE order_id = ? "
                + "AND decision = 'REJECTED'", updated, UUID.fromString(order.id()))).isOne();

        notifications.runOnce(t0());
        var deliveries = NotificationTestApi.deliveries(api.database(), order.tracking(), "ORDER_REJECTED");
        assertThat(deliveries).extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS", "EMAIL");
        assertThat(deliveries).allSatisfy(delivery -> {
            assertThat(delivery.state()).isEqualTo("SENT");
            assertThat(delivery.attempts()).isOne();
        });
        assertThat(ControlledNotificationProviders.calls()).hasSize(2)
                .allSatisfy(call -> assertThat(call.text()).endsWith("Reason: " + updated));
    }

    // IT-37-07: row b (owner OQ6)
    @Test
    void approvalsAndRefusedStaleOrReplayedCommandsWriteNoIntent() throws Exception {
        var flagged = reviews.flagged(notifications.customer(true).actor());
        var plain = reviews.plain(null);
        var outbox = List.of(reviews.outboxEvents(flagged.id()), reviews.outboxEvents(plain.id()));
        long version = reviews.version(flagged.id());

        assertThat(reviews.approve(moderator, flagged.id(), version).statusCode()).isEqualTo(200);
        assertError(reviews.approve(moderator, flagged.id(), version), 409, "STALE_UPDATE");          // replay
        assertError(reviews.reject(moderator, flagged.id(), version, REASON), 409, "STALE_UPDATE");   // stale
        assertError(reviews.reject(moderator, flagged.id(), version + 1, REASON), 409, "STALE_UPDATE"); // approved
        assertError(reviews.reject(moderator, plain.id(), reviews.version(plain.id()), REASON), 409,
                "STALE_UPDATE");                                                                    // not required
        assertError(reviews.approve(moderator, plain.id(), reviews.version(plain.id())), 409, "STALE_UPDATE");

        assertThat(List.of(reviews.outboxEvents(flagged.id()), reviews.outboxEvents(plain.id()))).isEqualTo(outbox);
    }

    // IT-37-07: row c (owner OQ1: the ORDER_PLACED channels)
    @Test
    void theNoticeGoesOnThePlacementChannels() throws Exception {
        var withEmail = notifications.customer(true);
        var withoutEmail = notifications.customer(false);
        var removed = notifications.customer(true);
        var accountWithEmail = reviews.flagged(withEmail.actor());
        var accountWithoutEmail = reviews.flagged(withoutEmail.actor());
        var guestWithEmail = reviews.flagged(null);
        var guestWithoutEmail = reviews.flagged(null);
        var emailRemoved = reviews.flagged(removed.actor());
        // Ticket 32's checkout email, seeded by SQL: the channel rule must not use it.
        api.database().update("UPDATE orders SET guest_email = ? WHERE id = ?::uuid",
                "guest." + UUID.randomUUID().toString().substring(0, 8) + "@example.test", guestWithEmail.id());
        notifications.drain();
        for (var order : List.of(accountWithEmail, accountWithoutEmail, guestWithEmail, guestWithoutEmail,
                emailRemoved)) {
            reject(order, REASON);
        }
        notifications.changeContacts(removed, null, removed.mobile());
        notifications.runOnce(t0());

        assertChannels(accountWithEmail, withEmail.email());
        assertChannels(accountWithoutEmail, null);
        assertChannels(guestWithEmail, null);
        assertChannels(guestWithoutEmail, null);
        assertChannels(emailRemoved, null);
    }

    // IT-37-07: row d (owner OQ3)
    @Test
    void theTextsAreExactAndCarryTheReasonVerbatim() throws Exception {
        var customer = notifications.customer(true);
        String reason = "Synthetic: the doctor's note {0} isn't legible\nPlease order again";
        String bangla = "সিন্থেটিক: প্রেসক্রিপশন পাওয়া যায়নি";
        var latin = reviews.flagged(customer.actor());
        var bengali = reviews.flagged(customer.actor());
        notifications.drain();
        reject(latin, "  " + reason + "  ");
        reject(bengali, bangla);
        notifications.runOnce(t0());

        for (var entry : Map.of(latin, reason, bengali, bangla).entrySet()) {
            var order = entry.getKey();
            String body = "Medi Wish: your order " + order.tracking()
                    + " was not approved and has been cancelled. Reason: " + entry.getValue();
            var sms = notifications.delivery(order.tracking(), "ORDER_REJECTED", "SMS");
            var email = notifications.delivery(order.tracking(), "ORDER_REJECTED", "EMAIL");
            assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).singleElement().satisfies(call -> {
                assertThat(call.text()).isEqualTo(body);
            });
            assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).singleElement().satisfies(call -> {
                assertThat(call.recipient()).isEqualTo(customer.email());
                assertThat(call.subject()).isEqualTo("Your Medi Wish order " + order.tracking() + " was not approved");
                assertThat(call.text()).isEqualTo(body);
            });
        }
        assertThat(ControlledNotificationProviders.calls()).hasSize(4).allSatisfy(call -> {
            assertThat(call.text()).doesNotContain(moderator.username(), customer.password())
                    .doesNotContainIgnoringCase("refund");
        });
    }

    // IT-37-07: row e
    @Test
    void oneNoticePerOrder() throws Exception {
        var order = reviews.flagged(null);
        long version = reviews.version(order.id());
        reject(order, REASON);
        assertError(reviews.reject(moderator, order.id(), version + 1, REASON), 409, "STALE_UPDATE");
        var duplicate = catchThrowableOfType(SQLException.class, () -> api.database().update(
                "INSERT INTO outbox_events (id, event_type, order_id, created_at) VALUES (?, 'ORDER_REJECTED', "
                        + "?::uuid, now())", UUID.randomUUID(), order.id()));
        assertThat((Throwable) duplicate).isNotNull();
        assertThat(duplicate.getSQLState()).isEqualTo("23505");
        assertThat(duplicate.getMessage()).contains("uk_outbox_events_order");
        assertThat(reviews.outboxEvents(order.id()).stream().filter("ORDER_REJECTED"::equals).count()).isOne();
    }

    private void reject(ManualReviewTestApi.Placed order, String reason) throws Exception {
        assertThat(reviews.reject(moderator, order.id(), reviews.version(order.id()), reason).statusCode())
                .as("reject").isEqualTo(200);
    }

    /** SMS to the delivery mobile, plus an email to {@code email} when given; each sent once. */
    private void assertChannels(ManualReviewTestApi.Placed order, String email) throws Exception {
        var deliveries = NotificationTestApi.deliveries(api.database(), order.tracking(), "ORDER_REJECTED");
        assertThat(deliveries).extracting(NotificationTestApi.Delivery::channel)
                .isEqualTo(email == null ? List.of("SMS") : List.of("SMS", "EMAIL"));
        String mobile = api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class,
                order.id());
        for (var delivery : deliveries) {
            assertThat(delivery.state()).isEqualTo("SENT");
            assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).singleElement()
                    .extracting(ControlledNotificationProviders.Call::recipient)
                    .isEqualTo(delivery.channel().equals("SMS") ? mobile : email);
        }
    }
}
