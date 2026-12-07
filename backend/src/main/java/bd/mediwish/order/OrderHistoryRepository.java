package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 33 native SQL reads of the signed-in User's own Orders, in the caller's transaction. Every Order query holds
 * {@code customer_user_id = :userId}, so a guest Order or another User's Order can never match. Only snapshot columns
 * of {@code orders} and {@code order_lines} are read; no other table is joined.
 */
@Repository
class OrderHistoryRepository {
    private static final String COUNT = "SELECT count(*) FROM orders WHERE customer_user_id = :userId";
    private static final String PAGE = """
            SELECT id, tracking_number, status, placed_at, original_total FROM orders
            WHERE customer_user_id = :userId ORDER BY placed_at DESC, id DESC LIMIT :limit OFFSET :offset
            """;
    private static final String DETAIL = """
            SELECT id, tracking_number, status, payment_method, placed_at, recipient_name, mobile, address_line, city,
                items_total, saving_total, delivery_fee, original_total
            FROM orders WHERE id = :id AND customer_user_id = :userId
            """;
    private static final String LINES = """
            SELECT name, sale_unit, quantity, unit_price, line_total FROM order_lines
            WHERE order_id = :id ORDER BY line_number
            """;

    private final EntityManager entities;

    OrderHistoryRepository(EntityManager entities) {
        this.entities = entities;
    }

    long count(UUID userId) {
        return ((Number) entities.createNativeQuery(COUNT).setParameter("userId", userId).getSingleResult())
                .longValue();
    }

    /** Newest first; {@code offset} is a {@code long} so the last valid page cannot overflow. */
    List<OrderHistoryViews.OrderListItem> page(UUID userId, long offset, int limit) {
        List<?> rows = entities.createNativeQuery(PAGE)
                .setParameter("userId", userId)
                .setParameter("limit", limit)
                .setParameter("offset", offset)
                .getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> OrderHistoryViews.OrderListItem.of((UUID) row[0],
                (String) row[1], (String) row[2], instant(row[3]), (BigDecimal) row[4])).toList();
    }

    /** The Order only when this User owns it; its lines are read separately and added by the caller. */
    Optional<OrderHistoryViews.OrderDetail> find(UUID userId, UUID orderId) {
        List<?> rows = entities.createNativeQuery(DETAIL)
                .setParameter("id", orderId)
                .setParameter("userId", userId)
                .getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new OrderHistoryViews.OrderDetail((UUID) row[0], (String) row[1], (String) row[2],
                (String) row[3], instant(row[4]).toString(), List.of(),
                OrderHistoryViews.Summary.of((BigDecimal) row[9], (BigDecimal) row[10], (BigDecimal) row[11],
                        (BigDecimal) row[12]),
                new OrderHistoryViews.Delivery((String) row[5], (String) row[6], (String) row[7], (String) row[8])));
    }

    /** The lines in placement order; call only for an Order {@link #find} returned. */
    List<OrderHistoryViews.OrderLine> lines(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LINES).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> OrderHistoryViews.OrderLine.of((String) row[0],
                (String) row[1], ((Number) row[2]).intValue(), (BigDecimal) row[3], (BigDecimal) row[4])).toList();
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
