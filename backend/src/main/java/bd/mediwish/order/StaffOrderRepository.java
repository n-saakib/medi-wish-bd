package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 34 native SQL for the staff Order queue, details and confirmation, in the caller's transaction. Reads only
 * {@code orders}, {@code order_lines} and {@code order_status_changes}; {@code users} is read only for the audit
 * actor's username and, under the confirm lock, whether the Order's customer has an email. No statement selects the
 * customer's user id, the guest password verifier, the placement identity or discount internals; the detail reads
 * only the guest credential version (Ticket 45). The only {@code UPDATE}
 * sets {@code status} and {@code version}; the snapshot columns are never written.
 */
@Repository
class StaffOrderRepository {
    private static final String COUNT_ALL = "SELECT count(*) FROM orders";
    private static final String COUNT_STATUS = "SELECT count(*) FROM orders WHERE status = :status";
    /** {@code %1$s} is the optional status filter, {@code %2$s} the sort direction. */
    private static final String PAGE = """
            SELECT o.id, o.tracking_number, o.placed_at, o.customer_user_id IS NULL, o.status,
                EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation),
                o.payment_method, o.original_total
            FROM orders o %1$s ORDER BY o.placed_at %2$s, o.id %2$s LIMIT :limit OFFSET :offset
            """;
    private static final String HEADER = """
            SELECT id, tracking_number, version, customer_user_id IS NULL, status, payment_method, placed_at,
                items_total, saving_total, delivery_fee, original_total, recipient_name, mobile, address_line, city,
                guest_credential_version
            FROM orders WHERE id = :id
            """;
    private static final String LINES = """
            SELECT name, generic_name, sale_unit, quantity, unit_price, line_total, require_validation
            FROM order_lines WHERE order_id = :id ORDER BY line_number
            """;
    private static final String HISTORY = """
            SELECT c.to_status, c.occurred_at, u.username FROM order_status_changes c
            LEFT JOIN users u ON u.id = c.actor_user_id
            WHERE c.order_id = :id ORDER BY c.occurred_at, c.order_version
            """;
    private static final String LOCK = """
            SELECT o.status, o.version, u.email IS NOT NULL FROM orders o
            LEFT JOIN users u ON u.id = o.customer_user_id
            WHERE o.id = :id FOR UPDATE OF o
            """;
    private static final String MARK_CONFIRMED =
            "UPDATE orders SET status = 'CONFIRMED', version = version + 1 WHERE id = :id";
    private static final String INSERT_STATUS_CHANGE = """
            INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id,
                occurred_at, request_id)
            VALUES (:id, :orderId, 'PLACED', 'CONFIRMED', :version, :actor, :occurredAt, CAST(:requestId AS varchar))
            """;
    private static final String INSERT_OUTBOX = """
            INSERT INTO outbox_events (id, event_type, order_id, created_at)
            VALUES (:id, 'ORDER_CONFIRMED', :orderId, :createdAt)
            """;

    private final EntityManager entities;

    StaffOrderRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** The Order's state under its row lock; {@code customerHasEmail} is false for a guest Order. Never returned. */
    record ConfirmLock(String status, long version, boolean customerHasEmail) {}

    /** Orders with {@code status}, or all Orders when it is {@code null}. */
    long count(String status) {
        Query query = status == null ? entities.createNativeQuery(COUNT_ALL)
                : entities.createNativeQuery(COUNT_STATUS).setParameter("status", status);
        return ((Number) query.getSingleResult()).longValue();
    }

    /**
     * One page: {@code PLACED} oldest first (the longest-waiting Order on top), {@code CONFIRMED} and all newest
     * first. {@code offset} is a {@code long} so the last valid page cannot overflow.
     */
    List<StaffOrderViews.QueueItem> page(String status, long offset, int limit) {
        String sql = PAGE.formatted(status == null ? "" : "WHERE o.status = :status",
                "PLACED".equals(status) ? "ASC" : "DESC");
        Query query = entities.createNativeQuery(sql).setParameter("limit", limit).setParameter("offset", offset);
        if (status != null) query.setParameter("status", status);
        List<?> rows = query.getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.QueueItem.of((UUID) row[0],
                (String) row[1], instant(row[2]), (Boolean) row[3], (String) row[4], (Boolean) row[5],
                (String) row[6], (BigDecimal) row[7])).toList();
    }

    Optional<StaffOrderViews.Header> header(UUID orderId) {
        List<?> rows = entities.createNativeQuery(HEADER).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new StaffOrderViews.Header((UUID) row[0], (String) row[1], ((Number) row[2]).longValue(),
                (Boolean) row[3], (String) row[4], (String) row[5], instant(row[6]),
                OrderHistoryViews.Summary.of((BigDecimal) row[7], (BigDecimal) row[8], (BigDecimal) row[9],
                        (BigDecimal) row[10]),
                new OrderHistoryViews.Delivery((String) row[11], (String) row[12], (String) row[13],
                        (String) row[14]), ((Number) row[15]).intValue()));
    }

    /** The lines in placement order. */
    List<StaffOrderViews.OrderLine> lines(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LINES).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.OrderLine.of((String) row[0],
                (String) row[1], (String) row[2], ((Number) row[3]).intValue(), (BigDecimal) row[4],
                (BigDecimal) row[5], (Boolean) row[6])).toList();
    }

    /** The stored status changes in order, with the actor's username ({@code null} once the actor is deleted). */
    List<StaffOrderViews.HistoryEntry> history(UUID orderId) {
        List<?> rows = entities.createNativeQuery(HISTORY).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.HistoryEntry.of((String) row[0],
                instant(row[1]), (String) row[2])).toList();
    }

    /** Locks the Order row (not the customer's) until the transaction ends; empty when no Order has the id. */
    Optional<ConfirmLock> lockForConfirm(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new ConfirmLock((String) row[0], ((Number) row[1]).longValue(), (Boolean) row[2]));
    }

    void markConfirmed(UUID orderId) {
        int rows = entities.createNativeQuery(MARK_CONFIRMED).setParameter("id", orderId).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Order was not updated");
    }

    /** The audit row of {@code PLACED -> CONFIRMED}; {@code version} is the Order's version after the change. */
    void insertStatusChange(UUID id, UUID orderId, long version, UUID actor, Instant occurredAt, String requestId) {
        entities.createNativeQuery(INSERT_STATUS_CHANGE)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("version", version)
                .setParameter("actor", actor)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /** The {@code ORDER_CONFIRMED} intent; as Ticket 25's, it carries no payload. */
    void insertOutbox(UUID id, UUID orderId, Instant createdAt) {
        entities.createNativeQuery(INSERT_OUTBOX)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("createdAt", createdAt)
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
