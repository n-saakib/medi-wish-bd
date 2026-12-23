package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.NotificationTestApi.channels;
import static bd.mediwish.catalog.NotificationTestApi.delivery;
import static bd.mediwish.catalog.NotificationTestApi.event;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT-26-01, IT-26-03, IT-26-04 and IT-26-06: a committed Order produces its English notifications through the
 * controlled providers, SMS to the Order's delivery mobile and email to the account's current email at send time,
 * without the Guest Access Password. Every provider script reaches its persisted state and waits as long as it should,
 * also across a restart. A rolled back checkout sends nothing, a failed send leaves its Order alone, and no secret
 * reaches logs, tables or status bodies. Row f uses the real {@code capture} adapter in a second process. Roles,
 * sessions and request shapes of the status route are in {@code RouteAccessIT} and the unit tests.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationIT {
    private static final Map<String, String> PENDING_OUTCOME = Map.of("UNAVAILABLE", "PROVIDER_UNAVAILABLE",
            "UNKNOWN", "PROVIDER_UNKNOWN", "THROW", "PROVIDER_UNKNOWN");
    private static final String MARKER = "Rollback Marker";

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

    // IT-26-01a; IT-26-04 (a second identical Order); IT-26-06 (status reads)
    @Test
    @Tag("security")
    @DisplayName("IT-26-01a @cross-25-26 a guest Order is QUEUED, then one English SMS without the password is SENT")
    void aGuestOrderSendsOneEnglishSmsToItsDeliveryMobile() throws Exception {
        var order = notifications.guestOrder();
        var second = notifications.guestOrder(order.guest(), DiscountTestApi.object(order.body().get("address")));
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
        assertThat(notifications.delivery(second.tracking(), "SMS").dedupeKey())
                .as("an equal second Order has its own key").isNotEqualTo(call.dedupeKey());
        assertThat(checkout.fingerprint()).isEqualTo(rows);

        // Both staff roles read the same body, the number matches in lower case, and refusals echo nothing.
        assertThat(notifications.status(api.actor("ADMIN"), order.tracking())).isEqualTo(status);
        assertThat(notifications.status(moderator, order.tracking().toLowerCase(Locale.ROOT))).isEqualTo(status);
        String unknown = NotificationTestApi.trackingNumber();
        var missing = notifications.statusResponse(moderator, Map.of("trackingNumber", unknown));
        assertError(missing, 404, "NOT_FOUND");
        assertOmits(missing, List.of(unknown));
        String marker = "echo" + PublicCatalogIT.token();
        var refused = notifications.statusResponse(moderator, Map.of("trackingNumber", "MW-" + marker));
        assertError(refused, 400, "INVALID_REQUEST");
        assertOmits(refused, List.of(marker));
    }

    // IT-26-01b, IT-26-01c
    @Test
    @DisplayName("IT-26-01b @cross-11-26 an account Order with an unverified email sends SMS and email with distinct keys")
    void anAccountOrderWithAnEmailSendsSmsAndEmail() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        var withoutEmail = notifications.accountOrder(notifications.customer(false).actor());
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

        var smsOnly = notifications.status(moderator, withoutEmail.tracking());
        assertThat(channels(smsOnly)).as("an account without an email").containsExactly("SMS");
        assertThat(delivery(smsOnly, "SMS")).containsEntry("state", "SENT");
        assertThat(ControlledNotificationProviders.calls()).filteredOn(call -> call.channel().equals("EMAIL"))
                .extracting(ControlledNotificationProviders.Call::dedupeKey).containsExactly(email.dedupeKey());
        assertThat(checkout.fingerprint()).isEqualTo(rows);
    }

    // IT-26-01d, IT-26-01e
    @Test
    @DisplayName("IT-26-01d @cross-11-26 the email goes to the address current at send time; SMS to the Order mobile")
    void anEmailChangedBeforeTheResendGoesToTheNewAddress() throws Exception {
        var customer = notifications.customer(true);
        var order = notifications.accountOrder(customer.actor());
        var leaving = notifications.customer(true);
        var unreachable = notifications.accountOrder(leaving.actor());
        var rows = checkout.fingerprint();
        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE, UNAVAILABLE, ACCEPT);
        Instant t0 = t0();

        notifications.runOnce(t0);
        String newEmail = "changed." + PublicCatalogIT.token() + "@example.test";
        String newMobile = NotificationTestApi.mobile("018");
        notifications.changeContacts(customer, newEmail, newMobile);
        notifications.changeContacts(leaving, null, leaving.mobile());
        notifications.runOnce(t0.plus(notifications.backoff(1)));

        var email = notifications.delivery(order.tracking(), "EMAIL");
        assertThat(email.state()).isEqualTo("SENT");
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey()))
                .extracting(ControlledNotificationProviders.Call::recipient)
                .containsExactly(customer.email(), newEmail);
        var sms = onlyCall(notifications.delivery(order.tracking(), "SMS").dedupeKey());
        assertThat(sms.recipient()).isEqualTo(order.mobile()).isNotIn(customer.mobile(), newMobile);

        // An email removed after fan-out fails without a second call.
        var status = notifications.status(moderator, unreachable.tracking());
        assertThat(delivery(status, "EMAIL")).containsEntry("state", "FAILED").containsEntry("outcome", "NO_RECIPIENT")
                .containsEntry("nextAttemptAt", null);
        assertThat(delivery(status, "SMS")).containsEntry("state", "SENT");
        assertThat(ControlledNotificationProviders.calls(
                notifications.delivery(unreachable.tracking(), "EMAIL").dedupeKey()))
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

    // IT-26-04 script rows; IT-26-03b
    @ParameterizedTest(name = "IT-26-04 {0} -> {1}/{2}")
    @Tag("recovery")
    @Tag("regression")
    @CsvSource({
            "UNAVAILABLE ACCEPT, SENT,",
            "THROW ACCEPT, SENT,",
            "UNAVAILABLE UNAVAILABLE UNAVAILABLE UNAVAILABLE UNAVAILABLE, FAILED, PROVIDER_UNAVAILABLE",
            "UNKNOWN UNKNOWN UNKNOWN UNKNOWN UNKNOWN, UNKNOWN, PROVIDER_UNKNOWN",
            "REJECT, FAILED, REJECTED"})
    void eachScriptReachesItsPersistedTerminalState(String script, String state, String outcome) throws Exception {
        String[] steps = script.split(" ");
        if (steps.length > 2) assertThat(notifications.properties().maxAttempts()).as("scripts assume 5").isEqualTo(5);
        var order = notifications.accountOrder(notifications.customer(true).actor());
        var orderSide = notifications.orderSide(notifications.orderId(order.tracking()));
        ControlledNotificationProviders.script("SMS", Arrays.stream(steps)
                .map(ControlledNotificationProviders.Step::named).toArray(ControlledNotificationProviders.Step[]::new));
        ControlledNotificationProviders.script("EMAIL", ACCEPT);
        Instant t0 = t0();

        var afterEachAttempt = notifications.driveToTerminal(order.tracking(), "SMS", t0);

        assertThat(afterEachAttempt).hasSize(steps.length);
        // The waits are 30 s, then four times longer each time.
        var due = List.of(t0.plusSeconds(30), t0.plusSeconds(150), t0.plusSeconds(630), t0.plusSeconds(2550));
        for (int i = 0; i < afterEachAttempt.size() - 1; i++) {
            assertThat(afterEachAttempt.get(i).outcome()).as("outcome after attempt %d", i + 1)
                    .isEqualTo(PENDING_OUTCOME.get(steps[i]));
            assertThat(afterEachAttempt.get(i).nextAttemptAt()).as("next attempt after attempt %d", i + 1)
                    .isEqualTo(due.get(i));
        }
        var terminal = afterEachAttempt.getLast();
        assertThat(terminal.state()).isEqualTo(state);
        assertThat(terminal.outcome()).isEqualTo(outcome);
        assertThat(terminal.nextAttemptAt()).isNull();
        assertThat(terminal.claimedUntil()).isNull();
        var calls = ControlledNotificationProviders.calls().stream()
                .filter(call -> call.recipient().equals(order.mobile())).toList();
        assertThat(calls).as("calls").hasSize(steps.length);
        assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).as("distinct keys")
                .containsOnly(terminal.dedupeKey());
        var email = notifications.delivery(order.tracking(), "EMAIL");
        assertThat(email.state()).as("the other channel").isEqualTo("SENT");

        notifications.runOnce(t0.plus(Duration.ofDays(1)));
        assertThat(ControlledNotificationProviders.calls(terminal.dedupeKey())).as("no call a day later")
                .hasSize(steps.length);
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).as("the other channel sends once")
                .hasSize(1);
        var status = notifications.statusResponse(moderator, Map.of("trackingNumber", order.tracking()));
        NotificationTestApi.statusBody(status, order.tracking());
        assertThat(status.body()).doesNotContain("DELIVERED");
        assertThat(notifications.orderSide(notifications.orderId(order.tracking())))
                .as("Order, History, money and version").isEqualTo(orderSide);
        notifications.assertOrderKept(order);

        var next = notifications.guestOrder();
        notifications.runOnce(t0());
        assertThat(notifications.delivery(next.tracking(), "SMS").state()).as("the next Order").isEqualTo("SENT");
        assertProbesUp();
    }

    // IT-26-04 restart between attempts
    @Test
    @Tag("recovery")
    @DisplayName("IT-26-04 a due time survives a restart: neither early nor lost")
    void aDueTimeSurvivesARestart() throws Exception {
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, ACCEPT);
        Instant t0 = t0();
        notifications.runOnce(t0);
        var pending = notifications.delivery(order.tracking(), "SMS");
        assertThat(pending.state()).isEqualTo("PENDING");
        assertThat(pending.outcome()).isEqualTo("PROVIDER_UNAVAILABLE");
        assertThat(pending.nextAttemptAt()).isEqualTo(t0.plus(notifications.backoff(1)));
        var messages = notifications.staffMessages(moderator, notifications.orderId(order.tracking()));

        api.restart(TODAY);

        assertThat(notifications.delivery(order.tracking(), "SMS")).isEqualTo(pending);
        assertThat(notifications.staffMessages(moderator, notifications.orderId(order.tracking())))
                .as("what staff read").isEqualTo(messages);
        notifications.runOnce(pending.nextAttemptAt().minusSeconds(1));
        assertThat(ControlledNotificationProviders.calls(pending.dedupeKey())).as("not early").hasSize(1);
        notifications.runOnce(pending.nextAttemptAt());
        var sent = notifications.delivery(order.tracking(), "SMS");
        assertThat(sent.state()).isEqualTo("SENT");
        assertThat(sent.attempts()).isEqualTo(2);
        assertThat(sent.dedupeKey()).isEqualTo(pending.dedupeKey());
        assertThat(ControlledNotificationProviders.calls(pending.dedupeKey())).hasSize(2);
        assertProbesUp();
    }

    // IT-26-03a
    @Test
    @Tag("regression")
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

    // IT-26-06 logs, database and status bodies
    @Test
    @Tag("security")
    @DisplayName("IT-26-06 logs, tables and status bodies hold no password, binding, contact or message text")
    void noSecretReachesLogsTablesOrStatusBodies(CapturedOutput output) throws Exception {
        Instant t0 = t0();
        var guest = notifications.guestOrder();
        notifications.runOnce(t0);                                                      // success

        var noRecipient = notifications.customer(true);
        var rejected = notifications.accountOrder(noRecipient.actor());
        ControlledNotificationProviders.script("SMS", REJECT);
        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE);
        notifications.runOnce(t0);                                                      // REJECT

        var unknownCustomer = notifications.customer(false);
        var unknown = notifications.accountOrder(unknownCustomer.actor());
        ControlledNotificationProviders.script("SMS", UNKNOWN);
        notifications.runOnce(t0);                                                      // UNKNOWN

        notifications.changeContacts(noRecipient, null, noRecipient.mobile());
        notifications.runOnce(t0.plus(notifications.backoff(1)));                       // NO_RECIPIENT
        assertThat(notifications.delivery(rejected.tracking(), "EMAIL").outcome()).isEqualTo("NO_RECIPIENT");
        var rejectedSms = notifications.delivery(rejected.tracking(), "SMS");
        assertThat(rejectedSms.state()).as("rejected SMS").isEqualTo("FAILED");
        assertThat(rejectedSms.outcome()).as("rejected SMS").isEqualTo("REJECTED");
        assertThat(ControlledNotificationProviders.calls(notifications.delivery(unknown.tracking(), "SMS").dedupeKey()))
                .as("unknown SMS: first attempt and the resend").hasSize(2);

        var secrets = new ArrayList<>(secretForms(guest.password()));
        secrets.add(guest.guest().binding());
        for (var order : List.of(guest, rejected, unknown)) {
            secrets.add(order.tracking());
            secrets.add(order.mobile());
        }
        for (String mobile : List.of(guest.mobile(), rejected.mobile(), unknown.mobile(), noRecipient.mobile(),
                unknownCustomer.mobile())) {
            secrets.add(mobile);
            secrets.add("880" + mobile.substring(1));
        }
        secrets.add(noRecipient.email());
        var calls = ControlledNotificationProviders.calls();
        assertThat(calls).isNotEmpty();
        for (var call : calls) {
            secrets.add(call.text());
            if (call.subject() != null) secrets.add(call.subject());
        }

        // Positive control: request logging reached the captured output, so the omission check is meaningful.
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), secrets);

        var stored = new ArrayList<>(secretForms(guest.password()));
        stored.add(guest.guest().binding());
        assertThat(notifications.tablesContaining(stored)).isEmpty();
        assertThat(notifications.tablesContaining(List.of(guest.tracking()))).as("positive control").contains("orders");

        for (var order : List.of(guest, rejected, unknown)) {
            var response = notifications.statusResponse(moderator, Map.of("trackingNumber", order.tracking()));
            NotificationTestApi.statusBody(response, order.tracking());
            var hidden = new ArrayList<String>(List.of(order.mobile()));
            hidden.addAll(api.database().query("SELECT d.dedupe_key FROM notification_deliveries d JOIN outbox_events e "
                    + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?",
                    row -> row.getString(1), order.tracking()));
            hidden.addAll(api.database().query("SELECT d.id::text FROM notification_deliveries d JOIN outbox_events e "
                    + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?",
                    row -> row.getString(1), order.tracking()));
            hidden.addAll(api.database().query("SELECT e.id::text FROM outbox_events e JOIN orders o "
                    + "ON o.id = e.order_id WHERE o.tracking_number = ?", row -> row.getString(1), order.tracking()));
            hidden.add(api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class,
                    order.tracking()));
            if (order == rejected) hidden.add(noRecipient.email());
            for (var call : calls) hidden.add(call.text());
            assertOmits(response, hidden);
        }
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

    /** Compatibility C-1: failing sends never take the probes down. */
    private void assertProbesUp() throws Exception {
        for (String group : new String[]{"liveness", "readiness"}) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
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
