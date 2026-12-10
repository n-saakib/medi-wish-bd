package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.passwordEmail;
import static bd.mediwish.catalog.GuestPasswordEmailIT.emailCalls;
import static bd.mediwish.catalog.GuestPasswordEmailIT.outcome;
import static bd.mediwish.catalog.GuestPasswordEmailIT.place;
import static bd.mediwish.catalog.GuestPasswordEmailIT.send;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 32 R1: the option leaves Ticket 26 notifications alone, and the send reaches no address but the one stored on
 * the Order. With the option off an account placement still gets its SMS and EMAIL and a guest (even with a checkout
 * email) only its SMS, sent by the real worker; toggling writes no delivery row; a body naming an address, or carrying
 * only a known placement id or command id, is refused without any provider call.
 */
@Tag("integration")
@Tag("regression")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestPasswordEmailRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        api.application().restart(Map.of("app.notifications.worker-enabled", "true",
                "app.notifications.poll-interval", "PT0.5S"));
        api.today(DiscountTestApi.TODAY);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    // IT-32: R1
    @Test
    @DisplayName("R1 with the option off, account Orders still get SMS and EMAIL and guests only SMS; toggling writes none")
    void theOptionLeavesOrderNotificationsAlone() throws Exception {
        checkout.setPasswordEmail(false);
        var customer = notifications.customer(true);
        var account = notifications.accountOrder(customer.actor());
        var guest = place(checkout, product, GuestPasswordEmailIT.email());

        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        while (!(sent(account.tracking(), 2) && sent(guest.tracking(), 1)) && System.nanoTime() < deadline) {
            Thread.sleep(100);
        }
        assertThat(notifications.deliveries(account.tracking())).extracting(NotificationTestApi.Delivery::channel)
                .containsExactly("SMS", "EMAIL");
        assertThat(sent(account.tracking(), 2)).as("account SMS and EMAIL SENT").isTrue();
        assertThat(notifications.deliveries(guest.tracking())).extracting(NotificationTestApi.Delivery::channel)
                .as("a guest checkout email adds no EMAIL delivery").containsExactly("SMS");
        assertThat(sent(guest.tracking(), 1)).as("guest SMS SENT").isTrue();
        assertThat(emailCalls()).extracting(ControlledNotificationProviders.Call::recipient)
                .containsExactly(customer.email()).doesNotContain(guest.email());

        settle();
        var deliveries = deliveryRows();
        for (boolean enabled : List.of(true, false, true, false)) {
            checkout.setPasswordEmail(enabled);
            assertThat(deliveryRows()).as("toggling writes no delivery").isEqualTo(deliveries);
        }
    }

    // IT-32: R1
    @Test
    @DisplayName("R1 a body naming an address, or only a known id, sends nothing; the stored address is the only one")
    void noBodyChoosesTheAddressAndAKnownIdAloneSendsNothing() throws Exception {
        checkout.setPasswordEmail(true);
        var order = place(checkout, product, GuestPasswordEmailIT.email());
        UUID command = UUID.randomUUID();
        var valid = passwordEmail(command, order.tracking(), order.password());
        for (String key : List.of("email", "to", "recipient", "address", "placementId")) {
            var extra = new LinkedHashMap<>(valid);
            extra.put(key, "attacker@example.test");
            assertError(checkout.sendPasswordEmail(order.guest(), extra), 400, "INVALID_REQUEST");
        }
        assertError(checkout.sendPasswordEmail(order.guest(), Map.of("placementId", order.body().get("placementId"))),
                400, "INVALID_REQUEST");
        assertError(checkout.sendPasswordEmail(order.guest(), Map.of("commandId", command)), 400, "INVALID_REQUEST");
        assertError(checkout.sendPasswordEmail(order.guest(),
                Map.of("commandId", command, "trackingNumber", order.tracking())), 400, "INVALID_REQUEST");
        assertThat(emailCalls()).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM guest_password_emails WHERE id = ?", Long.class,
                command)).isZero();

        assertThat(outcome(send(checkout, order, command))).containsEntry("outcome", "SENT");
        // The command id is known now; without the placing session it opens nothing and sends nothing.
        assertError(checkout.sendPasswordEmail(checkout.guest(), valid), 401, "AUTHENTICATION_FAILED");
        assertError(checkout.sendPasswordEmail(order.guest(), Map.of("commandId", command)), 400, "INVALID_REQUEST");
        assertThat(emailCalls()).extracting(ControlledNotificationProviders.Call::recipient)
                .containsExactly(order.email());
    }

    private boolean sent(String tracking, int count) throws Exception {
        var deliveries = notifications.deliveries(tracking);
        return deliveries.size() == count && deliveries.stream().allMatch(d -> d.state().equals("SENT"));
    }

    /** Waits until the worker has fanned every event and finished every delivery, so the rows hold still. */
    private void settle() throws Exception {
        String open = "SELECT (SELECT count(*) FROM notification_deliveries WHERE state IN ('PENDING', 'SENDING')) "
                + "+ (SELECT count(*) FROM outbox_events e "
                + "WHERE e.event_type IN ('ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY', "
                + "'ORDER_DELIVERED', 'ORDER_DELIVERY_FAILED', 'ORDER_RETURNED') "
                + "AND NOT EXISTS (SELECT 1 FROM notification_deliveries d "
                + "WHERE d.outbox_event_id = e.id))";
        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        while (api.database().single(open, Long.class) > 0 && System.nanoTime() < deadline) Thread.sleep(100);
        assertThat(api.database().single(open, Long.class)).as("open notification work").isZero();
    }

    private List<String> deliveryRows() throws Exception {
        return api.database().query("SELECT d::text FROM notification_deliveries d ORDER BY 1", r -> r.getString(1));
    }
}
