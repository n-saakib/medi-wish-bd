package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT-26-03 (R1): a checkout that rolls back sends nothing and leaves no intent, and a failed send never
 * touches the Order. Delivery-side states and timing are IT-26-04's; this class asserts the Order side.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationRegressionIT {
    private static final String MARKER = "Rollback Marker";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-26-03a
    @Test
    @DisplayName("IT-26-03a @cross-25-26 a checkout rolled back at commit, a refusal and a replay add no intent or send")
    void aRolledBackCheckoutSendsNothing() throws Exception {
        var base = notifications.guestOrder();
        Instant t0 = t0();
        notifications.runOnce(t0);
        assertThat(notifications.delivery(base.tracking(), "SMS").state()).isEqualTo("SENT");
        var baseline = counts();
        int baselineCalls = ControlledNotificationProviders.calls().size();

        var address = CheckoutApi.address();
        address.put("recipientName", MARKER);
        String markerMobile = (String) address.get("mobile");
        try (var rollback = notifications.withRollbackTrigger(MARKER)) {
            var failed = checkout.placeGuest(base.guest(), with(base.body(), "address", address));
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(MARKER, markerMobile));
        }
        assertError(checkout.placeGuest(base.guest(), with(base.body(), "expectedTotal", "1.00")), 409,
                "CHECKOUT_CHANGED");
        var conflict = new LinkedHashMap<>(base.body());
        conflict.put("address", CheckoutApi.address());
        var conflicted = checkout.placeGuest(base.guest(), conflict);
        assertThat(conflicted.statusCode()).isEqualTo(409);
        assertThat(json(conflicted)).containsEntry("code", "PLACEMENT_CONFLICT");
        var replay = CheckoutApi.placed(notifications.replay(base), 200, false);
        assertThat(CheckoutApi.trackingNumber(replay)).isEqualTo(base.tracking());

        notifications.runOnce(t0.plusSeconds(1));

        assertThat(counts()).isEqualTo(baseline);
        assertThat(ControlledNotificationProviders.calls()).as("no call for the refusals or the replay")
                .hasSize(baselineCalls);
        assertThat(ControlledNotificationProviders.calls()).extracting(ControlledNotificationProviders.Call::recipient)
                .doesNotContain(markerMobile);
    }

    // IT-26-03b
    @Test
    @DisplayName("IT-26-03b @cross-25-26 a rejected or exhausted send keeps its Order; the next Order still sends")
    void aFailedSendKeepsTheOrder() throws Exception {
        var rejected = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertTerminalNotSent(rejected);

        var exhausted = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE);
        notifications.driveToTerminal(exhausted.tracking(), "SMS", t0());
        assertTerminalNotSent(exhausted);

        notifications.assertOrderKept(rejected);
        notifications.assertOrderKept(exhausted);

        var accepted = notifications.guestOrder();
        notifications.runOnce(t0());
        assertThat(notifications.delivery(accepted.tracking(), "SMS").state()).isEqualTo("SENT");
    }

    private void assertTerminalNotSent(NotificationTestApi.Placed order) throws Exception {
        assertThat(notifications.delivery(order.tracking(), "SMS").state()).isNotIn("PENDING", "SENDING", "SENT");
    }

    private List<Long> counts() throws Exception {
        return List.of(checkout.count("orders"), checkout.count("outbox_events"),
                checkout.count("notification_deliveries"));
    }

    private static Map<String, Object> with(Map<String, Object> body, String key, Object value) {
        var changed = new LinkedHashMap<>(body);
        changed.put("placementId", UUID.randomUUID());
        changed.put(key, value);
        return changed;
    }
}
