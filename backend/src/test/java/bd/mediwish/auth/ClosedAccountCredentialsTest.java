package bd.mediwish.auth;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InOrder;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 47 U-B5: the credential half of completion. {@code retire} revokes every session with the new
 * {@code account-closed} reason, ends live recovery codes, deletes the current-password attempt row and records one
 * {@code ACCOUNT_CLOSED} audit row with the subject and no session, in that order, and only inside the completion's
 * transaction. {@code hadStaffRole} is the one read that decides whether the username survives (D4).
 */
class ClosedAccountCredentialsTest {
    private final SessionService sessions = mock(SessionService.class);
    private final AccountRecoveryCheckRepository recoveryChecks = mock(AccountRecoveryCheckRepository.class);
    private final CurrentPasswordAttemptLimitRepository attempts = mock(CurrentPasswordAttemptLimitRepository.class);
    private final SecurityAuditLog audit = mock(SecurityAuditLog.class);
    private final UserRoleChangeRepository roleChanges = mock(UserRoleChangeRepository.class);
    private final ClosedAccountCredentials credentials =
            new ClosedAccountCredentials(sessions, recoveryChecks, attempts, audit, roleChanges);
    private final UUID userId = UUID.randomUUID();

    @Test
    void retireRevokesSessionsEndsCodesDeletesTheAttemptRowThenAuditsOnce() {
        credentials.retire(userId);

        InOrder order = inOrder(sessions, recoveryChecks, attempts, audit);
        order.verify(sessions).revokeAllForUser(userId, RevocationReason.ACCOUNT_CLOSED);
        order.verify(recoveryChecks).endLiveCodes(userId);
        order.verify(attempts).deleteById(userId);
        order.verify(audit).record(SecurityAuditEvent.Type.ACCOUNT_CLOSED, userId, null);
        verifyNoMoreInteractions(sessions, recoveryChecks, attempts, audit);
        verifyNoInteractions(roleChanges);

        // A failed step propagates and nothing after it runs.
        clearInvocations(recoveryChecks, attempts, audit);
        doThrow(new IllegalStateException("synthetic")).when(attempts).deleteById(userId);
        assertThatThrownBy(() -> credentials.retire(userId)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(audit);

        clearInvocations(recoveryChecks, attempts);
        doThrow(new IllegalStateException("synthetic")).when(sessions)
                .revokeAllForUser(userId, RevocationReason.ACCOUNT_CLOSED);
        assertThatThrownBy(() -> credentials.retire(userId)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(recoveryChecks, attempts, audit);
    }

    @Test
    void retireOnlyRunsInsideTheCompletionTransaction() throws Exception {
        var retire = ClosedAccountCredentials.class.getDeclaredMethod("retire", UUID.class);
        var transactional = retire.getAnnotation(Transactional.class);
        assertThat(transactional).as("@Transactional on retire").isNotNull();
        assertThat(transactional.propagation()).isEqualTo(Propagation.MANDATORY);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void hadStaffRoleFollowsTheRoleChangeRows(boolean hasRow) {
        when(roleChanges.existsByTargetUserId(userId)).thenReturn(hasRow);

        assertThat(credentials.hadStaffRole(userId)).isEqualTo(hasRow);

        verify(roleChanges).existsByTargetUserId(userId);
        verifyNoMoreInteractions(roleChanges);
    }
}
