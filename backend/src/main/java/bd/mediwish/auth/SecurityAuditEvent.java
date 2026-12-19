package bd.mediwish.auth;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** One security audit row; it has no free-text column, so no secret can be written into it. */
@Entity
@Table(name = "security_audit_events")
public class SecurityAuditEvent {
    public enum Type {
        FIRST_ADMIN_PROVISIONED,
        EMAIL_CHANGED,
        MOBILE_CHANGED,
        CURRENT_PASSWORD_FAILED,
        ACCOUNT_RECOVERY_CODE_FAILED,
        ACCOUNT_RECOVERY_COMPLETED,
        ACCOUNT_CLOSED
    }

    @Id
    private UUID id;
    @Column(name = "occurred_at", nullable = false, updatable = false)
    private Instant occurredAt;
    @Enumerated(EnumType.STRING)
    @Column(name = "event_type", nullable = false, length = 64, updatable = false)
    private Type eventType;
    @Column(name = "subject_user_id", updatable = false)
    private UUID subjectUserId;
    @Column(name = "session_id", updatable = false)
    private UUID sessionId;
    @Column(name = "request_id", length = 64, updatable = false)
    private String requestId;

    protected SecurityAuditEvent() {}

    SecurityAuditEvent(Instant occurredAt, Type eventType, UUID subjectUserId, UUID sessionId, String requestId) {
        this.id = UUID.randomUUID();
        this.occurredAt = occurredAt;
        this.eventType = eventType;
        this.subjectUserId = subjectUserId;
        this.sessionId = sessionId;
        this.requestId = requestId;
    }
}
