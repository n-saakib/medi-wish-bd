package bd.mediwish.catalog;

import jakarta.persistence.EntityManager;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.JdbcUpdateAffectedIncorrectNumberOfRowsException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.jpa.EntityManagerFactoryUtils;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.LocalDate;
import java.util.UUID;

/**
 * The committed catalog version: one row that every catalog command increments in its own transaction, so a
 * cache key holding the version changes exactly when committed public catalog data may have changed.
 */
@Component
public class CatalogVersion {
    static final String BUMP = "UPDATE catalog_version SET version = version + 1, updated_at = now() WHERE id = 1";
    static final String READ = "SELECT CAST(generation AS text), version FROM catalog_version WHERE id = 1";

    private final JdbcTemplate jdbc;
    private final EntityManager entities;
    private final DiscountCalendar calendar;

    CatalogVersion(JdbcTemplate jdbc, EntityManager entities, DiscountCalendar calendar) {
        this.jdbc = jdbc;
        this.entities = entities;
        this.calendar = calendar;
    }

    /** The version and generation as committed now, with the Dhaka business date; read on every call. */
    public record Current(UUID generation, long version, LocalDate businessDate) {}

    /**
     * Records that the current transaction wrote a catalog row. The increment runs once, just before commit, as the
     * transaction's last lock; if it fails the whole command rolls back. Without an active transaction with
     * synchronization, or inside a read-only one, the bump could never run, so marking is a programming error.
     */
    public void markChanged() {
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || !TransactionSynchronizationManager.isSynchronizationActive()) {
            throw new IllegalStateException(
                    "A catalog change must run inside a transaction with transaction synchronization active");
        }
        if (TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            throw new IllegalStateException("A catalog change cannot run inside a read-only transaction");
        }
        for (var registered : TransactionSynchronizationManager.getSynchronizations()) {
            if (registered instanceof Bump) return;
        }
        TransactionSynchronizationManager.registerSynchronization(new Bump());
    }

    public Current current() {
        Object[] row;
        try {
            row = (Object[]) entities.createNativeQuery(READ).getSingleResult();
        } catch (RuntimeException failure) {
            throw translated(failure);
        }
        return new Current(UUID.fromString((String) row[0]), ((Number) row[1]).longValue(), calendar.today());
    }

    private static RuntimeException translated(RuntimeException failure) {
        DataAccessException translated = EntityManagerFactoryUtils.convertJpaAccessExceptionIfPossible(failure);
        return translated == null ? failure : translated;
    }

    private final class Bump implements TransactionSynchronization {
        @Override
        public void beforeCommit(boolean readOnly) {
            // Entity rows are locked first, the counter last, so the counter lock lasts only for the commit.
            try {
                entities.flush();
            } catch (RuntimeException failure) {
                throw translated(failure);
            }
            int rows = jdbc.update(BUMP);
            if (rows != 1) throw new JdbcUpdateAffectedIncorrectNumberOfRowsException(BUMP, 1, rows);
        }
    }
}
