package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 45 native SQL, in the caller's transaction. The only {@code UPDATE} sets the guest verifier and credential
 * version of one guest Order at an expected version; the audit row holds no password, verifier or hash.
 */
@Repository
class GuestPasswordRepository {
    private static final String LOCK = """
            SELECT customer_user_id IS NULL, guest_credential_version FROM orders WHERE id = :id FOR UPDATE
            """;
    private static final String FIND_COMMAND = """
            SELECT order_id, actor_user_id, outcome, expected_version, credential_version, occurred_at
            FROM guest_password_regenerations WHERE id = :id
            """;
    private static final String REPLACE_VERIFIER = """
            UPDATE orders SET guest_password_verifier = :verifier,
                guest_credential_version = guest_credential_version + 1
            WHERE id = :id AND customer_user_id IS NULL AND guest_credential_version = :expected
            """;
    private static final String INSERT = """
            INSERT INTO guest_password_regenerations (id, order_id, actor_user_id, methods, outcome, note,
                expected_version, credential_version, occurred_at, request_id)
            VALUES (:id, :orderId, :actor, :methods, :outcome, :note, :expected, CAST(:version AS integer),
                :occurredAt, CAST(:requestId AS varchar))
            """;

    private final EntityManager entities;

    GuestPasswordRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** The Order's type and credential version under its row lock. */
    record Lock(boolean guest, int credentialVersion) {}

    /** A recorded command; {@code credentialVersion} is {@code null} for {@code NOT_VERIFIED}. */
    record Recorded(UUID orderId, UUID actorUserId, String outcome, int expectedVersion, Integer credentialVersion,
                    Instant occurredAt) {}

    /** Locks the Order row until the transaction ends; empty when no Order has the id. */
    Optional<Lock> lock(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Lock((Boolean) row[0], ((Number) row[1]).intValue()));
    }

    Optional<Recorded> findCommand(UUID commandId) {
        List<?> rows = entities.createNativeQuery(FIND_COMMAND).setParameter("id", commandId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Recorded((UUID) row[0], (UUID) row[1], (String) row[2], ((Number) row[3]).intValue(),
                row[4] == null ? null : ((Number) row[4]).intValue(), instant(row[5])));
    }

    void replaceVerifier(UUID orderId, int expected, String verifier) {
        int rows = entities.createNativeQuery(REPLACE_VERIFIER)
                .setParameter("id", orderId)
                .setParameter("expected", expected)
                .setParameter("verifier", verifier)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Guest credential was not updated");
    }

    void insert(UUID id, UUID orderId, UUID actor, String methods, String outcome, String note, int expected,
                Integer credentialVersion, Instant occurredAt, String requestId) {
        entities.createNativeQuery(INSERT)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("actor", actor)
                .setParameter("methods", methods)
                .setParameter("outcome", outcome)
                .setParameter("note", note)
                .setParameter("expected", expected)
                .setParameter("version", credentialVersion)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case Instant instant -> instant;
            case OffsetDateTime offset -> offset.toInstant();
            case Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalStateException("Unexpected timestamp type");
        };
    }
}
