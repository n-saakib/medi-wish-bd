package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;

import static bd.mediwish.order.StaffOrderRepository.instant;

/**
 * Ticket 48 read-only statements in the caller's transaction (implementation plan 5.1, 5.2). {@link #QUEUES} embeds the
 * staff queue's own filter constants, so a dashboard count and its queue tab's total can never use different rules.
 * Table names are unqualified: a process reads only its own schema. Writes nothing.
 */
@Repository
class WorkQueueRepository {
    /** Ten rows (one per queue, empty or not) with the oldest age anchor, three bucket counts and the read's {@code now()}. */
    static final String QUEUES = "WITH items (queue, since) AS (\n"
            + "SELECT o.status, o.placed_at FROM orders o\n"
            + "WHERE o.status IN ('PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY')\n"
            + "UNION ALL SELECT 'REVIEW', o.placed_at FROM orders o " + StaffOrderRepository.PENDING_FILTER
            + "UNION ALL SELECT 'CASH_TO_RECORD', o.placed_at FROM orders o " + StaffOrderRepository.COLLECTION_DUE_FILTER
            + "UNION ALL SELECT 'REFUNDS', rq.requested_at FROM orders o " + StaffOrderRepository.REFUND_PENDING_FILTER
            + "\nUNION ALL SELECT 'REFUNDS_TO_SEND', rq.decided_at FROM orders o "
            + StaffOrderRepository.REFUND_APPROVED_FILTER
            + "\nUNION ALL SELECT 'MESSAGES', CAST(NULL AS timestamptz) FROM orders o "
            + StaffOrderRepository.FAILED_MESSAGES_FILTER + """
            )
            SELECT q.queue, count(i.queue), min(i.since),
                count(i.since) FILTER (WHERE i.since > now() - make_interval(hours => :first)),
                count(i.since) FILTER (WHERE i.since <= now() - make_interval(hours => :first)
                                         AND i.since > now() - make_interval(hours => :second)),
                count(i.since) FILTER (WHERE i.since <= now() - make_interval(hours => :second)),
                now() AS as_of
            FROM (VALUES ('PLACED'), ('CONFIRMED'), ('READY_FOR_DELIVERY'), ('OUT_FOR_DELIVERY'), ('FAILED_DELIVERY'),
                         ('REVIEW'), ('CASH_TO_RECORD'), ('REFUNDS'), ('REFUNDS_TO_SEND'), ('MESSAGES')) q (queue)
            LEFT JOIN items i ON i.queue = q.queue
            GROUP BY q.queue
            """;
    /** Per assignee of Ready or Out Orders, busiest first; the window count is the number of people before the limit. */
    static final String LOAD = """
            SELECT u.username,
                count(*) FILTER (WHERE o.status = 'READY_FOR_DELIVERY'),
                count(*) FILTER (WHERE o.status = 'OUT_FOR_DELIVERY'),
                count(*) OVER ()
            FROM orders o JOIN users u ON u.id = o.delivery_person_user_id
            WHERE o.status IN ('READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY')
            GROUP BY u.id, u.username
            ORDER BY count(*) DESC, u.username COLLATE "C"
            LIMIT :limit
            """;

    private final EntityManager entities;

    WorkQueueRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** The boundaries are whole hours; {@code make_interval} takes an {@code int}, so they are bound as {@code Integer}. */
    List<QueueRow> queues(int first, int second) {
        List<?> rows = entities.createNativeQuery(QUEUES).setParameter("first", first)
                .setParameter("second", second).getResultList();
        return rows.stream().map(row -> (Object[]) row).map(row -> new QueueRow((String) row[0],
                ((Number) row[1]).longValue(), row[2] == null ? null : instant(row[2]), ((Number) row[3]).longValue(),
                ((Number) row[4]).longValue(), ((Number) row[5]).longValue(), instant(row[6]))).toList();
    }

    List<LoadRow> load(int limit) {
        List<?> rows = entities.createNativeQuery(LOAD).setParameter("limit", limit).getResultList();
        return rows.stream().map(row -> (Object[]) row).map(row -> new LoadRow((String) row[0],
                ((Number) row[1]).longValue(), ((Number) row[2]).longValue(), ((Number) row[3]).longValue())).toList();
    }

    record QueueRow(String queue, long count, Instant oldestSince, long first, long second, long third, Instant asOf) {}

    record LoadRow(String username, long ready, long out, long total) {}
}
