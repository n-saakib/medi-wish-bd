package bd.mediwish.catalog;

import jakarta.persistence.EntityManager;
import jakarta.persistence.NoResultException;
import jakarta.persistence.PersistenceException;
import jakarta.persistence.Query;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.JdbcUpdateAffectedIncorrectNumberOfRowsException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.doThrow;

class CatalogVersionTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final EntityManager entities = mock(EntityManager.class);
    private final MovingClock clock = new MovingClock(Instant.parse("2026-12-04T06:00:00Z"));
    private final CatalogVersion version = new CatalogVersion(jdbc, entities, new DiscountCalendar(clock));
    private final TransactionTemplate transaction = new TransactionTemplate(new Transactions());

    @Test
    void twoMarksInOneTransactionRegisterOneSynchronizationAndBumpOnceAfterFlushing() {
        when(jdbc.update(CatalogVersion.BUMP)).thenReturn(1);

        transaction.executeWithoutResult(status -> {
            version.markChanged();
            version.markChanged();
            assertThat(TransactionSynchronizationManager.getSynchronizations()).hasSize(1);
            verifyNoInteractions(jdbc, entities);
        });

        var order = inOrder(entities, jdbc);
        order.verify(entities).flush();
        order.verify(jdbc).update(CatalogVersion.BUMP);
        order.verifyNoMoreInteractions();
    }

    @Test
    void eachTransactionBumpsOnce() {
        when(jdbc.update(CatalogVersion.BUMP)).thenReturn(1);

        transaction.executeWithoutResult(status -> version.markChanged());
        transaction.executeWithoutResult(status -> version.markChanged());

        verify(jdbc, org.mockito.Mockito.times(2)).update(CatalogVersion.BUMP);
    }

    @Test
    void outsideATransactionMarkingIsAProgrammingError() {
        assertThatThrownBy(version::markChanged).isInstanceOf(IllegalStateException.class)
                .hasMessage("A catalog change must run inside a transaction with transaction synchronization active");
        verifyNoInteractions(jdbc, entities);
    }

    @Test
    void aTransactionWithoutSynchronizationCannotMarkBecauseTheBumpCouldNeverRun() {
        var manager = new Transactions();
        manager.setTransactionSynchronization(AbstractPlatformTransactionManager.SYNCHRONIZATION_NEVER);

        assertThatThrownBy(() -> new TransactionTemplate(manager).executeWithoutResult(status -> {
            assertThat(TransactionSynchronizationManager.isSynchronizationActive()).isFalse();
            version.markChanged();
        })).isInstanceOf(IllegalStateException.class)
                .hasMessage("A catalog change must run inside a transaction with transaction synchronization active");
        verifyNoInteractions(jdbc, entities);
    }

    @Test
    void aReadOnlyTransactionCannotMarkAndRegistersNothing() {
        var readOnly = new TransactionTemplate(new Transactions());
        readOnly.setReadOnly(true);

        assertThatThrownBy(() -> readOnly.executeWithoutResult(status -> {
            try {
                version.markChanged();
            } finally {
                assertThat(TransactionSynchronizationManager.getSynchronizations()).isEmpty();
            }
        })).isInstanceOf(IllegalStateException.class)
                .hasMessage("A catalog change cannot run inside a read-only transaction");
        verifyNoInteractions(jdbc, entities);
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 2})
    void aBumpThatDoesNotUpdateExactlyOneRowFailsTheCommit(int rows) {
        when(jdbc.update(CatalogVersion.BUMP)).thenReturn(rows);

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> version.markChanged()))
                .isInstanceOf(JdbcUpdateAffectedIncorrectNumberOfRowsException.class)
                .isInstanceOf(DataAccessException.class);
    }

    @Test
    void aRolledBackTransactionNeverBumps() {
        transaction.executeWithoutResult(status -> {
            version.markChanged();
            status.setRollbackOnly();
        });

        verifyNoInteractions(jdbc, entities);
    }

    @Test
    void aFlushFailureBeforeTheBumpFailsTheCommitAsADataAccessErrorWithoutBumping() {
        doThrow(new PersistenceException("synthetic flush failure")).when(entities).flush();

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> version.markChanged()))
                .isInstanceOf(DataAccessException.class);
        verify(jdbc, never()).update(CatalogVersion.BUMP);
    }

    @Test
    void currentReadsTheRowOnEveryCall() {
        UUID generation = UUID.fromString("7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f");
        var query = mock(Query.class);
        when(entities.createNativeQuery(CatalogVersion.READ)).thenReturn(query);
        when(query.getSingleResult()).thenReturn((Object) new Object[]{generation.toString(), 42L},
                (Object) new Object[]{generation.toString(), 43L});

        assertThat(version.current()).isEqualTo(new CatalogVersion.Current(generation, 42, LocalDate.of(2026, 12, 4)));
        assertThat(version.current().version()).isEqualTo(43);
    }

    @Test
    void currentTakesTheBusinessDateFromTheDhakaCalendarAtMidnight() {
        var query = mock(Query.class);
        when(entities.createNativeQuery(CatalogVersion.READ)).thenReturn(query);
        when(query.getSingleResult()).thenAnswer(call -> new Object[]{UUID.randomUUID().toString(), 0L});
        ZoneId dhaka = ZoneId.of("+06:00");

        clock.set(LocalDate.of(2026, 12, 4).atTime(23, 59, 59).atZone(dhaka).toInstant());
        assertThat(version.current().businessDate()).isEqualTo(LocalDate.of(2026, 12, 4));
        clock.set(LocalDate.of(2026, 12, 5).atStartOfDay(dhaka).toInstant());
        assertThat(version.current().businessDate()).isEqualTo(LocalDate.of(2026, 12, 5));
    }

    @Test
    void aMissingVersionRowIsADataAccessErrorSoTheRouteKeepsItsBounded500() {
        var query = mock(Query.class);
        when(entities.createNativeQuery(CatalogVersion.READ)).thenReturn(query);
        when(query.getSingleResult()).thenThrow(new NoResultException("synthetic"));

        assertThatThrownBy(version::current).isInstanceOf(EmptyResultDataAccessException.class)
                .isInstanceOf(DataAccessException.class);
    }

    @Test
    void aFailedReadIsADataAccessError() {
        when(entities.createNativeQuery(CatalogVersion.READ)).thenThrow(new PersistenceException("synthetic"));

        assertThatThrownBy(version::current).isInstanceOf(DataAccessException.class);
    }

    /** Spring's own synchronization bookkeeping with no resource behind it. */
    private static final class Transactions extends AbstractPlatformTransactionManager {
        @Override protected Object doGetTransaction() { return new Object(); }
        @Override protected void doBegin(Object transaction, TransactionDefinition definition) {}
        @Override protected void doCommit(DefaultTransactionStatus status) {}
        @Override protected void doRollback(DefaultTransactionStatus status) {}
    }

    private static final class MovingClock extends Clock {
        private final AtomicReference<Instant> now;
        MovingClock(Instant start) { now = new AtomicReference<>(start); }
        void set(Instant instant) { now.set(instant); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) {
            var outer = this;
            return new Clock() {
                @Override public ZoneId getZone() { return zone; }
                @Override public Clock withZone(ZoneId other) { return outer.withZone(other); }
                @Override public Instant instant() { return outer.instant(); }
            };
        }
        @Override public Instant instant() { return now.get(); }
    }
}
