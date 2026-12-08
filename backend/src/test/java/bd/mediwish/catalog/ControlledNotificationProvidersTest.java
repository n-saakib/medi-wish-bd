package bd.mediwish.catalog;

import bd.mediwish.notification.OutgoingEmail;
import bd.mediwish.notification.OutgoingSms;
import bd.mediwish.notification.SendResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.ControlledNotificationProviders.HOLD;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.THROW;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The Ticket 26 controlled providers: per-channel script queue, default accept, recorder fields, hold and callback. */
class ControlledNotificationProvidersTest {
    private final ControlledNotificationProviders providers = new ControlledNotificationProviders();

    @BeforeEach
    @AfterEach
    void reset() { ControlledNotificationProviders.reset(); }

    @Test
    void eachChannelConsumesItsOwnScriptInOrderAndThenAccepts() {
        ControlledNotificationProviders.script("SMS", UNAVAILABLE, REJECT);
        ControlledNotificationProviders.script("EMAIL", UNKNOWN);

        assertThat(sms("KEY1")).isInstanceOf(SendResult.Unavailable.class);
        assertThat(email("KEY2")).isInstanceOf(SendResult.Unknown.class);
        assertThat(sms("KEY1")).isInstanceOf(SendResult.Rejected.class);
        assertThat(sms("KEY1")).isInstanceOf(SendResult.Accepted.class);
        assertThat(email("KEY2")).isInstanceOf(SendResult.Accepted.class);
        ControlledNotificationProviders.script("SMS", THROW);
        assertThatThrownBy(() -> sms("KEY3")).isInstanceOf(RuntimeException.class);
        assertThat(ControlledNotificationProviders.calls("KEY3")).as("a throwing call is still recorded").hasSize(1);
    }

    @Test
    void theRecorderKeepsEveryCallWithTheCaptureFileKeysUntilReset() {
        sms("KEY1");
        email("KEY2");
        sms("KEY1");

        assertThat(ControlledNotificationProviders.calls()).containsExactly(
                new ControlledNotificationProviders.Call("SMS", "KEY1", "01700000001", null, "Synthetic text"),
                new ControlledNotificationProviders.Call("EMAIL", "KEY2", "someone@example.test", "Synthetic subject",
                        "Synthetic body"),
                new ControlledNotificationProviders.Call("SMS", "KEY1", "01700000001", null, "Synthetic text"));
        assertThat(ControlledNotificationProviders.calls("KEY1")).hasSize(2);
        ControlledNotificationProviders.script("SMS", REJECT);
        ControlledNotificationProviders.reset();
        assertThat(ControlledNotificationProviders.calls()).isEmpty();
        assertThat(sms("KEY1")).as("reset clears scripts").isInstanceOf(SendResult.Accepted.class);
    }

    @Test
    void aHoldSignalsThenWaitsUntilReleasedAndLaterHoldsPassOnceReleased() throws Exception {
        ControlledNotificationProviders.script("SMS", HOLD, HOLD);
        var first = CompletableFuture.supplyAsync(() -> sms("KEY1"));

        assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(5))).isTrue();
        assertThat(ControlledNotificationProviders.calls()).hasSize(1);
        assertThat(first).isNotDone();
        ControlledNotificationProviders.release();

        assertThat(first.get(5, TimeUnit.SECONDS)).isInstanceOf(SendResult.Accepted.class);
        assertThat(CompletableFuture.supplyAsync(() -> sms("KEY1")).get(2, TimeUnit.SECONDS))
                .isInstanceOf(SendResult.Accepted.class);
    }

    @Test
    void aHoldThenStepWaitsUntilReleasedAndThenAnswersWithItsResult() throws Exception {
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.holdThen(REJECT));
        var held = CompletableFuture.supplyAsync(() -> sms("KEY1"));

        assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(5))).isTrue();
        assertThat(held).isNotDone();
        ControlledNotificationProviders.release();

        assertThat(held.get(5, TimeUnit.SECONDS)).isInstanceOf(SendResult.Rejected.class);
    }

    @Test
    void aRunAfterReceiptStepRecordsTheCallBeforeItsCallbackAndThenAccepts() {
        var recordedBeforeCallback = new AtomicInteger(-1);
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.runAfterReceipt(
                () -> recordedBeforeCallback.set(ControlledNotificationProviders.calls().size())));

        assertThat(sms("KEY1")).isInstanceOf(SendResult.Accepted.class);
        assertThat(recordedBeforeCallback).hasValue(1);
    }

    private SendResult sms(String key) {
        return providers.controlledSmsGateway().send(new OutgoingSms("01700000001", "Synthetic text", key));
    }

    private SendResult email(String key) {
        return providers.controlledEmailTransport().send(
                new OutgoingEmail("someone@example.test", "Synthetic subject", "Synthetic body", key));
    }
}
