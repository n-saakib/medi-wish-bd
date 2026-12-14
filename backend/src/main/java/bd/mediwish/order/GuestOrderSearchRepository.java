package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 44 native SQL for the staff guest-Order search, in the caller's transaction. Every statement is limited to
 * guest Orders ({@code customer_user_id IS NULL}); the optional filters are fixed fragments with bound values, never
 * input text. Reads only the listed {@code orders} columns, never the guest credentials or placement identity.
 */
@Repository
class GuestOrderSearchRepository {
    private static final String COUNT = "SELECT count(*) FROM orders o WHERE o.customer_user_id IS NULL%s";
    /**
     * {@code %1$s} is the current payable total and {@code %2$s} its join (Ticket 39), {@code %3$s} the optional mobile
     * and Tracking Number conditions.
     */
    private static final String PAGE = """
            SELECT o.id, o.tracking_number, o.placed_at, o.recipient_name, o.mobile, o.status, %1$s
            FROM orders o %2$s WHERE o.customer_user_id IS NULL%3$s
            ORDER BY o.placed_at DESC, o.id DESC LIMIT :limit OFFSET :offset
            """;
    private static final String MOBILE = " AND o.mobile = :mobile";
    private static final String TRACKING = " AND o.tracking_number = :tracking";

    private final EntityManager entities;

    GuestOrderSearchRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** Guest Orders matching the filters; a {@code null} filter is not applied. */
    long count(String mobile, String tracking) {
        Query query = filtered(COUNT.formatted(conditions(mobile, tracking)), mobile, tracking);
        return ((Number) query.getSingleResult()).longValue();
    }

    /** One page, newest first; {@code offset} is a {@code long} so the last valid page cannot overflow. */
    List<GuestOrderSearchViews.Item> page(String mobile, String tracking, long offset, int limit) {
        String sql = PAGE.formatted(RevisionSql.PAYABLE, RevisionSql.REVISION_JOIN, conditions(mobile, tracking));
        Query query = filtered(sql, mobile, tracking)
                .setParameter("limit", limit).setParameter("offset", offset);
        List<?> rows = query.getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> GuestOrderSearchViews.Item.of((UUID) row[0],
                (String) row[1], instant(row[2]), (String) row[3], (String) row[4], (String) row[5],
                (BigDecimal) row[6])).toList();
    }

    private static String conditions(String mobile, String tracking) {
        return (mobile == null ? "" : MOBILE) + (tracking == null ? "" : TRACKING);
    }

    private Query filtered(String sql, String mobile, String tracking) {
        Query query = entities.createNativeQuery(sql);
        if (mobile != null) query.setParameter("mobile", mobile);
        if (tracking != null) query.setParameter("tracking", tracking);
        return query;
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
