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
 * Native SQL Order reads, in the caller's transaction: the signed-in User's own Orders (Ticket 33) and one guest Order
 * (Ticket 30). Account queries hold {@code customer_user_id = :userId}, so a guest Order or another User's Order can
 * never match; guest queries hold {@code customer_user_id IS NULL}, so an account Order can never match. Only snapshot
 * columns of {@code orders} and {@code order_lines} and, Ticket 39, the latest revision's rows of
 * {@code order_revisions} and {@code order_revision_lines} (current figures only; no note or actor) are read. Ticket 38
 * adds the cancellation locks, {@code FOR UPDATE} under the same predicates as the reads. Ticket 43 (D9) reads in the
 * detail statement only whether the Order has a Cancellation Request ({@code EXISTS}); its reason, note and actor are
 * never read.
 */
@Repository
class OrderHistoryRepository {
    private static final String COUNT = "SELECT count(*) FROM orders WHERE customer_user_id = :userId";
    /** Ticket 39: the total is the current payable ({@link RevisionSql}); the statements below are fully qualified. */
    private static final String PAGE = """
            SELECT o.id, o.tracking_number, o.status, o.placed_at, %1$s FROM orders o %2$s
            WHERE o.customer_user_id = :userId ORDER BY o.placed_at DESC, o.id DESC LIMIT :limit OFFSET :offset
            """.formatted(RevisionSql.PAYABLE, RevisionSql.REVISION_JOIN);
    private static final String DETAIL_COLUMNS = """
            SELECT o.id, o.tracking_number, o.status, o.payment_method, o.placed_at, o.recipient_name, o.mobile,
                o.address_line, o.city, %1$s, %2$s, o.delivery_fee, %3$s, o.original_total,
                EXISTS (SELECT 1 FROM cancellation_requests cr WHERE cr.order_id = o.id)
            FROM orders o %4$s
            """.formatted(RevisionSql.ITEMS, RevisionSql.SAVING, RevisionSql.PAYABLE, RevisionSql.REVISION_JOIN);
    private static final String DETAIL = DETAIL_COLUMNS + "WHERE o.id = :id AND o.customer_user_id = :userId";
    private static final String GUEST_DETAIL = DETAIL_COLUMNS
            + "WHERE o.id = :id AND o.customer_user_id IS NULL AND o.guest_credential_version = :version";
    private static final String LOCK_OWNED = """
            SELECT status, version FROM orders WHERE id = :id AND customer_user_id = :userId FOR UPDATE
            """;
    private static final String LOCK_GUEST = """
            SELECT status, version FROM orders
            WHERE id = :id AND customer_user_id IS NULL AND guest_credential_version = :version FOR UPDATE
            """;
    private static final String GUEST_CREDENTIAL = """
            SELECT id, guest_password_verifier, guest_credential_version FROM orders
            WHERE tracking_number = :trackingNumber AND customer_user_id IS NULL
            """;
    private static final String LINES = """
            SELECT ol.name, ol.sale_unit, %1$s, ol.quantity, ol.unit_price, %2$s FROM order_lines ol %3$s
            WHERE ol.order_id = :id ORDER BY ol.line_number
            """.formatted(RevisionSql.QUANTITY, RevisionSql.LINE_TOTAL, RevisionSql.LINE_JOIN);

    private final EntityManager entities;

    /**
     * Ticket 43 D9: the Order detail and whether a Cancellation Request exists for it; not status-scoped, so the caller
     * derives the customer's option ({@link CancellationRules#option}), which ignores it outside Out and Failed.
     */
    record Found(OrderHistoryViews.OrderDetail order, boolean requested) {}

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
    Optional<Found> find(UUID userId, UUID orderId) {
        return detail(entities.createNativeQuery(DETAIL).setParameter("id", orderId).setParameter("userId", userId)
                .getResultList());
    }

    /**
     * Ticket 30: the guest Order only while it is still a guest Order at this credential version; its lines are read
     * separately and added by the caller.
     */
    Optional<Found> guestDetail(UUID orderId, int version) {
        return detail(entities.createNativeQuery(GUEST_DETAIL).setParameter("id", orderId)
                .setParameter("version", version).getResultList());
    }

    /** Ticket 38: locks the Order only when this User owns it, as {@link #find}; else empty. */
    Optional<OrderHistoryViews.Locked> lockOwned(UUID orderId, UUID userId) {
        return locked(entities.createNativeQuery(LOCK_OWNED).setParameter("id", orderId)
                .setParameter("userId", userId).getResultList());
    }

    /** Ticket 38: locks the Order only while it is a guest Order at this credential version, as {@link #guestDetail}. */
    Optional<OrderHistoryViews.Locked> lockGuest(UUID orderId, int version) {
        return locked(entities.createNativeQuery(LOCK_GUEST).setParameter("id", orderId)
                .setParameter("version", version).getResultList());
    }

    /** Ticket 30: the guest Order's credential for this Tracking Number; an account Order never matches. */
    Optional<OrderHistoryViews.GuestCredential> guestCredential(String trackingNumber) {
        List<?> rows = entities.createNativeQuery(GUEST_CREDENTIAL).setParameter("trackingNumber", trackingNumber)
                .getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new OrderHistoryViews.GuestCredential((UUID) row[0], (String) row[1],
                ((Number) row[2]).intValue()));
    }

    /** The lines in placement order; call only for an Order {@link #find} or {@link #guestDetail} returned. */
    List<OrderHistoryViews.OrderLine> lines(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LINES).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> OrderHistoryViews.OrderLine.of((String) row[0],
                (String) row[1], ((Number) row[2]).intValue(), ((Number) row[3]).intValue(), (BigDecimal) row[4],
                (BigDecimal) row[5])).toList();
    }

    private static Optional<Found> detail(List<?> rows) {
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Found(new OrderHistoryViews.OrderDetail((UUID) row[0], (String) row[1], (String) row[2], null,
                (String) row[3], instant(row[4]).toString(), List.of(),
                OrderHistoryViews.Summary.of((BigDecimal) row[9], (BigDecimal) row[10], (BigDecimal) row[11],
                        (BigDecimal) row[12], (BigDecimal) row[13]),
                new OrderHistoryViews.Delivery((String) row[5], (String) row[6], (String) row[7], (String) row[8]),
                OrderHistoryViews.CustomerPayment.NONE), (Boolean) row[14]));
    }

    private static Optional<OrderHistoryViews.Locked> locked(List<?> rows) {
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new OrderHistoryViews.Locked((String) row[0], ((Number) row[1]).longValue()));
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
