package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.order.StaffOrderRepository.instant;

/**
 * Ticket 42 native SQL for {@code cod_collections} in the caller's transaction (implementation plan D1, D8, D9, D20).
 * Every writer holds the Order row lock ({@link StaffOrderRepository#lockForCollection}) and bumps the Order version, and
 * {@link #active} is read in a statement after that lock (Ticket 37 D7), so it sees every collection committed before
 * the lock was granted. Rows are never deleted; a void sets the void columns once and leaves the amount, time and note
 * as recorded. {@code users} is read only for the recorder's and voider's usernames.
 */
@Repository
class CodCollectionRepository {
    private static final String INSERT = """
            INSERT INTO cod_collections (id, order_id, amount, collected_at, note, order_version, actor_user_id,
                recorded_at, request_id)
            VALUES (:id, :orderId, :amount, :collectedAt, CAST(:note AS varchar), :version, :actor, :recordedAt,
                CAST(:requestId AS varchar))
            """;
    private static final String VOID_ACTIVE = """
            UPDATE cod_collections SET voided_at = :voidedAt, voided_by_user_id = :actor, void_reason = :reason,
                void_order_version = :version
            WHERE order_id = :orderId AND voided_at IS NULL
            """;
    private static final String ACTIVE =
            "SELECT amount FROM cod_collections WHERE order_id = :orderId AND voided_at IS NULL";
    private static final String ACTIVE_COLLECTION =
            "SELECT amount, collected_at FROM cod_collections WHERE order_id = :orderId AND voided_at IS NULL";
    private static final String LIST = """
            SELECT c.amount, c.collected_at, c.recorded_at, a.username, c.note, c.voided_at, v.username, c.void_reason
            FROM cod_collections c
            LEFT JOIN users a ON a.id = c.actor_user_id
            LEFT JOIN users v ON v.id = c.voided_by_user_id
            WHERE c.order_id = :orderId ORDER BY c.order_version
            """;

    private final EntityManager entities;

    CodCollectionRepository(EntityManager entities) {
        this.entities = entities;
    }

    /**
     * One active collection; {@code version} is the Order's version after the record and {@code note} the stripped note
     * or {@code null}.
     */
    void insert(UUID id, UUID orderId, BigDecimal amount, Instant collectedAt, String note, long version, UUID actor,
                Instant recordedAt, String requestId) {
        entities.createNativeQuery(INSERT)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("amount", amount)
                .setParameter("collectedAt", collectedAt)
                .setParameter("note", note)
                .setParameter("version", version)
                .setParameter("actor", actor)
                .setParameter("recordedAt", recordedAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /** Voids the Order's one active collection; {@code version} is the Order's version after the void. */
    void voidActive(UUID orderId, long version, UUID actor, Instant voidedAt, String reason) {
        int rows = entities.createNativeQuery(VOID_ACTIVE)
                .setParameter("orderId", orderId)
                .setParameter("voidedAt", voidedAt)
                .setParameter("actor", actor)
                .setParameter("reason", reason)
                .setParameter("version", version)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Collection was not voided");
    }

    /** The active collection's amount, or {@code null}; read after the Order row lock. */
    BigDecimal active(UUID orderId) {
        List<?> rows = entities.createNativeQuery(ACTIVE).setParameter("orderId", orderId).getResultList();
        return rows.isEmpty() ? null : (BigDecimal) rows.getFirst();
    }

    /** Ticket 36 D6: the active collection's amount and time, or {@code null}; the text form holds neither. */
    record ActiveCollection(BigDecimal amount, Instant collectedAt) {
        @Override
        public String toString() {
            return "ActiveCollection[]";
        }
    }

    /** Ticket 36 D6, D7: the active collection in one statement after the Order row lock, or {@code null}. */
    ActiveCollection activeCollection(UUID orderId) {
        List<?> rows = entities.createNativeQuery(ACTIVE_COLLECTION).setParameter("orderId", orderId).getResultList();
        if (rows.isEmpty()) return null;
        Object[] row = (Object[]) rows.getFirst();
        return new ActiveCollection((BigDecimal) row[0], instant(row[1]));
    }

    /** Every collection of the Order, voided ones included, oldest first by the Order version each produced. */
    List<StaffOrderViews.CollectionEntry> list(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LIST).setParameter("orderId", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.CollectionEntry.of(
                (BigDecimal) row[0], instant(row[1]), instant(row[2]), (String) row[3], (String) row[4],
                row[5] == null ? null : instant(row[5]), (String) row[6], (String) row[7])).toList();
    }
}
