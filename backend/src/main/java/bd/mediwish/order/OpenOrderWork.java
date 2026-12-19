package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;

/**
 * Open work of a Customer's own Orders (Ticket 46 plan section 8): the Orders an account in closure still has to finish.
 * An Order is open while it is in fulfilment, when it is delivered without an active COD collection (delivered but not
 * settled), or while it carries a refund request awaiting review or payout. An unrequested refund window is not open.
 * {@link #isOpen} is the executable rule; {@link #count} is its one-statement SQL form, bound from the same constants,
 * and the integration tests prove that the two agree. Guest Orders never count. Runs in the caller's transaction.
 */
@Component
public final class OpenOrderWork {
    /** Orders in these statuses are open whatever their collections or refunds. */
    static final List<String> FULFILMENT_OPEN =
            List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY");
    /** A refund request in one of these states keeps its Order open. */
    static final List<String> REFUND_OPEN = List.of("PENDING_REVIEW", "APPROVED");

    private static final String COUNT = """
            SELECT count(*) FROM orders o
            WHERE o.customer_user_id = :userId
              AND (o.status IN (:fulfilmentOpen)
                   OR (o.status = 'DELIVERED' AND NOT EXISTS (
                         SELECT 1 FROM cod_collections c WHERE c.order_id = o.id AND c.voided_at IS NULL))
                   OR EXISTS (SELECT 1 FROM refund_requests r WHERE r.order_id = o.id AND r.state IN (:refundOpen)))
            """;

    private final EntityManager entities;

    OpenOrderWork(EntityManager entities) {
        this.entities = entities;
    }

    /**
     * Whether one Order is open. {@code activeCollection} is a COD collection that has not been voided;
     * {@code refundState} is the Order's open refund request state, or null when it has none.
     */
    public static boolean isOpen(String status, boolean activeCollection, String refundState) {
        if (FULFILMENT_OPEN.contains(status)) return true;
        if ("DELIVERED".equals(status) && !activeCollection) return true;
        return refundState != null && REFUND_OPEN.contains(refundState);
    }

    /** The number of the Customer's own Orders that are open, each counted once, in one statement. */
    public int count(UUID customerUserId) {
        return ((Number) entities.createNativeQuery(COUNT)
                .setParameter("userId", customerUserId)
                .setParameter("fulfilmentOpen", FULFILMENT_OPEN)
                .setParameter("refundOpen", REFUND_OPEN)
                .getSingleResult()).intValue();
    }
}
