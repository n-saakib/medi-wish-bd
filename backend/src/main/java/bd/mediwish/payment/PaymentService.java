package bd.mediwish.payment;

import bd.mediwish.order.OrderNotFoundException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.random.RandomGenerator;

/**
 * Opens at most one live Payment Attempt per Order (D10) in three steps, so no pooled connection is held across the
 * gateway call: (1) one {@code READ_COMMITTED} transaction locks the Order within the caller's scope, decides
 * ({@link PaymentRules#decide}) and, for a new attempt, commits it {@code INITIATING}; (2) one bounded gateway call
 * outside any transaction; (3) a short transaction records the outcome, fenced on {@code INITIATING}. If (3) fails the
 * attempt stays {@code INITIATING} (answered {@code VERIFYING} from then on) and the request fails. One {@code INFO}
 * line per gateway call holds only the outcome class and the duration; the request id comes from the MDC.
 */
@Service
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class PaymentService {
    static final int REFERENCE_ATTEMPTS = 5;
    private static final Logger LOGGER = LoggerFactory.getLogger(PaymentService.class);

    private final PaymentAttemptRepository attempts;
    private final PaymentGateway gateway;
    private final Clock clock;
    private final RandomGenerator random;
    private final TransactionTemplate decision;
    private final TransactionTemplate record;

    PaymentService(PaymentAttemptRepository attempts, PaymentGateway gateway, PlatformTransactionManager transactions,
                   Clock clock, SecureRandom random) {
        this.attempts = attempts;
        this.gateway = gateway;
        this.clock = clock;
        this.random = random;
        this.decision = new TransactionTemplate(transactions);
        this.decision.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.record = new TransactionTemplate(transactions);
        this.record.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    PaymentOutcome startForGuest(String bindingHash, StartPayment request) {
        return start(() -> attempts.lockForGuest(bindingHash, request.trackingNumber()), request);
    }

    PaymentOutcome startForAccount(UUID userId, StartPayment request) {
        return start(() -> attempts.lockForAccount(userId, request.trackingNumber()), request);
    }

    /** The decision's result: a stored attempt to answer again, or a committed attempt to open at the gateway. */
    private record Step(StoredAttempt replay, UUID attemptId, GatewayRequest call) {}

    private PaymentOutcome start(Supplier<Optional<PayableOrder>> lock, StartPayment request) {
        String fingerprint = PaymentRules.fingerprint(request.expectedAmount());
        Step step = decision.execute(status -> decide(lock, request, fingerprint));
        if (step.replay() != null) {
            var stored = step.replay();
            return PaymentOutcome.of(stored.state(), stored.amount(), stored.gatewayUrl(), true);
        }
        return open(step.attemptId(), step.call());
    }

    private Step decide(Supplier<Optional<PayableOrder>> lock, StartPayment request, String fingerprint) {
        var order = lock.get().orElseThrow(OrderNotFoundException::new);
        var byKey = attempts.findByKey(order.id(), request.attemptKey());
        var live = attempts.findLive(order.id());
        boolean eligible = PaymentRules.eligible(order, request.expectedAmount());
        return switch (PaymentRules.decide(byKey, live, eligible, fingerprint)) {
            case REPLAY -> new Step(byKey.orElseThrow(), null, null);
            case CONFLICT -> throw new PaymentConflictException();
            case CHANGED -> throw new PaymentChangedException();
            case IN_PROGRESS -> throw new PaymentInProgressException();
            case UNAVAILABLE -> throw new PaymentUnavailableException();
            case NEW -> insert(order, request.attemptKey(), fingerprint);
        };
    }

    /** Inserts the attempt with a new merchant reference; a taken reference takes the next one (D11). */
    private Step insert(PayableOrder order, UUID attemptKey, String fingerprint) {
        var amount = PaymentRules.payableAmount(order);
        for (int attempt = 0; attempt < REFERENCE_ATTEMPTS; attempt++) {
            String reference = MerchantReferences.next(random);
            var row = new PaymentAttemptRepository.NewAttempt(UUID.randomUUID(), order.id(), attemptKey, fingerprint,
                    reference, amount, now());
            if (attempts.insert(row) == 1) {
                return new Step(null, row.id(), new GatewayRequest(reference, amount, order.recipientName(),
                        order.mobile(), order.addressLine(), order.city(), order.email(), order.lineCount()));
            }
        }
        throw new IllegalStateException("No free merchant reference");
    }

    private PaymentOutcome open(UUID attemptId, GatewayRequest call) {
        long started = System.nanoTime();
        GatewayResult result = gateway.open(call);
        String outcome;
        AttemptState state;
        String url = null;
        String session = null;
        switch (result) {
            case GatewayResult.Opened opened -> {
                outcome = "OPENED";
                state = AttemptState.OPEN;
                url = opened.gatewayUrl();
                session = opened.sessionKey();
            }
            case GatewayResult.Refused refused -> {
                outcome = "REFUSED";
                state = AttemptState.NOT_OPENED;
            }
            case GatewayResult.Unknown unknown -> {
                outcome = "UNKNOWN";
                state = AttemptState.UNKNOWN;
            }
        }
        String gatewayUrl = url;
        String gatewaySession = session;
        try {
            Integer recorded = record.execute(status -> attempts.record(attemptId, state, gatewayUrl, gatewaySession, now()));
            if (recorded == null || recorded != 1) throw new IllegalStateException("The attempt was not INITIATING");
        } catch (RuntimeException failure) {
            log("RECORD_FAILED", started);
            throw failure;
        }
        log(outcome, started);
        if (state == AttemptState.NOT_OPENED) throw new PaymentUnavailableException();
        return PaymentOutcome.of(state, call.amount(), gatewayUrl, false);
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    private static void log(String outcome, long started) {
        LOGGER.info("payment.start outcome={} durationMs={}", outcome, (System.nanoTime() - started) / 1_000_000);
    }
}
