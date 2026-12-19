package bd.mediwish.closure;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.RETURNS_SELF;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 47 U-B3 (removal half): {@code ClosureDataRemoval.deleteFor} issues exactly four constant statements,
 * {@code DELETE FROM <table> WHERE user_id = :userId}, in the order the foreign keys and the plan allow
 * ({@code saved_address_changes}, {@code saved_addresses}, {@code cart_lines}, {@code cart_merges}), each bound to the
 * one user id and nothing else. The statements are idempotent, so the count each one returns is never inspected.
 */
class ClosureDataRemovalTest {
    private static final List<String> TABLES = List.of("saved_address_changes", "saved_addresses", "cart_lines",
            "cart_merges");

    private final EntityManager entities = mock(EntityManager.class);
    private final Query query = mock(Query.class, RETURNS_SELF);
    private final ClosureDataRemoval removal = new ClosureDataRemoval(entities);

    private static String normalised(String sql) { return sql.trim().replaceAll("\\s+", " "); }

    @Test
    void fourConstantDeletesScopedByTheUserIdRunInOrder() {
        UUID userId = UUID.randomUUID();
        when(entities.createNativeQuery(anyString())).thenReturn(query);

        removal.deleteFor(userId);

        var sql = ArgumentCaptor.forClass(String.class);
        InOrder order = inOrder(entities, query);
        for (int i = 0; i < TABLES.size(); i++) {
            order.verify(entities).createNativeQuery(sql.capture());
            order.verify(query).setParameter("userId", userId);
            order.verify(query).executeUpdate();
        }
        assertThat(sql.getAllValues()).extracting(ClosureDataRemovalTest::normalised).containsExactly(
                "DELETE FROM saved_address_changes WHERE user_id = :userId",
                "DELETE FROM saved_addresses WHERE user_id = :userId",
                "DELETE FROM cart_lines WHERE user_id = :userId",
                "DELETE FROM cart_merges WHERE user_id = :userId");
        verify(query, times(4)).setParameter("userId", userId);
        verifyNoMoreInteractions(entities, query);
    }

    @Test
    void nothingElseIsBoundOrDeleted() {
        when(entities.createNativeQuery(anyString())).thenReturn(query);
        removal.deleteFor(UUID.randomUUID());

        var sql = ArgumentCaptor.forClass(String.class);
        verify(entities, times(4)).createNativeQuery(sql.capture());
        assertThat(sql.getAllValues()).allSatisfy(statement -> assertThat(normalised(statement))
                .matches("DELETE FROM [a-z_]+ WHERE user_id = :userId").doesNotContain(";"));
        verify(query, never()).setParameter(org.mockito.ArgumentMatchers.eq("userId"), org.mockito.ArgumentMatchers.isNull());
    }

    @Test
    void aFailingStatementPropagatesAndLaterStatementsDoNotRun() {
        when(entities.createNativeQuery(anyString())).thenReturn(query);
        when(query.executeUpdate()).thenReturn(1).thenThrow(new IllegalStateException("synthetic")).thenReturn(0);

        assertThatThrownBy(() -> removal.deleteFor(UUID.randomUUID())).isInstanceOf(IllegalStateException.class);

        verify(entities, times(2)).createNativeQuery(anyString());
    }

    @Test
    void aRepeatIssuesTheSameFourStatementsAgain() {
        UUID userId = UUID.randomUUID();
        when(entities.createNativeQuery(anyString())).thenReturn(query);

        removal.deleteFor(userId);
        removal.deleteFor(userId);

        verify(entities, times(8)).createNativeQuery(anyString());
        verify(query, times(8)).setParameter("userId", userId);
    }
}
