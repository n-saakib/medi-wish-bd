package bd.mediwish.auth;

import bd.mediwish.auth.AccountRecoveryCheck.Method;
import bd.mediwish.auth.AccountRecoveryCheck.Outcome;
import bd.mediwish.auth.AccountRecoveryRules.Decision;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.slf4j.MDC;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Support-assisted Customer recovery: an Admin records an identity check, a confirmed check issues a single-use code
 * shown once, and the Customer exchanges the code for a new password. Locks follow users, then
 * current_password_attempt_limits, then account_recovery_checks, then user_sessions.
 */
@Service
public class AccountRecoveryService {
    private final UserRepository users;
    private final AccountRecoveryCheckRepository checks;
    private final SessionService sessions;
    private final CurrentPasswordConfirmation currentPassword;
    private final SecurityAuditLog audit;
    private final PasswordEncoder passwords;
    private final TransactionTemplate transaction;
    private final Clock clock;
    private final SecureRandom random;

    AccountRecoveryService(UserRepository users, AccountRecoveryCheckRepository checks, SessionService sessions,
                           CurrentPasswordConfirmation currentPassword, SecurityAuditLog audit, PasswordEncoder passwords,
                           PlatformTransactionManager transactions, Clock clock, SecureRandom random) {
        this.users = users;
        this.checks = checks;
        this.sessions = sessions;
        this.currentPassword = currentPassword;
        this.audit = audit;
        this.passwords = passwords;
        this.transaction = new TransactionTemplate(transactions);
        this.clock = clock;
        this.random = random;
    }

    public record CheckCommand(UUID commandId, Method method, Outcome outcome, String password) {
        @Override
        public String toString() {
            return "CheckCommand[commandId=" + commandId + ", method=" + method + ", outcome=" + outcome + "]";
        }
    }

    /** {@code recoveryCode} is set only in the one response that issues it. */
    public record CheckResult(UUID checkId, Instant recordedAt, Method method, Outcome outcome, String username,
                              String recoveryCode, Instant codeExpiresAt, boolean replayed) {
        @Override
        public String toString() {
            return "CheckResult[checkId=" + checkId + ", outcome=" + outcome + ", replayed=" + replayed + "]";
        }
    }

    public record CheckSummary(UUID checkId, Instant recordedAt, String actorUsername, Method method, Outcome outcome,
                               Instant completedAt) {}

    public record Overview(Decision eligibility, Instant pendingCodeExpiresAt, List<CheckSummary> checks) {}

    @Transactional(readOnly = true)
    public Overview overview(CurrentUser actor, UUID targetId) {
        User target = users.findById(targetId).filter(AccountRecoveryService::recoverable).orElseThrow(UserNotFoundException::new);
        Decision eligibility = AccountRecoveryRules.decide(actor.profile().role(), actor.userId(), target.id(), target.role());
        if (eligibility == Decision.ACTOR_DENIED) throw new AccessDeniedException("Access is denied.");
        Instant now = clock.instant();
        Instant pending = checks.findLiveForTarget(targetId).filter(check -> AccountRecoveryRules.usable(check, now))
                .map(AccountRecoveryCheck::codeExpiresAt).orElse(null);
        var history = checks.findLatestForTarget(targetId, PageRequest.of(0, AccountRecoveryRules.HISTORY_SIZE)).stream()
                .map(row -> new CheckSummary(row.getCheckId(), row.getRecordedAt(), row.getActorUsername(), row.getMethod(),
                        row.getOutcome(), row.getCompletedAt())).toList();
        return new Overview(eligibility, pending, history);
    }

    /**
     * Order: lock, session, target, rules, Admin password, replay, write. A refused target never runs Argon2 or moves
     * the Admin's password counter; a counted wrong password commits, so the transaction does not roll back for it.
     */
    @Transactional(noRollbackFor = CurrentPasswordInvalidException.class)
    public CheckResult recordCheck(CurrentUser actor, UUID targetId, CheckCommand command) {
        var locked = users.findAllByIdForUpdate(Set.copyOf(List.of(actor.userId(), targetId)));
        User caller = locked.stream().filter(user -> user.id().equals(actor.userId())).findFirst()
                .orElseThrow(AuthenticationRequiredException::new);
        try { sessions.requireActive(actor.sessionId(), caller.id(), clock.instant()); }
        catch (AuthenticationRequiredException ignored) { throw new AccessDeniedException("Access is denied."); }
        User target = locked.stream().filter(user -> user.id().equals(targetId)).findFirst()
                .filter(AccountRecoveryService::recoverable).orElseThrow(UserNotFoundException::new);
        switch (AccountRecoveryRules.decide(caller.role(), caller.id(), target.id(), target.role())) {
            case ACTOR_DENIED -> throw new AccessDeniedException("Access is denied.");
            case SELF, NOT_CUSTOMER -> throw new AccountRecoveryRefusedException();
            case ELIGIBLE -> { }
        }
        currentPassword.confirm(caller, command.password());
        var earlier = checks.findByCommandId(command.commandId());
        if (earlier.isPresent()) return replay(earlier.get(), caller, target, command);

        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        String code = null;
        Instant expiresAt = null;
        if (command.outcome() == Outcome.VERIFIED) {
            checks.endLiveCodes(target.id());
            code = AccountRecoveryRules.newCode(random);
            expiresAt = now.plus(AccountRecoveryRules.CODE_LIFETIME);
        }
        var check = checks.save(new AccountRecoveryCheck(command.commandId(), now, caller.id(), target.id(), command.method(),
                command.outcome(), MDC.get("requestId"), code == null ? null : AccountRecoveryRules.verifier(code), expiresAt));
        return new CheckResult(check.id(), now, command.method(), command.outcome(), target.username(),
                code == null ? null : AccountRecoveryRules.display(code), expiresAt, false);
    }

    /**
     * Exchanges a live code for a new password. Argon2 runs before any lock; every failure commits its outcome (a
     * counted wrong code, an ended code) and then answers the same {@link RecoveryCodeInvalidException}.
     */
    public void complete(String username, String normalizedCode, String newPassword) {
        String newHash = passwords.encode(newPassword);
        Boolean completed = transaction.execute(status -> completeLocked(username, normalizedCode, newHash));
        if (!Boolean.TRUE.equals(completed)) throw new RecoveryCodeInvalidException();
    }

    private boolean completeLocked(String username, String normalizedCode, String newHash) {
        User user = users.findByUsernameForUpdate(username).filter(found -> found.role() == UserRole.CUSTOMER && recoverable(found))
                .orElse(null);
        if (user == null) return false;
        AccountRecoveryCheck check = checks.findLiveForTargetForUpdate(user.id()).orElse(null);
        if (check == null) return false;
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (!AccountRecoveryRules.usable(check, now)) {
            check.endCode();
            return false;
        }
        if (!AccountRecoveryRules.matches(check.codeHash(), normalizedCode)) {
            check.countWrongCode();
            audit.record(SecurityAuditEvent.Type.ACCOUNT_RECOVERY_CODE_FAILED, user.id(), null);
            return false;
        }
        user.replacePasswordHash(newHash);
        check.complete(now);
        sessions.revokeAllForUser(user.id(), RevocationReason.ACCOUNT_RECOVERY);
        audit.record(SecurityAuditEvent.Type.ACCOUNT_RECOVERY_COMPLETED, user.id(), null);
        return true;
    }

    /** A closed account is gone for recovery (Ticket 47): its overview and checks are not found, and no code is exchanged. */
    private static boolean recoverable(User user) {
        return user.accountState() != AccountState.CLOSED;
    }

    private static CheckResult replay(AccountRecoveryCheck earlier, User caller, User target, CheckCommand command) {
        if (!caller.id().equals(earlier.actorUserId()) || !target.id().equals(earlier.targetUserId())
                || earlier.method() != command.method() || earlier.outcome() != command.outcome()) {
            throw new RecoveryCommandConflictException();
        }
        return new CheckResult(earlier.id(), earlier.occurredAt(), earlier.method(), earlier.outcome(), target.username(),
                null, null, true);
    }
}
