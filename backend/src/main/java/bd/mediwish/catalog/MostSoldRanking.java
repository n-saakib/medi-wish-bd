package bd.mediwish.catalog;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 49 D7, D8: reads of the stored Most Sold ranking and its run record, which {@code MostSoldJob} replaces nightly.
 * The public card read and the staff read share {@link #TOP}, so both list the same Products in the same order. Rows are
 * filtered by "listed" when read, not when calculated, so a deactivated Product disappears at once and returns at its
 * stored rank when reactivated. Native queries through the {@link EntityManager} keep the statements countable.
 */
@Component
class MostSoldRanking {
    /** ADR12's 8-12 range; the number of Products the public home row and the staff card show. */
    static final int SIZE = 10;
    static final String TOP = "SELECT m.product_id, m.units, p.name, p.sale_unit FROM most_sold_products m "
            + "JOIN products p ON p.id = m.product_id WHERE p.active AND p.selling_price IS NOT NULL "
            + "ORDER BY m.units DESC, m.product_id LIMIT :limit";
    static final String RUN = "SELECT window_start, window_end, computed_at FROM most_sold_runs WHERE id = 1";

    private final EntityManager entities;

    MostSoldRanking(EntityManager entities) {
        this.entities = entities;
    }

    /** One ranked listed Product; the public read uses only the id and loads its card from the Product. */
    record Row(UUID productId, long units, String name, String saleUnit) {}

    /** The run record; all three are null until the first run. */
    record Run(Instant windowStart, Instant windowEnd, Instant calculatedAt) {}

    List<Row> top() {
        List<?> rows = entities.createNativeQuery(TOP).setParameter("limit", SIZE).getResultList();
        return rows.stream().map(row -> (Object[]) row).map(row -> new Row((UUID) row[0],
                ((Number) row[1]).longValue(), (String) row[2], (String) row[3])).toList();
    }

    Run run() {
        Object[] row = (Object[]) entities.createNativeQuery(RUN).getSingleResult();
        return new Run(instant(row[0]), instant(row[1]), instant(row[2]));
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case OffsetDateTime offset -> offset.toInstant();
            default -> throw new IllegalStateException("Unexpected timestamp type");
        };
    }
}
