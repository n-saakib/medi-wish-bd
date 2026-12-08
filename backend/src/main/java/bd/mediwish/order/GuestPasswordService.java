package bd.mediwish.order;

import bd.mediwish.auth.RecoveryCommandConflictException;
import bd.mediwish.order.GuestPasswordRequests.Outcome;
import bd.mediwish.order.GuestPasswordRequests.Regenerate;
import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * Ticket 45 staff-assisted guest password regeneration (ADR-0030, plan D3–D6). One transaction locks the guest Order,
 * replays a recorded command without its secret, refuses a moved credential version, then writes: a verified command
 * replaces the verifier and increments the credential version (revoking the old password and every derived tracking
 * token) together with its audit row; a not-verified command writes only the audit row. Argon2 runs before the
 * transaction, so no row lock is held while it works; the generated password leaves only in the fresh answer.
 */
@Service
class GuestPasswordService {
    private final GuestPasswordRepository repository;
    private final PasswordEncoder passwords;
    private final TransactionTemplate transaction;
    private final Clock clock;
    private final SecureRandom random;

    GuestPasswordService(GuestPasswordRepository repository, PasswordEncoder passwords,
                         PlatformTransactionManager transactions, Clock clock, SecureRandom random) {
        this.repository = repository;
        this.passwords = passwords;
        this.transaction = new TransactionTemplate(transactions);
        this.transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.clock = clock;
        this.random = random;
    }

    GuestPasswordViews.Result regenerate(UUID orderId, Regenerate command, UUID actorId) {
        boolean verified = command.outcome() == Outcome.VERIFIED;
        String password = verified ? GuestPasswords.generate(random) : null;
        String verifier = verified ? passwords.encode(GuestPasswords.canonical(password)) : null;
        return transaction.execute(status -> write(orderId, command, actorId, password, verifier));
    }

    private GuestPasswordViews.Result write(UUID orderId, Regenerate command, UUID actorId, String password,
                                            String verifier) {
        var locked = repository.lock(orderId).filter(GuestPasswordRepository.Lock::guest)
                .orElseThrow(OrderNotFoundException::new);
        var earlier = repository.findCommand(command.commandId());
        if (earlier.isPresent()) return replay(earlier.get(), command, orderId, actorId);
        if (locked.credentialVersion() != command.credentialVersion()) throw new StaleUpdateException();

        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        Integer after = null;
        if (password != null) {
            repository.replaceVerifier(orderId, command.credentialVersion(), verifier);
            after = command.credentialVersion() + 1;
        }
        repository.insert(command.commandId(), orderId, actorId, GuestPasswordRequests.methods(command.methods()),
                command.outcome().name(), command.note(), command.credentialVersion(), after, now,
                MDC.get("requestId"));
        return new GuestPasswordViews.Result(command.commandId(), command.outcome().name(), now.toString(),
                after == null ? command.credentialVersion() : after, password, false);
    }

    /** The same Order, actor and outcome replay without a secret or a write; any other reuse of the id conflicts. */
    private static GuestPasswordViews.Result replay(GuestPasswordRepository.Recorded earlier, Regenerate command,
                                                    UUID orderId, UUID actorId) {
        if (!orderId.equals(earlier.orderId()) || !actorId.equals(earlier.actorUserId())
                || !command.outcome().name().equals(earlier.outcome())) throw new RecoveryCommandConflictException();
        int version = earlier.credentialVersion() == null ? earlier.expectedVersion() : earlier.credentialVersion();
        return new GuestPasswordViews.Result(command.commandId(), earlier.outcome(),
                earlier.occurredAt().toString(), version, null, true);
    }
}
