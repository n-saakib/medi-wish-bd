package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 40 native SQL for the delivery list and the pickup answer, in the caller's transaction. Reads only
 * {@code orders} (the delivery columns, status, version and, Ticket 39, the current payable total), {@code order_lines}
 * (name, sale unit and current quantity, through {@code order_revisions} and {@code order_revision_lines})
 * and the review inputs ({@code require_validation} and {@code order_reviews} decisions, as the staff queue) for
 * {@code pickupAllowed}; never the customer's user id, profile or saved addresses, prices per line or review reasons.
 * The list is the caller's own assignments in one status, oldest first (D15), served by
 * {@code ix_orders_delivery_person}; a page's lines are one statement whatever the number of items. Ticket 41 (D13) adds
 * {@code previousAttempt}, the latest {@code FAILED_DELIVERY} status change's time and note, read in the same item
 * statement (one lateral sub-select per Order, by {@code uk_order_status_changes_version}), so a page still costs the
 * same statements; no other history, actor or review reason is read. Ticket 43 (D11) adds {@code cancellationRequested}
 * in the same statement: an {@code EXISTS} on {@code cancellation_requests} that is true only while the Order is Out;
 * the request's reason, note and actor are never read.
 */
@Repository
class DeliveryOrderRepository {
    private static final String FILTER = "WHERE o.delivery_person_user_id = :person AND o.status = :status";
    private static final String COUNT = "SELECT count(*) FROM orders o " + FILTER;
    private static final String COLUMNS = """
            SELECT o.id, o.tracking_number, o.version, o.status,
                EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation),
                EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'REJECTED'),
                EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'APPROVED'
                    AND r.contents_revision = o.contents_revision),
                o.recipient_name, o.mobile, o.address_line, o.city, %1$s, f.occurred_at, f.note,
                o.status = 'OUT_FOR_DELIVERY'
                    AND EXISTS (SELECT 1 FROM cancellation_requests cr WHERE cr.order_id = o.id)
            FROM orders o
            %2$s
            LEFT JOIN LATERAL (SELECT c.occurred_at, c.note FROM order_status_changes c
                WHERE c.order_id = o.id AND c.to_status = 'FAILED_DELIVERY'
                ORDER BY c.order_version DESC LIMIT 1) f ON true
            """.formatted(RevisionSql.PAYABLE, RevisionSql.REVISION_JOIN);
    private static final String PAGE = COLUMNS + FILTER
            + " ORDER BY o.placed_at ASC, o.id ASC LIMIT :limit OFFSET :offset";
    private static final String ONE = COLUMNS + "WHERE o.id = :id";
    /** Ticket 39: the current lines; a removed line (quantity 0) is not delivered. */
    private static final String LINES = """
            SELECT ol.order_id, ol.name, ol.sale_unit, %1$s FROM order_lines ol %2$s
            WHERE ol.order_id IN (:ids) AND %1$s > 0 ORDER BY ol.order_id, ol.line_number
            """.formatted(RevisionSql.QUANTITY, RevisionSql.LINE_JOIN);

    private final EntityManager entities;

    DeliveryOrderRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** How many Orders in {@code status} are assigned to {@code person}. */
    long count(UUID person, String status) {
        return ((Number) entities.createNativeQuery(COUNT).setParameter("person", person)
                .setParameter("status", status).getSingleResult()).longValue();
    }

    /** One page of {@code person}'s Orders in {@code status}, oldest first, with their lines. */
    List<DeliveryOrderViews.Item> page(UUID person, String status, long offset, int limit) {
        List<?> rows = entities.createNativeQuery(PAGE).setParameter("person", person).setParameter("status", status)
                .setParameter("limit", limit).setParameter("offset", offset).getResultList();
        return items(rows.stream().map(Object[].class::cast).map(DeliveryOrderRepository::header).toList());
    }

    /** One Order as a delivery item, whoever it is assigned to (the caller checks visibility first). */
    Optional<DeliveryOrderViews.Item> item(UUID orderId) {
        List<?> rows = entities.createNativeQuery(ONE).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        return Optional.of(items(List.of(header((Object[]) rows.getFirst()))).getFirst());
    }

    private List<DeliveryOrderViews.Item> items(List<DeliveryOrderViews.Header> headers) {
        if (headers.isEmpty()) return List.of();
        var lines = lines(headers.stream().map(DeliveryOrderViews.Header::id).toList());
        return headers.stream().map(header -> DeliveryOrderViews.item(header,
                lines.getOrDefault(header.id(), List.of()))).toList();
    }

    /** The lines of every Order in {@code orderIds}, in placement order, read in one statement. */
    private Map<UUID, List<DeliveryOrderViews.Line>> lines(Collection<UUID> orderIds) {
        List<?> rows = entities.createNativeQuery(LINES).setParameter("ids", orderIds).getResultList();
        var lines = new LinkedHashMap<UUID, List<DeliveryOrderViews.Line>>();
        for (Object value : rows) {
            Object[] row = (Object[]) value;
            lines.computeIfAbsent((UUID) row[0], id -> new ArrayList<>()).add(new DeliveryOrderViews.Line(
                    (String) row[1], (String) row[2], ((Number) row[3]).intValue()));
        }
        return lines;
    }

    private static DeliveryOrderViews.Header header(Object[] row) {
        return new DeliveryOrderViews.Header((UUID) row[0], (String) row[1], ((Number) row[2]).longValue(),
                (String) row[3], ReviewState.of((Boolean) row[4], (Boolean) row[5], (Boolean) row[6]),
                (String) row[7], (String) row[8], (String) row[9], (String) row[10], (BigDecimal) row[11],
                row[12] == null ? null : DeliveryOrderViews.Attempt.of(StaffOrderRepository.instant(row[12]),
                        (String) row[13]), (Boolean) row[14]);
    }
}
