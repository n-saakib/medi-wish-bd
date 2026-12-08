package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.RecoveryCommandConflictException;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.notification.EmailTransport;
import bd.mediwish.notification.OutgoingEmail;
import bd.mediwish.notification.SendResult;
import bd.mediwish.settings.StoreSettingsService;
import org.slf4j.MDC;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.random.RandomGenerator;

/**
 * Ticket 32 optional immediate guest password email (plan D7–D9). The limiter slot comes first, then the caller's own
 * guest Order (Tracking Number and binding scope) is read and its Argon2 verifier checked outside any transaction. One
 * short transaction locks the Order, replays a recorded command without sending, refuses a replaced password, an
 * unavailable option or a reached cap, and records a {@code SENDING} attempt. The email goes synchronously to the
 * Order's stored checkout email only, outside any transaction, and a second short transaction records the outcome. A
 * row left {@code SENDING} reads as {@code UNKNOWN}; nothing ever resends it. The password is neither stored nor
 * logged. Servlet only, as its {@link EmailTransport}.
 */
@Service
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class GuestPasswordEmailService {
    /** Send attempts per Order, any outcome (plan Q1). */
    static final int CAP = 3;

    private final GuestPasswordEmailRepository repository;
    private final GuestLookupLimiter limiter;
    private final PasswordEncoder passwords;
    private final StoreSettingsService settings;
    private final EmailTransport transport;
    private final GuestPasswordEmailMessages messages;
    private final Clock clock;
    private final RandomGenerator random;
    private final TransactionTemplate read;
    private final TransactionTemplate write;

    GuestPasswordEmailService(GuestPasswordEmailRepository repository, GuestLookupLimiter limiter,
                              PasswordEncoder passwords, StoreSettingsService settings, EmailTransport transport,
                              GuestPasswordEmailMessages messages, PlatformTransactionManager transactions, Clock clock,
                              SecureRandom random) {
        this.repository = repository;
        this.limiter = limiter;
        this.passwords = passwords;
        this.settings = settings;
        this.transport = transport;
        this.messages = messages;
        this.clock = clock;
        this.random = random;
        this.read = new TransactionTemplate(transactions);
        this.read.setReadOnly(true);
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** The answer (plan D10): no address, password or message id. */
    record Result(UUID commandId, String outcome, boolean replayed) {}

    /** A recorded {@code SENDING} attempt and where it goes; {@code toString} leaves out the recipient. */
    private record Attempt(String guestEmail, String messageId) {
        @Override
        public String toString() {
            return "Attempt[messageId=" + messageId + "]";
        }
    }

    Result send(String scope, GuestPasswordEmailRequests.Send command, String client) {
        if (!limiter.tryAcquire(command.trackingNumber(), client)) throw new TooManyAttemptsException();
        var credential = read.execute(status -> repository.credential(command.trackingNumber(), scope))
                .orElseThrow(AuthenticationFailedException::new);
        if (!passwords.matches(command.password(), credential.verifier())) throw new AuthenticationFailedException();

        Object prepared = write.execute(status -> prepare(credential, command));
        if (prepared instanceof Result replay) return replay;
        var attempt = (Attempt) prepared;
        String state = deliver(attempt, command);
        try {
            Instant now = now();
            Integer rows = write.execute(status -> repository.finish(command.commandId(), state, now));
            return new Result(command.commandId(), rows != null && rows == 1 ? state : "UNKNOWN", false);
        } catch (RuntimeException notRecorded) {
            // The row stays SENDING, which every reader reports as UNKNOWN.
            return new Result(command.commandId(), "UNKNOWN", false);
        }
    }

    /** Plan D7 step 7, under the Order's row lock; a {@link Result} is a replay, an {@link Attempt} a new send. */
    private Object prepare(GuestPasswordEmailRepository.Credential credential, GuestPasswordEmailRequests.Send command) {
        var locked = repository.lock(credential.orderId()).orElseThrow(AuthenticationFailedException::new);
        var earlier = repository.findCommand(command.commandId());
        if (earlier.isPresent()) {
            if (!earlier.get().orderId().equals(credential.orderId())) throw new RecoveryCommandConflictException();
            String state = earlier.get().state();
            return new Result(command.commandId(), "SENDING".equals(state) ? "UNKNOWN" : state, true);
        }
        if (locked.version() != credential.version()) throw new AuthenticationFailedException();
        if (locked.guestEmail() == null || !settings.guestPasswordEmailEnabled()) {
            throw new PasswordEmailUnavailableException();
        }
        if (repository.attempts(credential.orderId()) >= CAP) throw new TooManyAttemptsException();
        String messageId = GuestPasswordEmailMessages.messageId(random);
        repository.insert(command.commandId(), credential.orderId(), credential.version(), messageId, now(),
                MDC.get("requestId"));
        return new Attempt(locked.guestEmail(), messageId);
    }

    /**
     * Renders and sends once (plan D8): Accepted is {@code SENT}; Rejected, Unavailable or a local render failure
     * before the call is {@code FAILED}; Unknown or any exception from the adapter is {@code UNKNOWN}.
     */
    private String deliver(Attempt attempt, GuestPasswordEmailRequests.Send command) {
        GuestPasswordEmailMessages.Rendered rendered;
        try {
            rendered = messages.render(command.trackingNumber(), command.password());
        } catch (RuntimeException renderFailure) {
            return "FAILED";
        }
        SendResult result;
        try {
            result = transport.send(new OutgoingEmail(attempt.guestEmail(), rendered.subject(), rendered.body(),
                    attempt.messageId()));
        } catch (RuntimeException uncertain) {
            return "UNKNOWN";
        }
        return switch (result) {
            case SendResult.Accepted ignored -> "SENT";
            case SendResult.Rejected ignored -> "FAILED";
            case SendResult.Unavailable ignored -> "FAILED";
            case SendResult.Unknown ignored -> "UNKNOWN";
            case null -> "UNKNOWN";
        };
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
