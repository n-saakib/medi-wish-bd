package bd.mediwish.payment;

import bd.mediwish.order.OrderNotFoundException;
import bd.mediwish.order.PaymentMethod;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Ticket 27 U-B7: the D10 orchestration with the repository and the gateway faked. No transaction is open during the
 * gateway call; refusals before the call make none; the outcome record is fenced; a failed record leaves the attempt
 * {@code INITIATING} and fails the request.
 */
class PaymentServiceTest {
    private static final String SCOPE = "synthetic-binding-hash";
    private static final String TRACKING = "MW-7K3Q-92XD";
    private static final BigDecimal TOTAL = new BigDecimal("117.20");
    private static final String URL = "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=pay&SESSIONKEY=abc";

    private final PaymentAttemptRepository attempts = mock(PaymentAttemptRepository.class);
    private final Transactions transactions = new Transactions();
    private final List<GatewayRequest> calls = new ArrayList<>();
    private GatewayResult result = new GatewayResult.Opened(URL, "abc");
    private final PaymentService service = new PaymentService(attempts, request -> {
        assertThat(transactions.active.get()).as("no transaction during the gateway call").isZero();
        calls.add(request);
        return result;
    }, transactions, Clock.fixed(Instant.parse("2026-12-08T10:00:00.123456789Z"), ZoneOffset.UTC), new SecureRandom());
    private final PayableOrder order = new PayableOrder(UUID.randomUUID(), "PLACED", PaymentMethod.ONLINE, TOTAL,
            "Rahim Uddin", "01712345678", "House 12", "Dhaka", 2, "buyer@example.test");
    private final StartPayment request = new StartPayment(TRACKING, UUID.randomUUID(), new BigDecimal("117.2"));
    private final ListAppender<ILoggingEvent> log = new ListAppender<>();

    @BeforeEach
    void start() {
        when(attempts.lockForGuest(SCOPE, TRACKING)).thenReturn(Optional.of(order));
        when(attempts.findByKey(order.id(), request.attemptKey())).thenReturn(Optional.empty());
        when(attempts.findLive(order.id())).thenReturn(Optional.empty());
        when(attempts.insert(any())).thenReturn(1);
        when(attempts.record(any(), any(), any(), any(), any())).thenReturn(1);
        log.start();
        ((Logger) LoggerFactory.getLogger(PaymentService.class)).addAppender(log);
    }

    @AfterEach
    void stop() {
        ((Logger) LoggerFactory.getLogger(PaymentService.class)).detachAppender(log);
    }

    @Test
    void aNewAttemptIsCommittedThenOpenedThenRecorded() {
        var outcome = service.startForGuest(SCOPE, request);
        assertThat(outcome).isEqualTo(new PaymentOutcome("OPEN", TOTAL, URL, false));

        var inserted = ArgumentCaptor.forClass(PaymentAttemptRepository.NewAttempt.class);
        verify(attempts).insert(inserted.capture());
        var row = inserted.getValue();
        assertThat(row.orderId()).isEqualTo(order.id());
        assertThat(row.attemptKey()).isEqualTo(request.attemptKey());
        assertThat(row.fingerprint()).isEqualTo(PaymentRules.fingerprint(TOTAL));
        assertThat(row.reference()).matches("MWP[0-9A-HJKMNP-TV-Z]{20}");
        assertThat(row.amount()).isEqualByComparingTo(TOTAL);
        assertThat(row.now()).isEqualTo(Instant.parse("2026-12-08T10:00:00.123456Z"));
        assertThat(calls).singleElement().satisfies(call -> {
            assertThat(call.merchantReference()).isEqualTo(row.reference());
            assertThat(call.amount()).isEqualByComparingTo(TOTAL);
            assertThat(call.email()).isEqualTo("buyer@example.test");
            assertThat(call.lineCount()).isEqualTo(2);
        });
        verify(attempts).record(eq(row.id()), eq(AttemptState.OPEN), eq(URL), eq("abc"), any());
        assertThat(transactions.committed.get()).isEqualTo(2);
        assertThat(log.list).singleElement().satisfies(event ->
                assertThat(event.getFormattedMessage()).matches("payment\\.start outcome=OPENED durationMs=\\d+"));
    }

    @Test
    void anUnknownOutcomeAnswersVerifyingAndARefusalAnswersUnavailable() {
        result = new GatewayResult.Unknown();
        assertThat(service.startForGuest(SCOPE, request)).isEqualTo(new PaymentOutcome("VERIFYING", TOTAL, null, false));
        verify(attempts).record(any(), eq(AttemptState.UNKNOWN), isNull(), isNull(), any());

        result = new GatewayResult.Refused();
        assertThatThrownBy(() -> service.startForGuest(SCOPE, request)).isInstanceOf(PaymentUnavailableException.class);
        verify(attempts).record(any(), eq(AttemptState.NOT_OPENED), isNull(), isNull(), any());
        assertThat(log.list).extracting(ILoggingEvent::getFormattedMessage)
                .allMatch(line -> line.matches("payment\\.start outcome=(UNKNOWN|REFUSED) durationMs=\\d+"));
    }

    @Test
    void refusalsBeforeTheCallMakeNoCallAndNoRow() {
        when(attempts.lockForAccount(any(), anyString())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.startForAccount(UUID.randomUUID(), request))
                .isInstanceOf(OrderNotFoundException.class);

        var other = stored(AttemptState.OPEN, PaymentRules.fingerprint(new BigDecimal("99.00")));
        when(attempts.findByKey(order.id(), request.attemptKey())).thenReturn(Optional.of(other));
        assertThatThrownBy(() -> service.startForGuest(SCOPE, request)).isInstanceOf(PaymentConflictException.class);

        when(attempts.findByKey(order.id(), request.attemptKey())).thenReturn(Optional.empty());
        when(attempts.findLive(order.id())).thenReturn(Optional.of(stored(AttemptState.UNKNOWN, "x")));
        assertThatThrownBy(() -> service.startForGuest(SCOPE, new StartPayment(TRACKING, request.attemptKey(),
                new BigDecimal("1.00")))).isInstanceOf(PaymentInProgressException.class);

        when(attempts.findLive(order.id())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.startForGuest(SCOPE, new StartPayment(TRACKING, request.attemptKey(),
                new BigDecimal("117.21")))).isInstanceOf(PaymentChangedException.class);

        assertThat(calls).isEmpty();
        verify(attempts, never()).insert(any());
        verify(attempts, never()).record(any(), any(), any(), any(), any());
        assertThat(outcomes()).containsExactly("NOT_FOUND", "CONFLICT", "IN_PROGRESS", "CHANGED");
        assertThat(transactions.active.get()).isZero();
    }

    @Test
    void replaysAnswerTheStoredAttemptWithoutACall() {
        String fingerprint = PaymentRules.fingerprint(TOTAL);
        when(attempts.findByKey(order.id(), request.attemptKey())).thenReturn(Optional.of(stored(AttemptState.OPEN, fingerprint)));
        assertThat(service.startForGuest(SCOPE, request)).isEqualTo(new PaymentOutcome("OPEN", TOTAL, URL, true));
        for (AttemptState uncertain : new AttemptState[] {AttemptState.INITIATING, AttemptState.UNKNOWN}) {
            when(attempts.findByKey(order.id(), request.attemptKey())).thenReturn(Optional.of(stored(uncertain, fingerprint)));
            assertThat(service.startForGuest(SCOPE, request))
                    .isEqualTo(new PaymentOutcome("VERIFYING", TOTAL, null, true));
        }
        when(attempts.findByKey(order.id(), request.attemptKey()))
                .thenReturn(Optional.of(stored(AttemptState.NOT_OPENED, fingerprint)));
        assertThatThrownBy(() -> service.startForGuest(SCOPE, request)).isInstanceOf(PaymentUnavailableException.class);
        assertThat(calls).isEmpty();
        verify(attempts, never()).insert(any());
        assertThat(outcomes()).containsExactly("REPLAYED", "REPLAYED", "REPLAYED", "UNAVAILABLE");
    }

    @Test
    void aTakenMerchantReferenceTakesTheNextOneUpToTheLimit() {
        when(attempts.insert(any())).thenReturn(0, 0, 1);
        service.startForGuest(SCOPE, request);
        var inserted = ArgumentCaptor.forClass(PaymentAttemptRepository.NewAttempt.class);
        verify(attempts, times(3)).insert(inserted.capture());
        assertThat(inserted.getAllValues().stream().map(PaymentAttemptRepository.NewAttempt::reference).distinct())
                .hasSize(3);

        when(attempts.insert(any())).thenReturn(0);
        assertThatThrownBy(() -> service.startForGuest(SCOPE, request)).isInstanceOf(IllegalStateException.class);
        assertThat(calls).hasSize(1);
        assertThat(outcomes()).containsExactly("OPENED", "ERROR");
    }

    @Test
    void aFailedRecordLeavesTheAttemptInitiatingAndFailsTheRequest() {
        when(attempts.record(any(), any(), any(), any(), any())).thenReturn(0);
        assertThatThrownBy(() -> service.startForGuest(SCOPE, request)).isInstanceOf(IllegalStateException.class);

        when(attempts.record(any(), any(), any(), any(), any())).thenThrow(new IllegalStateException("database down"));
        assertThatThrownBy(() -> service.startForGuest(SCOPE, request)).isInstanceOf(IllegalStateException.class);
        assertThat(calls).hasSize(2);
        assertThat(transactions.rolledBack.get()).as("only the throwing record rolls back").isEqualTo(1);
        assertThat(log.list).extracting(ILoggingEvent::getFormattedMessage)
                .allMatch(line -> line.matches("payment\\.start outcome=RECORD_FAILED durationMs=\\d+"));
    }

    /** The outcome class of each {@code payment.start} line, which carries nothing else but the duration. */
    private List<String> outcomes() {
        return log.list.stream().map(ILoggingEvent::getFormattedMessage)
                .peek(line -> assertThat(line).matches("payment\\.start outcome=[A-Z_]+ durationMs=\\d+"))
                .map(line -> line.replaceFirst("payment\\.start outcome=(\\S+) .*", "$1"))
                .toList();
    }

    private StoredAttempt stored(AttemptState state, String fingerprint) {
        return new StoredAttempt(UUID.randomUUID(), request.attemptKey(), fingerprint, TOTAL, state,
                state == AttemptState.OPEN ? URL : null);
    }

    /** Counts open transactions and checks each is {@code READ_COMMITTED}. */
    private static final class Transactions implements PlatformTransactionManager {
        final AtomicInteger active = new AtomicInteger();
        final AtomicInteger committed = new AtomicInteger();
        final AtomicInteger rolledBack = new AtomicInteger();

        @Override
        public TransactionStatus getTransaction(TransactionDefinition definition) {
            assertThat(definition.getIsolationLevel()).isEqualTo(TransactionDefinition.ISOLATION_READ_COMMITTED);
            active.incrementAndGet();
            return new SimpleTransactionStatus();
        }

        @Override
        public void commit(TransactionStatus status) {
            active.decrementAndGet();
            committed.incrementAndGet();
        }

        @Override
        public void rollback(TransactionStatus status) {
            active.decrementAndGet();
            rolledBack.incrementAndGet();
        }
    }
}
