package bd.mediwish.auth;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;

import java.sql.Types;
import java.time.Instant;
import java.util.UUID;

/**
 * One Admin recovery check: the audit record of the check and, while {@code codeHash} is set, the Customer's live
 * recovery code. Only the code state ({@code codeHash}, {@code wrongCodes}, {@code completedAt}) ever changes; the
 * code itself is never stored.
 */
@Entity
@Table(name = "account_recovery_checks")
public class AccountRecoveryCheck {
    public enum Method { VIDEO_CALL, IN_PERSON }
    public enum Outcome { VERIFIED, NOT_VERIFIED }

    @Id @Column(updatable = false) private UUID id;
    @Column(name = "command_id", nullable = false, updatable = false) private UUID commandId;
    @Column(name = "occurred_at", nullable = false, updatable = false) private Instant occurredAt;
    @Column(name = "actor_user_id", updatable = false) private UUID actorUserId;
    @Column(name = "target_user_id", updatable = false) private UUID targetUserId;
    @Enumerated(EnumType.STRING) @Column(nullable = false, length = 16, updatable = false) private Method method;
    @Enumerated(EnumType.STRING) @Column(nullable = false, length = 16, updatable = false) private Outcome outcome;
    @Column(name = "request_id", length = 64, updatable = false) private String requestId;
    @JdbcTypeCode(Types.CHAR)
    @Column(name = "code_hash", columnDefinition = "char(64)") private String codeHash;
    @Column(name = "code_expires_at", updatable = false) private Instant codeExpiresAt;
    @Column(name = "wrong_codes", nullable = false) private short wrongCodes;
    @Column(name = "completed_at") private Instant completedAt;

    protected AccountRecoveryCheck() {}

    /** A {@code NOT_VERIFIED} check passes a null hash and expiry. */
    AccountRecoveryCheck(UUID commandId, Instant occurredAt, UUID actorUserId, UUID targetUserId, Method method,
                         Outcome outcome, String requestId, String codeHash, Instant codeExpiresAt) {
        this.id = UUID.randomUUID();
        this.commandId = commandId;
        this.occurredAt = occurredAt;
        this.actorUserId = actorUserId;
        this.targetUserId = targetUserId;
        this.method = method;
        this.outcome = outcome;
        this.requestId = requestId;
        this.codeHash = codeHash;
        this.codeExpiresAt = codeExpiresAt;
    }

    UUID id() { return id; }
    UUID commandId() { return commandId; }
    Instant occurredAt() { return occurredAt; }
    UUID actorUserId() { return actorUserId; }
    UUID targetUserId() { return targetUserId; }
    Method method() { return method; }
    Outcome outcome() { return outcome; }
    String codeHash() { return codeHash; }
    Instant codeExpiresAt() { return codeExpiresAt; }
    int wrongCodes() { return wrongCodes; }
    Instant completedAt() { return completedAt; }

    /** Consumed, replaced, voided or found expired: the code stops working; its expiry stays as history. */
    void endCode() { codeHash = null; }

    /** The last allowed wrong code ends the code. */
    void countWrongCode() {
        wrongCodes++;
        if (wrongCodes >= AccountRecoveryRules.MAX_WRONG_CODES) endCode();
    }

    void complete(Instant at) {
        endCode();
        completedAt = at;
    }
}
