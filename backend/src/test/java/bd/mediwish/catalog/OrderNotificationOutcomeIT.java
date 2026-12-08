package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Map;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.THROW;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT-26-04: the persisted outcome classes, backoff and exhaustion rule on PostgreSQL, including across a
 * restart. Units own the classification table; this class owns the terminal-state assertions. Every due time comes from
 * {@code NotificationProperties} and the {@code DeliveryPolicy} constants, never from hard-coded defaults.
 */
@Tag("integration")
@Tag("recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderNotificationOutcomeIT {
    private static final Map<String, String> PENDING_OUTCOME = Map.of("UNAVAILABLE", "PROVIDER_UNAVAILABLE",
            "UNKNOWN", "PROVIDER_UNKNOWN");

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        notifications = new NotificationTestApi(new CheckoutApi(api));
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

    // IT-26-04 script rows
    @ParameterizedTest(name = "IT-26-04 {0} -> {1}/{2}")
    @CsvSource({
            "UNAVAILABLE ACCEPT, SENT,",
            "UNKNOWN ACCEPT, SENT,",
            "UNAVAILABLE UNAVAILABLE UNAVAILABLE UNAVAILABLE UNAVAILABLE, FAILED, PROVIDER_UNAVAILABLE",
            "UNKNOWN UNKNOWN UNKNOWN UNKNOWN UNKNOWN, UNKNOWN, PROVIDER_UNKNOWN",
            "UNAVAILABLE UNAVAILABLE UNAVAILABLE UNAVAILABLE UNKNOWN, UNKNOWN, PROVIDER_UNKNOWN",
            "UNKNOWN UNKNOWN UNKNOWN UNKNOWN UNAVAILABLE, FAILED, PROVIDER_UNAVAILABLE",
            "REJECT, FAILED, REJECTED"})
    void eachScriptReachesItsPersistedTerminalState(String script, String state, String outcome) throws Exception {
        String[] steps = script.split(" ");
        if (steps.length > 2) assertThat(notifications.properties().maxAttempts()).as("scripts assume 5").isEqualTo(5);
        var order = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", Arrays.stream(steps)
                .map(ControlledNotificationProviders.Step::named).toArray(ControlledNotificationProviders.Step[]::new));
        Instant t0 = t0();

        var afterEachAttempt = notifications.driveToTerminal(order.tracking(), "SMS", t0);

        assertThat(afterEachAttempt).hasSize(steps.length);
        for (int i = 0; i < afterEachAttempt.size() - 1; i++) {
            assertThat(afterEachAttempt.get(i).outcome()).as("outcome after attempt %d", i + 1)
                    .isEqualTo(PENDING_OUTCOME.get(steps[i]));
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

        notifications.runOnce(t0.plus(Duration.ofDays(1)));
        assertThat(ControlledNotificationProviders.calls(terminal.dedupeKey())).as("no call a day later")
                .hasSize(steps.length);
        var status = notifications.statusResponse(moderator, Map.of("trackingNumber", order.tracking()));
        NotificationTestApi.statusBody(status, order.tracking());
        assertThat(status.body()).doesNotContain("DELIVERED");
        assertProbesUp();
    }

    // IT-26-04 UNKNOWN x5, then a second identical Order
    @Test
    @DisplayName("IT-26-04 a second identical Order gets its own dedupe key")
    void aSecondIdenticalOrderGetsItsOwnKey() throws Exception {
        var first = notifications.guestOrder();
        var second = notifications.guestOrder(first.guest(), DiscountTestApi.object(first.body().get("address")));

        notifications.runOnce(t0());

        assertThat(notifications.delivery(second.tracking(), "SMS").dedupeKey())
                .isNotEqualTo(notifications.delivery(first.tracking(), "SMS").dedupeKey());
    }

    // IT-26-04 restart between attempts
    @Test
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

        api.restart(TODAY);

        assertThat(notifications.delivery(order.tracking(), "SMS")).isEqualTo(pending);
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

    // IT-26-04 THROW and ACCEPT in one pass
    @Test
    @DisplayName("IT-26-04 a throwing adapter is an unknown outcome with backoff; the other channel still sends")
    void aThrowingAdapterIsAnUnknownOutcomeWithBackoff() throws Exception {
        var order = notifications.accountOrder(notifications.customer(true).actor());
        ControlledNotificationProviders.script("SMS", THROW);
        ControlledNotificationProviders.script("EMAIL", ACCEPT);
        Instant t0 = t0();

        notifications.runOnce(t0);

        var sms = notifications.delivery(order.tracking(), "SMS");
        assertThat(sms.state()).isEqualTo("PENDING");
        assertThat(sms.outcome()).isEqualTo("PROVIDER_UNKNOWN");
        assertThat(sms.attempts()).isEqualTo(1);
        assertThat(sms.nextAttemptAt()).isEqualTo(t0.plus(notifications.backoff(1)));
        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).as("no loop").hasSize(1);
        assertThat(notifications.delivery(order.tracking(), "EMAIL").state()).isEqualTo("SENT");
        assertProbesUp();
    }

    /** Compatibility C-1: failing sends never take the probes down. */
    private void assertProbesUp() throws Exception {
        for (String group : new String[]{"liveness", "readiness"}) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
    }
}
