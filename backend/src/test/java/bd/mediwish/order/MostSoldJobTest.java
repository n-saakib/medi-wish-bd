package bd.mediwish.order;

import bd.mediwish.catalog.CatalogVersion;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mockito;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 49 U-B2 (E2E-49-02; implementation plan D1, D2, D3, D5, D6, D11, section 5): the job's decisions with a mocked
 * {@link EntityManager}, fake transactions and a mocked {@link CatalogVersion}, no database. The counting rules are one
 * SQL statement over the shared {@code RevisionSql} constants, so they are checked here as text and proved on real
 * PostgreSQL by {@code MostSoldIT}; a Java oracle would only copy the SQL. Covers: the {@code CALCULATE} text, a
 * not-due run touching nothing, a row locked by another instance (quiet {@code false}), the statement order with
 * {@code markChanged} once and last, a failure that logs the class name only and returns {@code false}, and the worker
 * flag.
 *
 * <p>Assumptions, each living only in {@link #job} and the helpers below: the constructor is
 * {@code MostSoldJob(EntityManager, PlatformTransactionManager, CatalogVersion, MostSoldProperties, Clock)}; the lock
 * statement ({@code ... FOR UPDATE SKIP LOCKED}) is read with {@code Query.getResultList()} and returns the stored
 * business date (a {@code null} element for a never-calculated row, no element when another instance holds the row);
 * the four writes are {@code executeUpdate()} calls on statements starting {@code DELETE}, {@code INSERT} and
 * {@code UPDATE}; the scheduled entry is the package-private {@code poll()} (the {@code NotificationWorker} precedent).
 * Written test-first.
 */
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("UT-49-02 Most Sold job decisions")
class MostSoldJobTest {
    /** 03:00 Dhaka on 2026-12-13, the first due instant of that business date. */
    private static final Instant DUE = Instant.parse("2026-12-12T21:00:00Z");
    /** 02:59:59 Dhaka, one second before run-at. */
    private static final Instant EARLY = Instant.parse("2026-12-12T20:59:59Z");
    private static final String SECRET = "synthetic-secret-sql-text-and-values";

    private final EntityManager entities = mock(EntityManager.class);
    private final CatalogVersion catalogVersion = mock(CatalogVersion.class);
    private final FakeTransactions transactions = new FakeTransactions();
    private final List<String> events = new ArrayList<>();
    private List<Object> lockRows = Collections.singletonList(null);

    @SuppressWarnings("unchecked")
    private MostSoldJob job(boolean workerEnabled, Instant now) {
        when(entities.createNativeQuery(anyString())).thenAnswer(call -> {
            String sql = call.getArgument(0, String.class).strip();
            String kind = sql.contains("FOR UPDATE SKIP LOCKED") ? "LOCK" : sql.split("\\s+")[0].toUpperCase();
            Query query = mock(Query.class, Mockito.RETURNS_SELF);
            when(query.getResultList()).thenAnswer(read -> {
                events.add(kind);
                return lockRows;
            });
            when(query.executeUpdate()).thenAnswer(write -> {
                events.add(kind);
                return 1;
            });
            return query;
        });
        doAnswer(call -> events.add("markChanged")).when(catalogVersion).markChanged();
        var properties = new MostSoldProperties(LocalTime.of(3, 0), Duration.ofMinutes(5), workerEnabled);
        return new MostSoldJob(entities, transactions, catalogVersion, properties,
                Clock.fixed(now, ZoneOffset.UTC));
    }

    private static String normalized(String sql) { return sql.replaceAll("\\s+", " "); }

    // UT-49-02a: the calculation text
    @Test
    @DisplayName("UT-49-02a CALCULATE holds the RevisionSql constants, filters Delivered Orders on the placed time, "
            + "needs an active collection and names no refund or status-change table")
    void calculateCountsKeptQuantitiesOfPaidDeliveredOrdersPlacedInTheWindow() {
        String sql = normalized(MostSoldJob.CALCULATE);

        assertThat(sql).contains(normalized(RevisionSql.LINE_JOIN)).contains(RevisionSql.QUANTITY)
                .contains("o.status = 'DELIVERED'").contains("o.placed_at >= :start").contains("o.placed_at < :end")
                .contains("cod_collections").contains("voided_at IS NULL").contains("ol.item_type = 'PRODUCT'")
                .contains("GROUP BY ol.item_id").contains("> 0");
        assertThat(sql.toLowerCase()).as("OQ1: the anchor is the placed time, never a status change")
                .doesNotContain("order_status_changes").doesNotContain("occurred_at");
        assertThat(sql.toLowerCase()).as("money-only Refunds never subtract (AC2)").doesNotContain("refund");
    }

    // UT-49-02b: not due
    @Test
    @DisplayName("UT-49-02b a run before run-at touches nothing and returns false")
    void aNotDueRunTouchesNothing(CapturedOutput output) {
        assertThat(job(true, EARLY).runIfDue(EARLY)).isFalse();

        verifyNoInteractions(entities, catalogVersion);
        assertThat(transactions.begun).isZero();
        assertThat(output).doesNotContain("Most Sold");

        // Due by the clock, but the locked row already holds today's date.
        lockRows = List.of("2026-12-13");
        assertThat(job(true, DUE).runIfDue(DUE)).isFalse();
        assertThat(events).containsExactly("LOCK");
        verify(catalogVersion, never()).markChanged();
        assertThat(output).doesNotContain("Most Sold");
    }

    // UT-49-02c: another instance holds the row
    @Test
    @DisplayName("UT-49-02c a locked run row (another instance running) returns false quietly: no write, no log")
    void aLockedRunRowIsASilentSkip(CapturedOutput output) {
        lockRows = List.of();

        assertThat(job(true, DUE).runIfDue(DUE)).isFalse();

        assertThat(events).containsExactly("LOCK");
        verify(catalogVersion, never()).markChanged();
        assertThat(output).doesNotContain("Most Sold");
    }

    // UT-49-02d: a successful run
    @Test
    @DisplayName("UT-49-02d a due run locks, deletes, inserts, updates the run row, then marks the catalog changed once")
    void aDueRunReplacesTheRankingInOneTransactionAndMarksTheCatalogLast(CapturedOutput output) {
        assertThat(job(true, DUE).runIfDue(DUE)).isTrue();

        assertThat(events).containsExactly("LOCK", "DELETE", "INSERT", "UPDATE", "markChanged");
        assertThat(transactions.begun).as("one transaction").isOne();
        assertThat(transactions.committed).isOne();
        assertThat(transactions.rolledBack).isZero();
        assertThat(output).contains("Most Sold recalculated");
    }

    // UT-49-02e: a failure
    @Test
    @DisplayName("UT-49-02e a failing run rolls back, logs the exception class only, and returns false")
    void aFailureLogsOnlyTheClassNameAndReturnsFalse(CapturedOutput output) {
        var job = job(true, DUE);
        doThrow(new DataAccessResourceFailureException(SECRET)).when(entities).createNativeQuery(anyString());

        assertThat(job.runIfDue(DUE)).isFalse();

        assertThat(transactions.rolledBack).isOne();
        assertThat(transactions.committed).isZero();
        verify(catalogVersion, never()).markChanged();
        assertThat(output).contains("Most Sold recalculation failed: DataAccessResourceFailureException")
                .doesNotContain(SECRET).doesNotContain("Most Sold recalculated");
    }

    // UT-49-02f: the worker flag
    @Test
    @DisplayName("UT-49-02f the scheduled poll does nothing when the worker is off and runs when it is on")
    void theWorkerFlagGatesOnlyThePoll() {
        job(false, DUE).poll();
        assertThat(transactions.begun).as("worker off").isZero();
        verifyNoInteractions(catalogVersion);

        job(true, DUE).poll();
        assertThat(transactions.begun).as("worker on, due").isOne();
    }

    /** Counts transactions and requires {@code READ COMMITTED} (D5); they are never nested. */
    private static final class FakeTransactions implements PlatformTransactionManager {
        boolean active;
        int begun;
        int committed;
        int rolledBack;

        @Override
        public TransactionStatus getTransaction(TransactionDefinition definition) {
            assertThat(active).as("transactions are never nested").isFalse();
            assertThat(definition.getIsolationLevel()).isEqualTo(TransactionDefinition.ISOLATION_READ_COMMITTED);
            active = true;
            begun++;
            return new SimpleTransactionStatus();
        }

        @Override
        public void commit(TransactionStatus status) {
            active = false;
            committed++;
        }

        @Override
        public void rollback(TransactionStatus status) {
            active = false;
            rolledBack++;
        }
    }
}
