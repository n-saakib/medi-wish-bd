package bd.mediwish.notification;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Ticket 26 U-N15 to U-N18 and Ticket 53 U-53-08 (heartbeat and per-step failure counter): the worker pass with a mocked
 * repository, fake transactions, a fake ticker and real {@link NotificationSignals}.
 */
@ExtendWith(OutputCaptureExtension.class)
class NotificationWorkerTest {
    private static final Instant NOW = Instant.parse("2026-12-07T10:00:00.123456Z");
    private static final String TRACKING = "MW-7K2D-9QXA";
    private static final String MOBILE = "01799999999";
    private static final String EMAIL = "buyer@example.test";
    private static final String KEY = "0123456789ABCDEFGHJK";
    private static final Duration LEASE = Duration.ofMinutes(2);

    private final NotificationRepository repository = mock(NotificationRepository.class);
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final FakeTransactions transactions = new FakeTransactions();
    private final NotificationSignals signals = signals(true);
    private final List<OutgoingSms> smsSent = new ArrayList<>();
    private final List<OutgoingEmail> emailsSent = new ArrayList<>();
    private SendResult smsAnswer = new SendResult.Accepted();
    private RuntimeException smsFailure;
    private final SmsGateway sms = message -> {
        assertThat(transactions.active).as("no transaction is open while sending").isFalse();
        smsSent.add(message);
        if (smsFailure != null) throw smsFailure;
        return smsAnswer;
    };
    private final EmailTransport email = message -> {
        assertThat(transactions.active).as("no transaction is open while sending").isFalse();
        emailsSent.add(message);
        return new SendResult.Accepted();
    };

    // U-N15
    @Test
    void aPassRecoversThenFansOutThenClaimsSendsAndRecordsEachDelivery() {
        var expired = new NotificationRepository.Expired(UUID.randomUUID(), 2);
        var event = new NotificationRepository.FanOutEvent(UUID.randomUUID(), "ORDER_PLACED", true);
        var claim = claim(NotificationChannel.SMS, 1);
        when(repository.expiredLeases(NOW, 10)).thenReturn(List.of(expired));
        when(repository.pendingFanOut(10)).thenReturn(List.of(event));
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(claim), Optional.empty());
        when(repository.messageFacts(claim.eventId())).thenReturn(facts("COD", MOBILE, null));
        when(repository.record(any(), anyInt(), anyBoolean(), any(), any())).thenReturn(1);

        worker().runOnce(NOW);

        InOrder order = inOrder(repository);
        var recovered = ArgumentCaptor.forClass(DeliveryPolicy.Transition.class);
        order.verify(repository).expiredLeases(NOW, 10);
        order.verify(repository).record(eq(expired.id()), eq(2), eq(false), recovered.capture(), eq(NOW));
        order.verify(repository).pendingFanOut(10);
        order.verify(repository).insertDelivery(any(), eq(event.id()), eq(NotificationChannel.SMS), any(), eq(NOW));
        order.verify(repository).insertDelivery(any(), eq(event.id()), eq(NotificationChannel.EMAIL), any(), eq(NOW));
        order.verify(repository).claimNext(NOW, NOW.plus(LEASE));
        order.verify(repository).messageFacts(claim.eventId());
        order.verify(repository).record(eq(claim.id()), eq(1), eq(true), eq(DeliveryPolicy.sent()), eq(NOW));
        order.verify(repository).claimNext(NOW, NOW.plus(LEASE));
        order.verifyNoMoreInteractions();

        // The recovered row is due only after its backoff, so the claim at NOW cannot pick it up in this pass.
        assertThat(recovered.getValue()).isEqualTo(new DeliveryPolicy.Transition(DeliveryState.PENDING,
                OutcomeCode.INTERRUPTED, NOW.plus(Duration.ofMinutes(2))));
        assertThat(smsSent).singleElement().satisfies(message -> {
            assertThat(message.to()).isEqualTo(MOBILE);
            assertThat(message.dedupeKey()).isEqualTo(KEY);
            assertThat(message.text()).contains(TRACKING, "Total Tk 29.25");
        });
        assertThat(transactions.begun).isEqualTo(6);
    }

    @Test
    void fanOutGivesEachDeliveryItsOwnKeyAndId() {
        var event = new NotificationRepository.FanOutEvent(UUID.randomUUID(), "ORDER_PLACED", true);
        when(repository.pendingFanOut(10)).thenReturn(List.of(event));
        var ids = ArgumentCaptor.forClass(UUID.class);
        var keys = ArgumentCaptor.forClass(String.class);

        worker().runOnce(NOW);

        verify(repository, times(2)).insertDelivery(ids.capture(), eq(event.id()), any(), keys.capture(), eq(NOW));
        assertThat(ids.getAllValues()).doesNotHaveDuplicates();
        assertThat(keys.getAllValues()).doesNotHaveDuplicates().allMatch(k -> k.matches("[0-9A-HJKMNP-TV-Z]{20}"));
    }

    @Test
    void theClaimLoopStopsOnceElapsedTimeExceedsLeaseMinusProviderTimeout() {
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(claim(NotificationChannel.SMS, 1)));
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));
        var ticks = new AtomicLong();
        long budget = LEASE.minusSeconds(10).toNanos();
        // Start, before claim 1, after facts 1, before claim 2, after facts 2: then time jumps past the budget.
        LongSupplier ticker = () -> switch ((int) ticks.getAndIncrement()) {
            case 0, 1, 2 -> 0L;
            case 3, 4 -> budget;
            default -> budget + 1;
        };

        worker(ticker).runOnce(NOW);

        verify(repository, times(2)).claimNext(any(), any());
        assertThat(smsSent).hasSize(2);
    }

    @Test
    void aClaimWhoseFactsReadEndsPastTheBudgetIsLeftSendingWithoutASend() {
        var claim = claim(NotificationChannel.SMS, 1);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(claim));
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));
        long budget = LEASE.minusSeconds(10).toNanos();
        var ticks = new AtomicLong();
        // Start and before claim 1 are within the budget; the check after the facts read is past it.
        LongSupplier ticker = () -> ticks.getAndIncrement() < 2 ? 0L : budget + 1;

        worker(ticker).runOnce(NOW);

        verify(repository).claimNext(any(), any());
        verify(repository).messageFacts(claim.eventId());
        verify(repository, never()).record(any(), anyInt(), anyBoolean(), any(), any());
        assertThat(smsSent).isEmpty();
    }

    @Test
    void theClaimLoopStopsAtBatchSize() {
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(claim(NotificationChannel.SMS, 1)));
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));

        worker().runOnce(NOW);

        verify(repository, times(10)).claimNext(any(), any());
    }

    @Test
    void nowIsTruncatedToMicrosecondsBeforeUse() {
        Instant precise = NOW.plusNanos(789);

        worker().runOnce(precise);

        verify(repository).expiredLeases(NOW, 10);
        verify(repository).claimNext(NOW, NOW.plus(LEASE));
    }

    @Test
    void theSchedulerPollsOnlyWhenTheWorkerIsEnabled() {
        worker(true).poll();
        verify(repository).claimNext(NOW, NOW.plus(LEASE));
        var disabled = mock(NotificationRepository.class);
        new NotificationWorker(disabled, sms, email, messages(), properties(false),
                signals(false), transactions, Clock.fixed(NOW, ZoneOffset.UTC), new Random(26), () -> 0L).poll();
        verify(disabled, never()).claimNext(any(), any());
    }

    // U-N16
    @Test
    void anEmailWithoutRecipientFailsWithoutCallingTheTransport() {
        var claim = deliverOne(NotificationChannel.EMAIL, facts("COD", MOBILE, null));

        worker().runOnce(NOW);

        assertThat(emailsSent).isEmpty();
        verify(repository).record(claim.id(), 1, false,
                new DeliveryPolicy.Transition(DeliveryState.FAILED, OutcomeCode.NO_RECIPIENT, null), NOW);
    }

    @Test
    void anEmailWithRecipientIsRenderedAndSent() {
        var claim = deliverOne(NotificationChannel.EMAIL, facts("COD", MOBILE, EMAIL));

        worker().runOnce(NOW);

        assertThat(emailsSent).singleElement().satisfies(message -> {
            assertThat(message.to()).isEqualTo(EMAIL);
            assertThat(message.subject()).contains(TRACKING);
            assertThat(message.body()).contains(TRACKING, "Tk 29.25");
            assertThat(message.dedupeKey()).isEqualTo(KEY);
        });
        assertThat(smsSent).isEmpty();
        verify(repository).record(claim.id(), 1, true, DeliveryPolicy.sent(), NOW);
    }

    @Test
    void eachSendResultMapsToItsOutcome() {
        record Case(SendResult answer, DeliveryPolicy.Transition expected) {}
        var retry = NOW.plusSeconds(30);
        for (var c : List.of(
                new Case(new SendResult.Rejected(), new DeliveryPolicy.Transition(DeliveryState.FAILED, OutcomeCode.REJECTED, null)),
                new Case(new SendResult.Unavailable(), new DeliveryPolicy.Transition(DeliveryState.PENDING, OutcomeCode.PROVIDER_UNAVAILABLE, retry)),
                new Case(new SendResult.Unknown(), new DeliveryPolicy.Transition(DeliveryState.PENDING, OutcomeCode.PROVIDER_UNKNOWN, retry)),
                new Case(null, new DeliveryPolicy.Transition(DeliveryState.PENDING, OutcomeCode.PROVIDER_UNKNOWN, retry)))) {
            var claim = deliverOne(NotificationChannel.SMS, facts("COD", MOBILE, null));
            smsAnswer = c.answer();

            worker().runOnce(NOW);

            verify(repository).record(claim.id(), 1, false, c.expected(), NOW);
        }
    }

    @Test
    void aThrowingGatewayIsAnUnknownOutcome() {
        var claim = deliverOne(NotificationChannel.SMS, facts("COD", MOBILE, null));
        smsFailure = new IllegalStateException("provider exploded");

        worker().runOnce(NOW);

        verify(repository).record(claim.id(), 1, false, new DeliveryPolicy.Transition(DeliveryState.PENDING,
                OutcomeCode.PROVIDER_UNKNOWN, NOW.plusSeconds(30)), NOW);
    }

    @Test
    void aMissingFactOrRenderFailureAfterTheClaimIsALocalFailure() {
        var localFailure = new DeliveryPolicy.Transition(DeliveryState.FAILED, OutcomeCode.LOCAL_FAILURE, null);
        for (Optional<NotificationRepository.Facts> facts : List.of(Optional.<NotificationRepository.Facts>empty(),
                facts("CARD", MOBILE, null), facts("COD", null, null),
                Optional.of(new NotificationRepository.Facts("ORDER_SHIPPED", order("COD", MOBILE, null))),
                Optional.of(new NotificationRepository.Facts("ORDER_PLACED",
                        new OrderMessage(TRACKING, null, "COD", MOBILE, null, null, null))),
                // Ticket 37: a rejection notice whose reason cannot be read is never sent without it.
                Optional.of(new NotificationRepository.Facts("ORDER_REJECTED", order("COD", MOBILE, null))))) {
            var claim = deliverOne(NotificationChannel.SMS, facts);

            worker().runOnce(NOW);

            verify(repository).record(claim.id(), 1, false, localFailure, NOW);
        }
        assertThat(smsSent).isEmpty();
    }

    @Test
    void anUnavailableDatabaseOnTheFactsReadRecordsNothingAndSendsNothing(CapturedOutput output) {
        for (RuntimeException failure : List.of(new DataAccessResourceFailureException("down"),
                new CannotCreateTransactionException("down"))) {
            var claim = claim(NotificationChannel.SMS, 1);
            when(repository.claimNext(any(), any())).thenReturn(Optional.of(claim), Optional.empty());
            when(repository.messageFacts(claim.eventId())).thenThrow(failure);

            worker().runOnce(NOW);

            verify(repository, never()).record(eq(claim.id()), anyInt(), anyBoolean(), any(), any());
        }
        assertThat(smsSent).isEmpty();
        assertThat(output.getAll()).contains("notification.worker.failed step=facts error="
                + DataAccessResourceFailureException.class.getName());
    }

    // U-N17
    @Test
    void aThrowingStepOrDeliveryDoesNotStopTheNext(CapturedOutput output) {
        when(repository.expiredLeases(any(), anyInt())).thenThrow(new DataAccessResourceFailureException("down"));
        when(repository.pendingFanOut(anyInt())).thenThrow(new DataAccessResourceFailureException("down"));
        var first = claim(NotificationChannel.SMS, 1);
        var second = claim(NotificationChannel.SMS, 1);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(first), Optional.of(second), Optional.empty());
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));
        when(repository.record(eq(first.id()), anyInt(), anyBoolean(), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("down"));

        worker().runOnce(NOW);

        assertThat(smsSent).hasSize(2);
        verify(repository).record(second.id(), 1, true, DeliveryPolicy.sent(), NOW);
        assertThat(output.getAll()).contains("step=recover", "step=fan-out", "step=record");
    }

    @Test
    void aFailingClaimEndsThePassWithoutThrowing(CapturedOutput output) {
        when(repository.claimNext(any(), any())).thenThrow(new DataAccessResourceFailureException("down"));

        worker().runOnce(NOW);

        verify(repository, times(1)).claimNext(any(), any());
        assertThat(output.getAll()).contains("notification.worker.failed step=claim error=");
    }

    @Test
    void aFailedFanOutIsRetriedNextPassWithOneRowPerEventAndChannel() {
        var event = new NotificationRepository.FanOutEvent(UUID.randomUUID(), "ORDER_PLACED", true);
        when(repository.pendingFanOut(10)).thenReturn(List.of(event));
        doThrow(new DataAccessResourceFailureException("down")).doReturn(1).doReturn(1)
                .when(repository).insertDelivery(any(), any(), any(), any(), any());

        worker().runOnce(NOW);
        assertThat(transactions.rolledBack).isEqualTo(1);
        worker().runOnce(NOW);

        verify(repository, times(2)).insertDelivery(any(), eq(event.id()), eq(NotificationChannel.SMS), any(), eq(NOW));
        verify(repository, times(1)).insertDelivery(any(), eq(event.id()), eq(NotificationChannel.EMAIL), any(), eq(NOW));
    }

    @Test
    void aFencedZeroRowRecordIsIgnoredAndThePassGoesOn(CapturedOutput output) {
        var late = claim(NotificationChannel.SMS, 3);
        var next = claim(NotificationChannel.SMS, 1);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(late), Optional.of(next), Optional.empty());
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));
        when(repository.record(eq(late.id()), anyInt(), anyBoolean(), any(), any())).thenReturn(0);
        when(repository.record(eq(next.id()), anyInt(), anyBoolean(), any(), any())).thenReturn(1);

        worker().runOnce(NOW);

        assertThat(smsSent).hasSize(2);
        verify(repository).record(next.id(), 1, true, DeliveryPolicy.sent(), NOW);
        verify(repository, times(3)).claimNext(any(), any());
        assertThat(output.getAll()).doesNotContain("notification.worker.failed");
    }

    @Test
    void onlyAnAcceptedResultAsksTheFenceToAdmitARecoveredRow() {
        // The accepted flag lets the repository record SENT on a row lease recovery moved to PENDING or UNKNOWN
        // without a new claim (same attempt); any other outcome is fenced to SENDING only.
        var accepted = claim(NotificationChannel.SMS, 3);
        var rejected = claim(NotificationChannel.SMS, 2);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(accepted), Optional.empty(),
                Optional.of(rejected), Optional.empty());
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));

        worker().runOnce(NOW);
        smsAnswer = new SendResult.Rejected();
        worker().runOnce(NOW);

        verify(repository).record(accepted.id(), 3, true, DeliveryPolicy.sent(), NOW);
        verify(repository).record(rejected.id(), 2, false,
                new DeliveryPolicy.Transition(DeliveryState.FAILED, OutcomeCode.REJECTED, null), NOW);
    }

    @Test
    void aNonDatabaseFailureOnTheFactsReadIsADeliverFailureAndTheNextDeliveryIsSent(CapturedOutput output) {
        var broken = claim(NotificationChannel.SMS, 1);
        var next = claim(NotificationChannel.SMS, 1);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(broken), Optional.of(next), Optional.empty());
        when(repository.messageFacts(broken.eventId())).thenThrow(new IllegalStateException("unexpected"));
        when(repository.messageFacts(next.eventId())).thenReturn(facts("COD", MOBILE, null));

        worker().runOnce(NOW);

        verify(repository, never()).record(eq(broken.id()), anyInt(), anyBoolean(), any(), any());
        verify(repository).record(next.id(), 1, true, DeliveryPolicy.sent(), NOW);
        assertThat(smsSent).singleElement().satisfies(message -> assertThat(message.to()).isEqualTo(MOBILE));
        assertThat(output.getAll()).contains("notification.worker.failed step=deliver error="
                + IllegalStateException.class.getName());
    }

    // U-N18
    @Test
    void failuresLogOnlyTheFixedLine(CapturedOutput output) {
        // Without Spring Boot's logging setup the test runs at DEBUG, where TransactionTemplate itself logs the
        // rolled-back exception; production runs at INFO. Silence it so only the worker's own output is checked.
        var template = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(
                org.springframework.transaction.support.TransactionTemplate.class);
        var level = template.getLevel();
        template.setLevel(ch.qos.logback.classic.Level.INFO);
        try {
            when(repository.expiredLeases(any(), anyInt())).thenThrow(new DataAccessResourceFailureException(TRACKING));
            var claim = deliverOne(NotificationChannel.SMS, facts("COD", MOBILE, EMAIL));
            smsFailure = new IllegalStateException(MOBILE + " " + TRACKING);
            when(repository.record(any(), anyInt(), anyBoolean(), any(), any()))
                    .thenThrow(new IllegalStateException(MOBILE + " " + TRACKING));

            worker().runOnce(NOW);

            assertThat(smsSent).hasSize(1);
            verify(repository).record(eq(claim.id()), eq(1), eq(false), any(), eq(NOW));
        } finally {
            template.setLevel(level);
        }
        var lines = output.getAll().lines().filter(line -> line.contains("notification")).toList();
        assertThat(lines).hasSize(2).allMatch(line -> line.matches(
                ".*notification\\.worker\\.failed step=(recover|record) error=[\\w.$]+\\s*"));
        assertThat(output.getAll()).doesNotContain(TRACKING, MOBILE, EMAIL, KEY, "Medi Wish:");
    }

    private NotificationRepository.Claim deliverOne(NotificationChannel channel,
                                                    Optional<NotificationRepository.Facts> facts) {
        var claim = claim(channel, 1);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(claim), Optional.empty());
        when(repository.messageFacts(claim.eventId())).thenReturn(facts);
        return claim;
    }

    private static NotificationRepository.Claim claim(NotificationChannel channel, int attempt) {
        return new NotificationRepository.Claim(UUID.randomUUID(), attempt, channel, KEY, UUID.randomUUID());
    }

    private static Optional<NotificationRepository.Facts> facts(String payment, String mobile, String email) {
        return Optional.of(new NotificationRepository.Facts("ORDER_PLACED", order(payment, mobile, email)));
    }

    private static OrderMessage order(String payment, String mobile, String email) {
        return new OrderMessage(TRACKING, new BigDecimal("29.25"), payment, mobile, email, null, null);
    }

    // U-53-08
    @Test
    void aPassRecordsTheHeartbeatEvenWhenTheQueueIsEmptyOrAStepFails() {
        signals.bindTo(registry);
        when(repository.claimNext(any(), any())).thenReturn(Optional.empty());
        worker().runOnce(NOW.plusNanos(789));
        assertThat(signals.worker().lastPassAt()).as("empty queue, truncated").isEqualTo(NOW);

        when(repository.pendingFanOut(anyInt())).thenThrow(new DataAccessResourceFailureException("down"));
        worker().runOnce(NOW.plusSeconds(5));
        assertThat(signals.worker().lastPassAt()).as("after a failed step").isEqualTo(NOW.plusSeconds(5));

        when(repository.claimNext(any(), any())).thenThrow(new DataAccessResourceFailureException("down"));
        worker().runOnce(NOW.plusSeconds(10));
        assertThat(signals.worker().lastPassAt()).as("after a claim failure").isEqualTo(NOW.plusSeconds(10));
    }

    @Test
    void eachFailedStepIncrementsItsOwnCounter() {
        signals.bindTo(registry);
        when(repository.expiredLeases(any(), anyInt())).thenThrow(new DataAccessResourceFailureException("down"));
        when(repository.pendingFanOut(anyInt())).thenThrow(new DataAccessResourceFailureException("down"));
        var first = claim(NotificationChannel.SMS, 1);
        var second = claim(NotificationChannel.SMS, 1);
        when(repository.claimNext(any(), any())).thenReturn(Optional.of(first), Optional.of(second), Optional.empty());
        when(repository.messageFacts(any())).thenReturn(facts("COD", MOBILE, null));
        when(repository.record(eq(first.id()), anyInt(), anyBoolean(), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("down"));

        worker().runOnce(NOW);

        assertThat(failures("recover")).isEqualTo(1.0);
        assertThat(failures("fan-out")).isEqualTo(1.0);
        assertThat(failures("record")).isEqualTo(1.0);
        assertThat(failures("claim")).isZero();
        assertThat(failures("deliver")).isZero();
        assertThat(failures("facts")).isZero();
    }

    private double failures(String step) {
        return registry.get("mediwish.notifications.worker.failures").tag("step", step).counter().count();
    }

    private NotificationSignals signals(boolean enabled) {
        return new NotificationSignals(repository, properties(enabled), transactions, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private NotificationWorker worker() {
        return worker(() -> 0L);
    }

    private NotificationWorker worker(boolean enabled) {
        return new NotificationWorker(repository, sms, email, messages(), properties(enabled), signals,
                transactions, Clock.fixed(NOW, ZoneOffset.UTC), new Random(26), () -> 0L);
    }

    private NotificationWorker worker(LongSupplier ticker) {
        return new NotificationWorker(repository, sms, email, messages(), properties(false), signals,
                transactions, Clock.fixed(NOW, ZoneOffset.UTC), new Random(26), ticker);
    }

    private static NotificationProperties properties(boolean enabled) {
        return new NotificationProperties("capture", "", enabled, Duration.ofSeconds(5), LEASE, Duration.ofSeconds(10),
                5, Duration.ofSeconds(30), 10);
    }

    private static OrderMessages messages() {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        source.setDefaultEncoding("UTF-8");
        return new OrderMessages(source);
    }

    /** Tracks whether a transaction is open; commit and rollback both close it. */
    private static final class FakeTransactions implements PlatformTransactionManager {
        boolean active;
        int begun;
        int rolledBack;

        @Override
        public TransactionStatus getTransaction(TransactionDefinition definition) {
            assertThat(active).as("transactions are never nested").isFalse();
            assertThat(definition.getIsolationLevel()).isEqualTo(TransactionDefinition.ISOLATION_READ_COMMITTED);
            active = true;
            begun++;
            return new SimpleTransactionStatus();
        }

        @Override
        public void commit(TransactionStatus status) {
            active = false;
        }

        @Override
        public void rollback(TransactionStatus status) {
            active = false;
            rolledBack++;
        }
    }
}
