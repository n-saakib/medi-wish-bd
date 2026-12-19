package bd.mediwish.report;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * The one read-only report statement, so all totals share one database snapshot. Orders count by placement time and
 * original total, money by active collection time and Refund date; never by a processing ({@code recorded_at}) time.
 */
@Repository
class ReportRepository {
    static final String SUMMARY = """
            WITH placed AS (
                SELECT count(*) AS orders_placed, coalesce(sum(original_total), 0) AS original_value
                FROM orders
                WHERE placed_at >= :start AND placed_at < :end),
            collected AS (
                SELECT coalesce(sum(amount), 0) AS collected
                FROM cod_collections
                WHERE voided_at IS NULL AND collected_at >= :start AND collected_at < :end),
            refunded AS (
                SELECT coalesce(sum(amount), 0) AS refunded
                FROM refunds
                WHERE refunded_on BETWEEN :from AND :to)
            SELECT p.orders_placed, p.original_value, c.collected, r.refunded, now() AS as_of
            FROM placed p, collected c, refunded r
            """;

    private final EntityManager entities;

    ReportRepository(EntityManager entities) {
        this.entities = entities;
    }

    Totals summary(ReportPeriod period) {
        Object[] row = (Object[]) entities.createNativeQuery(SUMMARY)
                .setParameter("start", period.start())
                .setParameter("end", period.end())
                .setParameter("from", period.from())
                .setParameter("to", period.to())
                .getSingleResult();
        return new Totals(((Number) row[0]).longValue(), (BigDecimal) row[1], (BigDecimal) row[2], (BigDecimal) row[3],
                (Instant) row[4]);
    }

    record Totals(long ordersPlaced, BigDecimal originalValue, BigDecimal collected, BigDecimal refunded,
                  Instant asOf) {}
}
