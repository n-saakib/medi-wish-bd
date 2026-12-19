package bd.mediwish.order;

import bd.mediwish.catalog.CatalogVersion;
import bd.mediwish.catalog.DiscountCalendar;
import jakarta.persistence.EntityManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.util.List;

/**
 * Ticket 49: the nightly Most Sold ranking. It counts the kept quantities of paid, Delivered Orders placed in the 30
 * full Asia/Dhaka days before the run day (D1-D3) and replaces the stored ranking in one transaction (D5), so a rerun
 * yields the same rows and nothing is counted twice. The persisted business date is the durable work marker (D6): a
 * failed or missed run stays due and the next poll retries it. Several instances serialize on the run row's lock; one
 * that finds it locked skips quietly. Reads of {@code orders} go through {@link RevisionSql}, so reductions before
 * dispatch apply; refunds are never read, so money never subtracts quantities. Statements run as native queries through
 * the {@link EntityManager}, so the statement counter of the tests sees them.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class MostSoldJob {
    private static final Logger LOGGER = LoggerFactory.getLogger(MostSoldJob.class);

    /** The run row, locked without waiting; no row returned means another instance is running. */
    static final String LOCK = "SELECT CAST(business_date AS text) FROM most_sold_runs WHERE id = 1 "
            + "FOR UPDATE SKIP LOCKED";
    static final String DELETE = "DELETE FROM most_sold_products";
    /** Units per Product over Orders that qualify now (Delivered, an active collection), filtered by placed time. */
    static final String CALCULATE = "INSERT INTO most_sold_products (product_id, units) "
            + "SELECT ol.item_id, sum(" + RevisionSql.QUANTITY + ") FROM order_lines ol " + RevisionSql.LINE_JOIN + " "
            + "WHERE ol.item_type = 'PRODUCT' AND o.status = 'DELIVERED' "
            + "AND o.placed_at >= :start AND o.placed_at < :end "
            + "AND EXISTS (SELECT 1 FROM cod_collections c WHERE c.order_id = o.id AND c.voided_at IS NULL) "
            + "GROUP BY ol.item_id HAVING sum(" + RevisionSql.QUANTITY + ") > 0";
    static final String RECORD = "UPDATE most_sold_runs SET business_date = :date, window_start = :start, "
            + "window_end = :end, computed_at = :at WHERE id = 1";

    private final EntityManager entities;
    private final CatalogVersion catalogVersion;
    private final MostSoldProperties properties;
    private final Clock clock;
    private final TransactionTemplate write;

    MostSoldJob(EntityManager entities, PlatformTransactionManager transactions, CatalogVersion catalogVersion,
                MostSoldProperties properties, Clock clock) {
        this.entities = entities;
        this.catalogVersion = catalogVersion;
        this.properties = properties;
        this.clock = clock;
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** The scheduler's entry; {@code worker-enabled=false} only stops this process from polling. */
    @Scheduled(fixedDelayString = "${app.most-sold.check-interval}")
    void poll() {
        if (properties.workerEnabled()) runIfDue(clock.instant());
    }

    /**
     * Recalculates the ranking when today's (Asia/Dhaka) run is due at {@code now}, and returns whether it did. A not-due
     * run, a run another instance holds and a failure return {@code false}; a failure rolls back, logs only the
     * exception class and leaves the run due for the next poll.
     */
    public boolean runIfDue(Instant now) {
        Instant at = now.truncatedTo(ChronoUnit.MICROS);
        LocalDate today = MostSoldWindow.businessDate(at);
        LocalTime time = at.atZone(DiscountCalendar.ZONE).toLocalTime();
        if (!MostSoldWindow.due(time, properties.runAt(), null, today)) return false;
        try {
            boolean recalculated = Boolean.TRUE.equals(write.execute(status -> recalculate(at, today, time)));
            if (recalculated) LOGGER.info("Most Sold recalculated");
            return recalculated;
        } catch (RuntimeException failure) {
            LOGGER.warn("Most Sold recalculation failed: {}", failure.getClass().getSimpleName());
            return false;
        }
    }

    private boolean recalculate(Instant at, LocalDate today, LocalTime time) {
        List<?> locked = entities.createNativeQuery(LOCK).getResultList();
        if (locked.isEmpty()) return false;
        Object stored = locked.getFirst();
        LocalDate storedDate = stored == null ? null : LocalDate.parse((String) stored);
        if (!MostSoldWindow.due(time, properties.runAt(), storedDate, today)) return false;

        MostSoldWindow window = MostSoldWindow.of(today);
        entities.createNativeQuery(DELETE).executeUpdate();
        entities.createNativeQuery(CALCULATE).setParameter("start", window.start())
                .setParameter("end", window.end()).executeUpdate();
        entities.createNativeQuery(RECORD).setParameter("date", today).setParameter("start", window.start())
                .setParameter("end", window.end()).setParameter("at", at).executeUpdate();
        catalogVersion.markChanged();
        return true;
    }
}
