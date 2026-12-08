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
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.NotificationTestApi.channels;
import static bd.mediwish.catalog.NotificationTestApi.delivery;
import static bd.mediwish.catalog.NotificationTestApi.event;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT-26-01 (contract and acceptance): a committed Order produces its English notifications through the
 * controlled providers, SMS to the Order's delivery mobile and email to the account's current email at send time, with
 * the exact status key set and no Guest Access Password. Processing never changes {@code orders}, {@code order_lines}
 * or {@code outbox_events}. Row f uses the real {@code capture} adapter in a second process.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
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

    // IT-26-01a
    @Test
    @DisplayName("IT-26-01a @cross-25-26 a guest Order is QUEUED, then one English SMS without the password is SENT")
    void aGuestOrderSendsOneEnglishSmsToItsDeliveryMobile() throws Exception {
        var order = notifications.guestOrder();
        var queued = event(notifications.status(moderator, order.tracking()));
        assertThat(queued).containsEntry("state", "QUEUED").containsEntry("deliveries", List.of());
        var rows = checkout.fingerprint();

        notifications.runOnce(t0());

        var status = notifications.status(moderator, order.tracking());
        assertThat(event(status)).containsEntry("state", "PROCESSED");
        assertThat(channels(status)).containsExactly("SMS");
        var sms = delivery(status, "SMS");
        assertThat(sms).containsEntry("state", "SENT").containsEntry("attempts", 1).containsEntry("outcome", null)
                .containsEntry("nextAttemptAt", null);
        assertThat(NotificationTestApi.instant(sms.get("updatedAt"))).isNotNull();
        var call = onlyCall(notifications.delivery(order.tracking(), "SMS").dedupeKey());
        assertThat(call.channel()).isEqualTo("SMS");
        assertThat(call.recipient()).isEqualTo(order.mobile());
        assertThat(call.subject()).isNull();
        assertEnglish(call.text());
        assertThat(call.text()).contains(order.tracking(), order.total());
        assertOmits("SMS text", call.text(), secretForms(order.password()));
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-26-01b
    @Test
    @DisplayName("IT-26-01b @cross-11-26 an account Order with an unverified email sends SMS and email with distinct keys")
    void anAccountOrderWithAnEmailSendsSmsAndEmail() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        var rows = checkout.fingerprint();

        notifications.runOnce(t0());

        var status = notifications.status(moderator, order.tracking());
        assertThat(channels(status)).containsExactly("SMS", "EMAIL");
        for (String channel : List.of("SMS", "EMAIL")) {
            assertThat(delivery(status, channel)).as(channel).containsEntry("state", "SENT").containsEntry("attempts", 1);
        }
        var sms = onlyCall(notifications.delivery(order.tracking(), "SMS").dedupeKey());
        var email = onlyCall(notifications.delivery(order.tracking(), "EMAIL").dedupeKey());
        assertThat(sms.dedupeKey()).isNotEqualTo(email.dedupeKey());
        assertThat(sms.recipient()).isEqualTo(order.mobile());
        assertThat(email.channel()).isEqualTo("EMAIL");
        assertThat(email.recipient()).isEqualTo(customer.email());
        assertEnglish(email.subject());
        assertEnglish(email.text());
        assertThat(email.subject()).contains(order.tracking());
        assertThat(email.text()).contains(order.tracking(), order.total());
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-26-01c
    @Test
    @DisplayName("IT-26-01c an account Order without an email sends SMS only")
    void anAccountOrderWithoutAnEmailSendsSmsOnly() throws Exception {
        var customer = notifications.customer(false);
        var order = notifications.accountOrder(customer.actor());
        var rows = checkout.fingerprint();

        notifications.runOnce(t0());

        var status = notifications.status(moderator, order.tracking());
        assertThat(channels(status)).containsExactly("SMS");
        assertThat(delivery(status, "SMS")).containsEntry("state", "SENT");
        assertThat(ControlledNotificationProviders.calls()).extracting(ControlledNotificationProviders.Call::channel)
                .doesNotContain("EMAIL");
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-26-01d
    @Test
    @DisplayName("IT-26-01d @cross-11-26 the email goes to the address current at send time; SMS to the Order mobile")
    void anEmailChangedBeforeTheResendGoesToTheNewAddress() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        var rows = checkout.fingerprint();
        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE, ACCEPT);
        Instant t0 = t0();

        notifications.runOnce(t0);
        String newEmail = "changed." + PublicCatalogIT.token() + "@example.test";
        String newMobile = NotificationTestApi.mobile("018");
        notifications.changeContacts(customer, newEmail, newMobile);
        notifications.runOnce(t0.plus(notifications.backoff(1)));

        var email = notifications.delivery(order.tracking(), "EMAIL");
        assertThat(email.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey()))
                .extracting(ControlledNotificationProviders.Call::recipient)
                .containsExactly(customer.email(), newEmail);
        var sms = onlyCall(notifications.delivery(order.tracking(), "SMS").dedupeKey());
        assertThat(sms.recipient()).isEqualTo(order.mobile()).isNotIn(customer.mobile(), newMobile);
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-26-01e
    @Test
    @DisplayName("IT-26-01e an email removed after fan-out fails as NO_RECIPIENT without a second call")
    void anEmailRemovedAfterFanOutFailsWithoutACall() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        var rows = checkout.fingerprint();
        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE, ACCEPT);
        Instant t0 = t0();

        notifications.runOnce(t0);
        notifications.changeContacts(customer, null, customer.mobile());
        notifications.runOnce(t0.plus(notifications.backoff(1)));

        var status = notifications.status(moderator, order.tracking());
        assertThat(delivery(status, "EMAIL")).containsEntry("state", "FAILED").containsEntry("outcome", "NO_RECIPIENT")
                .containsEntry("nextAttemptAt", null);
        assertThat(delivery(status, "SMS")).containsEntry("state", "SENT");
        assertThat(ControlledNotificationProviders.calls(notifications.delivery(order.tracking(), "EMAIL").dedupeKey()))
                .as("only the first, unavailable email call").hasSize(1);
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-26-01f
    @Test
    @DisplayName("IT-26-01f the capture adapter writes one complete JSON file per send, without the password")
    void theCaptureAdapterWritesOneFilePerSend() throws Exception {
        var order = notifications.guestOrder();
        var rows = checkout.fingerprint();

        try (var capture = notifications.process(api.database().applicationProperties(), Map.of())) {
            NotificationTestApi.runOnce(capture, t0());
        }

        var stored = notifications.delivery(order.tracking(), "SMS");
        assertThat(stored.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(stored.dedupeKey())).as("no controlled call").isEmpty();
        var files = NotificationTestApi.captured(api.database().captureDirectory(), "SMS", stored.dedupeKey());
        assertThat(files).hasSize(1);
        var file = files.getFirst();
        assertThat(file).containsOnlyKeys("channel", "dedupeKey", "recipient", "text")
                .containsEntry("channel", "SMS").containsEntry("dedupeKey", stored.dedupeKey())
                .containsEntry("recipient", order.mobile());
        String text = (String) file.get("text");
        assertThat(text).contains(order.tracking(), order.total());
        assertOmits("capture file", text, secretForms(order.password()));
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    private static ControlledNotificationProviders.Call onlyCall(String dedupeKey) {
        var calls = ControlledNotificationProviders.calls(dedupeKey);
        assertThat(calls).hasSize(1);
        return calls.getFirst();
    }

    private static void assertEnglish(String text) {
        assertThat(text).as("English, printable ASCII").isNotBlank().matches("[\\x20-\\x7E\\r\\n]+");
        assertThat(text.toLowerCase(Locale.ROOT)).contains("order");
    }
}
