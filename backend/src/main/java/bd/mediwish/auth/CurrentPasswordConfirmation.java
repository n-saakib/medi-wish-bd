package bd.mediwish.auth;

import bd.mediwish.user.User;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;

/**
 * Confirms the signed-in User's current password before an email or mobile change, before an account-closure request,
 * and an Admin's own password before each account-recovery command. Runs in the caller's transaction (ProfileService,
 * AccountClosureService, AccountRecoveryService) under its User lock, which also serializes the per-User attempt
 * counter; all three callers share that counter.
 */
@Component
public class CurrentPasswordConfirmation {
    private final CurrentPasswordAttemptLimitRepository limits;
    private final PasswordEncoder passwords;
    private final SecurityAuditLog audit;
    private final AuthProperties.CurrentPassword settings;
    private final Clock clock;

    CurrentPasswordConfirmation(CurrentPasswordAttemptLimitRepository limits, PasswordEncoder passwords,
                                SecurityAuditLog audit, AuthProperties properties, Clock clock) {
        this.limits = limits;
        this.passwords = passwords;
        this.audit = audit;
        this.settings = properties.currentPassword();
        this.clock = clock;
    }

    /**
     * Throws {@link TooManyAttemptsException} while the window is exhausted, without running Argon2, and
     * {@link CurrentPasswordInvalidException} for a missing or wrong password. The caller must not roll back the
     * counted attempt, so this participating method and the caller's transaction both use {@code noRollbackFor} for
     * the invalid-password exception; otherwise the shared transaction is marked rollback-only and its commit fails.
     */
    @Transactional(propagation = Propagation.MANDATORY, noRollbackFor = CurrentPasswordInvalidException.class)
    public void confirm(User user, String password) {
        var now = clock.instant();
        var previous = limits.findByIdForUpdate(user.id()).orElse(null);
        if (!CurrentPasswordAttemptLimit.allows(previous, now, settings.attemptsPerWindow(), settings.window())) {
            throw new TooManyAttemptsException();
        }
        if (password == null || password.isBlank() || !passwords.matches(password, user.passwordHash())) {
            limits.save(CurrentPasswordAttemptLimit.afterWrongAttempt(user.id(), previous, now, settings.window()));
            audit.record(SecurityAuditEvent.Type.CURRENT_PASSWORD_FAILED, user.id(), null);
            throw new CurrentPasswordInvalidException();
        }
        if (previous != null) limits.delete(previous);
    }
}
