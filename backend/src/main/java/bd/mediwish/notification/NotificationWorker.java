package bd.mediwish.notification;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.dao.DataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.random.RandomGenerator;

/**
 * Turns committed outbox events into sent notifications. One pass ({@link #runOnce(Instant)}) recovers expired leases,
 * fans new events out into one {@code PENDING} delivery per channel, then claims, sends and records up to
 * {@code batch-size} due deliveries one at a time. Each claim and each record is its own short transaction; the provider
 * call runs outside any transaction, so no connection is held while sending. Overlapping workers claim disjoint rows by
 * {@code SKIP LOCKED}; a late result is fenced by its attempt number. Every step is isolated: a failure logs only the
 * fixed line {@code notification.worker.failed step=<step> error=<exception class>}, counts it in
 * {@link NotificationSignals} and the pass goes on. The worker
 * writes only {@code notification_deliveries} and never changes an Order.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class NotificationWorker {
    private static final Logger LOGGER = LoggerFactory.getLogger(NotificationWorker.class);

    private final NotificationRepository repository;
    private final SmsGateway sms;
    private final EmailTransport email;
    private final OrderMessages messages;
    private final NotificationProperties properties;
    private final NotificationSignals signals;
    private final DeliveryPolicy policy;
    private final Clock clock;
    private final RandomGenerator random;
    private final LongSupplier ticker;
    private final TransactionTemplate write;
    private final TransactionTemplate read;

    @Autowired
    public NotificationWorker(NotificationRepository repository, SmsGateway sms, EmailTransport email,
                              OrderMessages messages, NotificationProperties properties, NotificationSignals signals,
                              PlatformTransactionManager transactions, Clock clock, SecureRandom random) {
        this(repository, sms, email, messages, properties, signals, transactions, clock, random, System::nanoTime);
    }

    /** {@code ticker} measures real elapsed nanoseconds for the claim-loop stop (E6); tests pass a fake one. */
    NotificationWorker(NotificationRepository repository, SmsGateway sms, EmailTransport email, OrderMessages messages,
                       NotificationProperties properties, NotificationSignals signals,
                       PlatformTransactionManager transactions, Clock clock, RandomGenerator random, LongSupplier ticker) {
        this.repository = repository;
        this.sms = sms;
        this.email = email;
        this.messages = messages;
        this.properties = properties;
        this.signals = signals;
        this.policy = new DeliveryPolicy(properties.maxAttempts(), properties.retryBase());
        this.clock = clock;
        this.random = random;
        this.ticker = ticker;
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.read = new TransactionTemplate(transactions);
        this.read.setReadOnly(true);
        this.read.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** The scheduler's entry; {@code worker-enabled=false} only stops this process from polling. */
    @Scheduled(fixedDelayString = "${app.notifications.poll-interval}")
    void poll() {
        if (properties.workerEnabled()) runOnce(clock.instant());
    }

    /**
     * One idempotent pass at {@code now}, truncated to microseconds first (PostgreSQL precision). Every due, backoff
     * and lease comparison uses this value, never the database clock. A recovered delivery is resent only by a later
     * pass, at or after its backoff. However the pass ends, the Ticket 53 heartbeat records {@code now} afterwards.
     */
    public void runOnce(Instant now) {
        Instant at = now.truncatedTo(ChronoUnit.MICROS);
        try {
            pass(at);
        } finally {
            signals.passCompleted(at);
        }
    }

    private void pass(Instant at) {
        long started = ticker.getAsLong();
        step("recover", () -> write.executeWithoutResult(status -> recover(at)));
        step("fan-out", () -> write.executeWithoutResult(status -> fanOut(at)));
        long budget = properties.lease().minus(properties.providerTimeout()).toNanos();
        BooleanSupplier overBudget = () -> ticker.getAsLong() - started > budget;
        Instant claimedUntil = at.plus(properties.lease());
        for (int i = 0; i < properties.batchSize(); i++) {
            if (overBudget.getAsBoolean()) return;
            Optional<NotificationRepository.Claim> claimed;
            try {
                claimed = write.execute(status -> repository.claimNext(at, claimedUntil));
            } catch (RuntimeException failure) {
                failed("claim", failure);
                return;
            }
            if (claimed == null || claimed.isEmpty()) return;
            var claim = claimed.get();
            step("deliver", () -> deliver(claim, at, overBudget));
        }
    }

    /** Expired {@code SENDING} rows become {@code PENDING/INTERRUPTED} at {@code now + backoff}, or terminal at max. */
    private void recover(Instant now) {
        for (var expired : repository.expiredLeases(now, properties.batchSize())) {
            repository.record(expired.id(), expired.attempts(), false,
                    policy.after(OutcomeCode.INTERRUPTED, expired.attempts(), now), now);
        }
    }

    /** One {@code PENDING} row per channel of each new event, each with a fresh random message id. */
    private void fanOut(Instant now) {
        for (var event : repository.pendingFanOut(properties.batchSize())) {
            var type = NotificationEventType.valueOf(event.type());
            for (var channel : ChannelRule.channels(type, event.ownerHasEmail())) {
                repository.insertDelivery(UUID.randomUUID(), event.id(), channel, DedupeKeys.next(random), now);
            }
        }
    }

    private void deliver(NotificationRepository.Claim claim, Instant now, BooleanSupplier overBudget) {
        Optional<NotificationRepository.Facts> facts;
        try {
            facts = read.execute(status -> repository.messageFacts(claim.eventId()));
        } catch (DataAccessException | TransactionException unavailable) {
            // Not a definite local failure: the row stays SENDING and lease recovery retries it as INTERRUPTED.
            failed("facts", unavailable);
            return;
        }
        // A slow claim or facts read can leave too little of the lease for one provider call: send nothing and leave
        // the row SENDING, so lease recovery retries it rather than a late send racing a second claim.
        if (overBudget.getAsBoolean()) return;
        Supplier<SendResult> send;
        try {
            send = message(claim, Objects.requireNonNull(facts).orElseThrow());
        } catch (RuntimeException localFailure) {
            record(claim, OutcomeCode.LOCAL_FAILURE, now);
            return;
        }
        if (send == null) {
            record(claim, OutcomeCode.NO_RECIPIENT, now);
            return;
        }
        OutcomeCode outcome;
        try {
            outcome = switch (send.get()) {
                case SendResult.Accepted accepted -> null;
                case SendResult.Rejected rejected -> OutcomeCode.REJECTED;
                case SendResult.Unavailable unavailable -> OutcomeCode.PROVIDER_UNAVAILABLE;
                case SendResult.Unknown unknown -> OutcomeCode.PROVIDER_UNKNOWN;
            };
        } catch (RuntimeException failure) {
            outcome = OutcomeCode.PROVIDER_UNKNOWN;
        }
        record(claim, outcome, now);
    }

    /** The provider call for this delivery, rendered now; {@code null} when an email has no current recipient. */
    private Supplier<SendResult> message(NotificationRepository.Claim claim, NotificationRepository.Facts facts) {
        var type = NotificationEventType.valueOf(facts.eventType());
        var order = facts.message();
        Objects.requireNonNull(order.trackingNumber());
        return switch (claim.channel()) {
            case SMS -> {
                var outgoing = new OutgoingSms(Objects.requireNonNull(order.mobile()), messages.sms(type, order),
                        claim.dedupeKey());
                yield () -> sms.send(outgoing);
            }
            case EMAIL -> {
                if (order.email() == null || order.email().isBlank()) yield null;
                var outgoing = new OutgoingEmail(order.email(), messages.emailSubject(type, order),
                        messages.emailBody(type, order), claim.dedupeKey());
                yield () -> email.send(outgoing);
            }
        };
    }

    /** Records the attempt's result through the attempt fence; a late result (0 rows) is simply discarded. */
    private void record(NotificationRepository.Claim claim, OutcomeCode outcome, Instant now) {
        var transition = outcome == null ? DeliveryPolicy.sent() : policy.after(outcome, claim.attempt(), now);
        step("record", () -> write.execute(status ->
                repository.record(claim.id(), claim.attempt(), outcome == null, transition, now)));
    }

    private void step(String step, Runnable action) {
        try {
            action.run();
        } catch (RuntimeException failure) {
            failed(step, failure);
        }
    }

    private void failed(String step, RuntimeException failure) {
        LOGGER.warn("notification.worker.failed step={} error={}", step, failure.getClass().getName());
        signals.stepFailed(step);
    }
}
