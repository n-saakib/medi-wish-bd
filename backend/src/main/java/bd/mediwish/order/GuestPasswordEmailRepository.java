package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 32 native SQL, in the caller's transaction: the guest credential of the caller's own Order, the Order's lock,
 * and the nonsecret {@code guest_password_emails} outcome rows (no recipient, subject, body, password or hash). The only
 * reader of {@code orders.guest_email} is {@link #lock}.
 */
@Repository
class GuestPasswordEmailRepository {
    private static final String CREDENTIAL = """
            SELECT id, guest_password_verifier, guest_credential_version FROM orders
            WHERE tracking_number = :trackingNumber AND guest_binding_hash = :scope AND customer_user_id IS NULL
            """;
    private static final String LOCK = """
            SELECT guest_credential_version, guest_email FROM orders WHERE id = :id FOR UPDATE
            """;
    private static final String FIND_COMMAND = "SELECT order_id, state FROM guest_password_emails WHERE id = :id";
    private static final String COUNT = "SELECT count(*) FROM guest_password_emails WHERE order_id = :orderId";
    private static final String INSERT = """
            INSERT INTO guest_password_emails (id, order_id, credential_version, message_id, state, requested_at,
                request_id)
            VALUES (:id, :orderId, :version, :messageId, 'SENDING', :requestedAt, CAST(:requestId AS varchar))
            """;
    private static final String FINISH = """
            UPDATE guest_password_emails SET state = :state, completed_at = :completedAt
            WHERE id = :id AND state = 'SENDING'
            """;

    private final EntityManager entities;

    GuestPasswordEmailRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** A guest Order's credential; {@code toString} leaves out the verifier. */
    record Credential(UUID orderId, String verifier, int version) {
        @Override
        public String toString() {
            return "Credential[orderId=" + orderId + ", version=" + version + "]";
        }
    }

    /** The Order's credential version and checkout email (null when none) under its row lock. */
    record Locked(int version, String guestEmail) {
        @Override
        public String toString() {
            return "Locked[version=" + version + "]";
        }
    }

    /** A recorded command: its Order and state. */
    record Recorded(UUID orderId, String state) {}

    /** The guest Order with this Tracking Number placed under this binding scope; empty for any other Order. */
    Optional<Credential> credential(String trackingNumber, String scope) {
        List<?> rows = entities.createNativeQuery(CREDENTIAL).setParameter("trackingNumber", trackingNumber)
                .setParameter("scope", scope).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Credential((UUID) row[0], (String) row[1], ((Number) row[2]).intValue()));
    }

    /** Locks the Order row until the transaction ends; empty when no Order has the id. */
    Optional<Locked> lock(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Locked(((Number) row[0]).intValue(), (String) row[1]));
    }

    Optional<Recorded> findCommand(UUID commandId) {
        List<?> rows = entities.createNativeQuery(FIND_COMMAND).setParameter("id", commandId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Recorded((UUID) row[0], (String) row[1]));
    }

    /** Every send attempt recorded for the Order, whatever its outcome. */
    long attempts(UUID orderId) {
        return ((Number) entities.createNativeQuery(COUNT).setParameter("orderId", orderId).getSingleResult())
                .longValue();
    }

    void insert(UUID id, UUID orderId, int version, String messageId, Instant requestedAt, String requestId) {
        entities.createNativeQuery(INSERT)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("version", version)
                .setParameter("messageId", messageId)
                .setParameter("requestedAt", requestedAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /** Sets the final state of a {@code SENDING} row; 0 when it is no longer {@code SENDING}. */
    int finish(UUID id, String state, Instant completedAt) {
        return entities.createNativeQuery(FINISH)
                .setParameter("id", id)
                .setParameter("state", state)
                .setParameter("completedAt", completedAt)
                .executeUpdate();
    }
}
