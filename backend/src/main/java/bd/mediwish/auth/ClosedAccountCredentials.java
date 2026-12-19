package bd.mediwish.auth;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * The credential half of Account Closure completion (Ticket 47), the one public entry into {@code auth} for the closure
 * package. {@link #retire} runs only inside the completion's transaction, with the User row already locked: it revokes
 * every session, ends live recovery codes, deletes the current-password attempt counter and records one
 * {@code ACCOUNT_CLOSED} audit row (subject id, no session). The unusable password marker itself is written by
 * {@code User.completeClosure}. {@link #hadStaffRole} tells the completion whether the username must survive as the
 * actor name of retained staff history (an Admin once gave or took away a role of this account).
 */
@Component
public class ClosedAccountCredentials {
    private final SessionService sessions;
    private final AccountRecoveryCheckRepository recoveryChecks;
    private final CurrentPasswordAttemptLimitRepository attempts;
    private final SecurityAuditLog audit;
    private final UserRoleChangeRepository roleChanges;

    ClosedAccountCredentials(SessionService sessions, AccountRecoveryCheckRepository recoveryChecks,
                             CurrentPasswordAttemptLimitRepository attempts, SecurityAuditLog audit,
                             UserRoleChangeRepository roleChanges) {
        this.sessions = sessions;
        this.recoveryChecks = recoveryChecks;
        this.attempts = attempts;
        this.audit = audit;
        this.roleChanges = roleChanges;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void retire(UUID userId) {
        sessions.revokeAllForUser(userId, RevocationReason.ACCOUNT_CLOSED);
        recoveryChecks.endLiveCodes(userId);
        attempts.deleteById(userId);
        audit.record(SecurityAuditEvent.Type.ACCOUNT_CLOSED, userId, null);
    }

    /** Whether any role change targets this account (a demoted Moderator or DeliveryPerson always has one). */
    public boolean hadStaffRole(UUID userId) {
        return roleChanges.existsByTargetUserId(userId);
    }
}
