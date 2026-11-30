package bd.mediwish.auth;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/** After a confirmed email or mobile change: audit it and end the User's other sessions, keeping the current one. */
@Component
public class ContactChangeSecurity {
    private final SessionService sessions;
    private final SecurityAuditLog audit;

    ContactChangeSecurity(SessionService sessions, SecurityAuditLog audit) {
        this.sessions = sessions;
        this.audit = audit;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void changed(UUID userId, boolean emailChanged, boolean mobileChanged, UUID currentSessionId) {
        if (!emailChanged && !mobileChanged) return;
        if (emailChanged) audit.record(SecurityAuditEvent.Type.EMAIL_CHANGED, userId, currentSessionId);
        if (mobileChanged) audit.record(SecurityAuditEvent.Type.MOBILE_CHANGED, userId, currentSessionId);
        sessions.revokeOthersForUser(userId, currentSessionId,
                emailChanged ? RevocationReason.EMAIL_CHANGED : RevocationReason.MOBILE_CHANGED);
    }
}
